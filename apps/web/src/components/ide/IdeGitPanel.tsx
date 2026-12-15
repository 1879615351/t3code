import { useAtomMount } from "@effect/atom-react";
import {
  revisionedQuery,
  workingTreeStatusRevision,
} from "@t3tools/client-runtime/state/revisionedQuery";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemWriteScope,
  AuthSourceControlWriteScope,
  type EnvironmentId,
  type GitWorkingTreeActionKind,
  type GitWorkingTreeStateResult,
  type ReviewDiffFileStat,
  type ReviewHistoryCommit,
  type VcsStatusResult,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  FileClockIcon,
  FileCode2Icon,
  GitCompareArrowsIcon,
  HistoryIcon,
  MinusIcon,
  PlusIcon,
  Undo2Icon,
  UploadIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { toBranchActionErrorMessage } from "~/components/BranchToolbar.logic";
import { RepositoryBranchPicker } from "~/components/RepositoryBranchPicker";
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { CollapsibleSectionHeader } from "~/components/ui/collapsible-section-header";
import { Input } from "~/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "~/components/ui/menu";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useTheme } from "~/hooks/useTheme";
import { ideDiffTab, ideFileTab, ideRevisionTab, type IdeTabSpec } from "~/ideWorkspaceStore";
import { cn, randomUUID } from "~/lib/utils";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { reviewEnvironment } from "~/state/review";
import { useEnvironmentScope } from "~/state/session";
import { useGitStackedAction } from "~/state/sourceControlActions";
import { useAtomCommand } from "~/state/use-atom-command";
import { vcsEnvironment, vcsStatusRevalidation } from "~/state/vcs";

import { ideExplainCommitDraft } from "./ideAgentActions";
import {
  type IdeGitFolder,
  ideGitFile,
  pathBaseName,
  pathDirectory,
  repoPathToWorkspacePath,
  shortRef,
} from "./idePaths";
import { runGitWorkingTreeAction, runGitWorkingTreeState } from "./useIdeLsp";

const HISTORY_PAGE_SIZE = 50;

interface IdeGitPanelProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly workspaceRevision: string | null;
  /** The active tab's workspace file, whose history the panel lists. */
  readonly activeFilePath: string | null;
  readonly onOpenTab: (spec: IdeTabSpec, preview: boolean) => void;
  readonly onChatAction: ((draft: string) => void) | null;
  readonly onOpenAgentChanges: (() => void) | null;
}

function FileRow(props: {
  readonly path: string;
  readonly detail?: string | undefined;
  readonly additions?: number;
  readonly deletions?: number;
  readonly checked?: boolean;
  readonly onToggleChecked?: () => void;
  readonly actions?: ReactNode;
  readonly onOpen: (preview: boolean) => void;
}) {
  const { resolvedTheme } = useTheme();
  const directory = pathDirectory(props.path);
  return (
    <div className="group/filerow flex h-6 pointer-coarse:h-10 min-w-0 items-center gap-0.5 rounded-sm pe-1 hover:bg-accent/60">
      {props.onToggleChecked ? (
        <input
          type="checkbox"
          checked={props.checked ?? true}
          aria-label={props.path}
          className="ml-2 size-3 shrink-0 cursor-pointer accent-primary"
          onChange={props.onToggleChecked}
        />
      ) : null}
      <SharedTooltipTrigger
        label={props.path}
        render={
          <button
            type="button"
            className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-2 text-left text-xs"
            onClick={(event) => props.onOpen(event.detail < 2)}
          />
        }
      >
        <PierreEntryIcon
          pathValue={props.path}
          kind="file"
          theme={resolvedTheme}
          className="size-3.5 shrink-0"
        />
        <span className="min-w-0 truncate text-foreground">{pathBaseName(props.path)}</span>
        {directory ? (
          <span className="min-w-0 truncate text-muted-foreground">{directory}</span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1 tabular-nums text-3xs">
          {props.detail ? <span className="text-muted-foreground">{props.detail}</span> : null}
          {props.additions ? (
            <span className="text-success-foreground">+{props.additions}</span>
          ) : null}
          {props.deletions ? (
            <span className="text-destructive-foreground">−{props.deletions}</span>
          ) : null}
        </span>
      </SharedTooltipTrigger>
      {props.actions ? (
        <span className="flex shrink-0 items-center opacity-0 pointer-coarse:opacity-100 group-hover/filerow:opacity-100 focus-within:opacity-100">
          {props.actions}
        </span>
      ) : null}
    </div>
  );
}

type GitOperation = "switch" | "refresh" | "index" | "commit";

function WorkingTreeChanges(
  props: IdeGitPanelProps & {
    readonly data: VcsStatusResult;
    readonly operation: GitOperation | null;
    readonly setOperation: (operation: GitOperation | null) => void;
    readonly onRefresh: () => Promise<void>;
    readonly indexReload: number;
    readonly canCommit: boolean;
  },
) {
  const gt = useGT();
  const { data, operation, setOperation } = props;
  const canChangeIndex = useEnvironmentScope(props.environmentId, AuthFilesystemWriteScope);
  const [stagedOpen, setStagedOpen] = useState(true);
  const [unstagedOpen, setUnstagedOpen] = useState(true);
  const [commitMessage, setCommitMessage] = useState("");
  const [excludedPaths, setExcludedPaths] = useState<ReadonlySet<string>>(() => new Set());
  const [commitError, setCommitError] = useState<string | null>(null);
  const [indexState, setIndexState] = useState<{
    readonly key: string;
    readonly value: GitWorkingTreeStateResult | null;
  } | null>(null);
  const stackedAction = useGitStackedAction({
    environmentId: props.environmentId,
    cwd: props.cwd,
  });
  const indexRefreshKey = JSON.stringify([
    props.workspaceRevision,
    props.indexReload,
    data.workingTree.indexDigest,
    workingTreeStatusRevision(data),
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Git staged/unstaged index state whenever workspace or VCS status digest changes
  useEffect(() => {
    if (!data.hasWorkingTreeChanges) return;
    let cancelled = false;
    void runGitWorkingTreeState(props.environmentId, props.cwd).then((res) => {
      if (!cancelled) setIndexState({ key: indexRefreshKey, value: res });
    });
    return () => {
      cancelled = true;
    };
  }, [props.environmentId, props.cwd, data.hasWorkingTreeChanges, indexRefreshKey]);

  if (data.hasWorkingTreeChanges && indexState?.key !== indexRefreshKey) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
        <Spinner size="sm" /> <T>Loading changes…</T>
      </div>
    );
  }
  const resolvedIndexState = data.hasWorkingTreeChanges ? (indexState?.value ?? null) : null;
  const indexDisabled = !canChangeIndex || operation !== null || resolvedIndexState === null;
  const files = data.workingTree.files.flatMap((file) => {
    const path = repoPathToWorkspacePath(file.path, data.workingTree.rootPath, props.cwd);
    return path === null ? [] : [{ ...file, path, repoPath: file.path }];
  });
  const statsByRepoPath = new Map(files.map((file) => [file.repoPath, file] as const));
  const stagedEntries = (resolvedIndexState?.staged ?? []).flatMap((entry) => {
    const workspacePath = repoPathToWorkspacePath(entry.path, data.workingTree.rootPath, props.cwd);
    if (workspacePath === null) return [];
    const stat = statsByRepoPath.get(entry.path);
    return [
      {
        ...entry,
        path: workspacePath,
        repoPath: entry.path,
        insertions: stat?.insertions,
        deletions: stat?.deletions,
      },
    ];
  });
  const unstagedEntries =
    resolvedIndexState !== null
      ? resolvedIndexState.unstaged.flatMap((entry) => {
          const workspacePath = repoPathToWorkspacePath(
            entry.path,
            data.workingTree.rootPath,
            props.cwd,
          );
          if (workspacePath === null) return [];
          const stat = statsByRepoPath.get(entry.path);
          return [
            {
              ...entry,
              path: workspacePath,
              repoPath: entry.path,
              insertions: stat?.insertions,
              deletions: stat?.deletions,
            },
          ];
        })
      : files.map((file) => ({
          path: file.path,
          repoPath: file.repoPath,
          status: "M",
          untracked: false,
          insertions: file.insertions,
          deletions: file.deletions,
        }));

  if (files.length === 0 && stagedEntries.length === 0 && unstagedEntries.length === 0) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        <T>No uncommitted changes.</T>
      </p>
    );
  }

  const runIndexAction = async (
    action: GitWorkingTreeActionKind,
    paths?: ReadonlyArray<string>,
  ) => {
    if (indexDisabled) return;
    if (action === "discard") {
      const prompt =
        paths && paths.length > 0
          ? gt`Discard all local changes in ${{ count: paths.length }} file(s)? This cannot be undone.`
          : gt`Discard ALL unstaged changes and untracked files? This cannot be undone.`;
      if (!window.confirm(prompt)) return;
    }
    setOperation("index");
    const perform = async () => {
      const res = await runGitWorkingTreeAction(props.environmentId, props.cwd, action, paths);
      if (!res?.ok) {
        toastManager.add({
          type: "error",
          title:
            action === "stage"
              ? gt`Failed to stage changes`
              : action === "unstage"
                ? gt`Failed to unstage changes`
                : gt`Failed to discard changes`,
          ...(res?.error ? { description: res.error } : {}),
        });
        return;
      }
      await props.onRefresh();
    };
    await perform().finally(() => setOperation(null));
  };

  const hasStaged = stagedEntries.length > 0;
  const selectedUnstagedFiles = unstagedEntries.filter((file) => !excludedPaths.has(file.repoPath));
  const commitTargetPaths = hasStaged
    ? stagedEntries.map((entry) => entry.repoPath)
    : selectedUnstagedFiles.map((entry) => entry.repoPath);
  const toggleFile = (repoPath: string) => {
    setExcludedPaths((current) => {
      const next = new Set(current);
      if (next.has(repoPath)) next.delete(repoPath);
      else next.add(repoPath);
      return next;
    });
  };

  const commitDisabled =
    !props.canCommit ||
    operation !== null ||
    resolvedIndexState === null ||
    commitTargetPaths.length === 0;
  const runCommit = async (action: "commit" | "commit_push") => {
    if (commitDisabled) return;
    setCommitError(null);
    setOperation("commit");
    const perform = async () => {
      const trimmed = commitMessage.trim();
      const result = await stackedAction.run({
        actionId: randomUUID(),
        action,
        ...(data.refName ? { expectedBranch: data.refName } : {}),
        ...(trimmed ? { commitMessage: trimmed } : {}),
        ...(hasStaged || selectedUnstagedFiles.length < unstagedEntries.length
          ? { filePaths: commitTargetPaths }
          : {}),
      });
      if (result._tag === "Failure") {
        setCommitError(
          isAtomCommandInterrupted(result)
            ? gt`Commit failed. Check the repository state and try again.`
            : toBranchActionErrorMessage(squashAtomCommandFailure(result)),
        );
        return;
      }
      setCommitMessage("");
      setExcludedPaths(new Set());
      await props.onRefresh();
      toastManager.add({
        type: "success",
        title: action === "commit_push" ? gt`Committed and pushed` : gt`Changes committed`,
      });
    };
    await perform().finally(() => setOperation(null));
  };

  return (
    <div className="pb-1">
      <div className="space-y-1.5 px-2 pb-2">
        <textarea
          rows={2}
          value={commitMessage}
          disabled={operation === "commit" || operation === "switch"}
          placeholder={gt`Commit message (optional, auto-generated if empty)…`}
          aria-label={gt`Commit message`}
          className="w-full resize-none rounded-md border border-border/70 bg-background px-2 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
          onChange={(event) => setCommitMessage(event.currentTarget.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              void runCommit("commit");
            }
          }}
        />
        {commitError ? (
          <p className="text-3xs break-words text-destructive-foreground">{commitError}</p>
        ) : null}
        <div className="flex items-center gap-1.5">
          <Button
            size="micro"
            variant="default"
            className="flex-1"
            disabled={commitDisabled}
            onClick={() => void runCommit("commit")}
          >
            {operation === "commit" ? <Spinner size="sm" /> : <CheckIcon className="size-3" />}
            {hasStaged ? (
              <T>
                Commit staged (<Var>{commitTargetPaths.length}</Var>)
              </T>
            ) : (
              <T>
                Commit (<Var>{commitTargetPaths.length}</Var>)
              </T>
            )}
          </Button>
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-micro"
                variant="outline"
                disabled={commitDisabled}
                aria-label={gt`Commit and push`}
                onClick={() => void runCommit("commit_push")}
              />
            }
            label={gt`Commit and push`}
          >
            <UploadIcon className="size-3" />
          </SharedTooltipTrigger>
        </div>
      </div>

      {stagedEntries.length > 0 ? (
        <div className="mb-1">
          <div className="flex items-center pe-2">
            <CollapsibleSectionHeader
              variant="panel"
              expanded={stagedOpen}
              onClick={() => setStagedOpen(!stagedOpen)}
            >
              <T>
                Staged Changes (<Var>{stagedEntries.length}</Var>)
              </T>
            </CollapsibleSectionHeader>
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-micro"
                  variant="ghost"
                  disabled={indexDisabled}
                  aria-label={gt`Unstage all changes`}
                  onClick={() => void runIndexAction("unstage")}
                />
              }
              label={gt`Unstage all changes`}
            >
              <MinusIcon className="size-3" />
            </SharedTooltipTrigger>
          </div>
          {stagedOpen &&
            stagedEntries.map((file) => (
              <FileRow
                key={`staged:${file.repoPath}`}
                path={file.path}
                detail={file.status}
                {...(file.insertions !== undefined ? { additions: file.insertions } : {})}
                {...(file.deletions !== undefined ? { deletions: file.deletions } : {})}
                actions={
                  <>
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="icon-micro"
                          variant="ghost"
                          disabled={indexDisabled}
                          aria-label={gt`Unstage file`}
                          onClick={() => void runIndexAction("unstage", [file.repoPath])}
                        />
                      }
                      label={gt`Unstage file`}
                    >
                      <MinusIcon className="size-3" />
                    </SharedTooltipTrigger>
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="icon-micro"
                          variant="ghost"
                          aria-label={gt`Open file`}
                          onClick={() => props.onOpenTab(ideFileTab(file.path), false)}
                        />
                      }
                      label={gt`Open file`}
                    >
                      <FileCode2Icon />
                    </SharedTooltipTrigger>
                  </>
                }
                onOpen={(preview) =>
                  props.onOpenTab(
                    ideDiffTab({ ref: "HEAD", path: file.path }, { ref: null, path: file.path }),
                    preview,
                  )
                }
              />
            ))}
        </div>
      ) : null}

      {unstagedEntries.length > 0 ? (
        <div>
          <div className="flex items-center pe-2">
            <CollapsibleSectionHeader
              variant="panel"
              expanded={unstagedOpen}
              onClick={() => setUnstagedOpen(!unstagedOpen)}
            >
              <T>
                Changes (<Var>{unstagedEntries.length}</Var>)
              </T>
            </CollapsibleSectionHeader>
            <div className="flex items-center gap-0.5">
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost"
                    disabled={indexDisabled}
                    aria-label={gt`Discard all changes`}
                    onClick={() => void runIndexAction("discard")}
                  />
                }
                label={gt`Discard all changes`}
              >
                <Undo2Icon className="size-3" />
              </SharedTooltipTrigger>
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost"
                    disabled={indexDisabled}
                    aria-label={gt`Stage all changes`}
                    onClick={() => void runIndexAction("stage")}
                  />
                }
                label={gt`Stage all changes`}
              >
                <PlusIcon className="size-3" />
              </SharedTooltipTrigger>
            </div>
          </div>
          {unstagedOpen &&
            unstagedEntries.map((file) => (
              <FileRow
                key={`unstaged:${file.repoPath}`}
                path={file.path}
                detail={file.untracked ? "U" : file.status}
                {...(file.insertions !== undefined ? { additions: file.insertions } : {})}
                {...(file.deletions !== undefined ? { deletions: file.deletions } : {})}
                {...(!hasStaged
                  ? {
                      checked: !excludedPaths.has(file.repoPath),
                      onToggleChecked: () => toggleFile(file.repoPath),
                    }
                  : {})}
                actions={
                  <>
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="icon-micro"
                          variant="ghost"
                          disabled={indexDisabled}
                          aria-label={gt`Discard file changes`}
                          onClick={() => void runIndexAction("discard", [file.repoPath])}
                        />
                      }
                      label={gt`Discard file changes`}
                    >
                      <Undo2Icon className="size-3" />
                    </SharedTooltipTrigger>
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="icon-micro"
                          variant="ghost"
                          disabled={indexDisabled}
                          aria-label={gt`Stage file`}
                          onClick={() => void runIndexAction("stage", [file.repoPath])}
                        />
                      }
                      label={gt`Stage file`}
                    >
                      <PlusIcon className="size-3" />
                    </SharedTooltipTrigger>
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="icon-micro"
                          variant="ghost"
                          aria-label={gt`Open file`}
                          onClick={() => props.onOpenTab(ideFileTab(file.path), false)}
                        />
                      }
                      label={gt`Open file`}
                    >
                      <FileCode2Icon />
                    </SharedTooltipTrigger>
                  </>
                }
                onOpen={(preview) =>
                  props.onOpenTab(
                    ideDiffTab({ ref: "HEAD", path: file.path }, { ref: null, path: file.path }),
                    preview,
                  )
                }
              />
            ))}
        </div>
      ) : null}
      {data.workingTree.filesOmitted ? (
        <p className="px-3 py-1 text-3xs text-muted-foreground">
          <T>Some changed files are not listed.</T>
        </p>
      ) : null}
    </div>
  );
}

function diffForCommitFile(
  sha: string,
  file: ReviewDiffFileStat,
  toWorkspace: (path: string) => string | null,
): IdeTabSpec | null {
  const path = toWorkspace(file.path);
  if (path === null) return null;
  const previous = file.previousPath === null ? path : toWorkspace(file.previousPath);
  return ideDiffTab(
    file.changeType === "new" || previous === null ? null : { ref: `${sha}^`, path: previous },
    file.changeType === "deleted" ? null : { ref: sha, path },
  );
}

function CommitDetail(
  props: IdeGitPanelProps & {
    readonly commit: ReviewHistoryCommit;
    readonly repoRoot: string | undefined;
  },
) {
  const gt = useGT();
  const { commit } = props;
  const full = useEnvironmentQuery(
    reviewEnvironment.commitHistory({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, ref: commit.sha, limit: 1, includeBody: true },
    }),
  );
  const preview = useEnvironmentQuery(
    reviewEnvironment.diffPreview({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, commitSha: commit.sha, metadataOnly: true },
    }),
  );
  const { copyToClipboard, isCopied } = useCopyToClipboard<null>();
  const body = full.data?.commits[0]?.body?.trim();
  const files = preview.data?.sources.find((source) => source.kind === "commit")?.files ?? [];
  const toWorkspace = (path: string) => repoPathToWorkspacePath(path, props.repoRoot, props.cwd);
  const { onChatAction } = props;
  const totalAdditions = files.reduce((sum, file) => sum + file.additions, 0);
  const totalDeletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return (
    <div className="mx-2 mb-2 rounded-md border border-border/70 bg-muted/30 px-2 py-2 text-xs">
      <div className="flex items-center gap-1">
        <span className="font-mono text-muted-foreground">{commit.sha.slice(0, 12)}</span>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={gt`Copy commit SHA`}
              onClick={() => copyToClipboard(commit.sha, null)}
            />
          }
          label={isCopied ? gt`Copied` : gt`Copy commit SHA`}
        >
          <CopyIcon />
        </SharedTooltipTrigger>
        {onChatAction ? (
          <Button
            size="micro"
            variant="ghost"
            className="ml-auto"
            onClick={() =>
              onChatAction(
                ideExplainCommitDraft(
                  { ...commit, ...(body ? { body } : {}) },
                  files.map((file) => file.path),
                ),
              )
            }
          >
            <BotIcon />
            <T>Ask agent to explain</T>
          </Button>
        ) : null}
      </div>
      <div className="mt-1 space-y-0.5 text-3xs text-muted-foreground">
        <div className="truncate font-medium text-foreground">{commit.subject}</div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span>
            {commit.authorName}
            {commit.authorEmail ? ` <${commit.authorEmail}>` : ""}
          </span>
          <RelativeTime timestamp={commit.authoredAt} />
          {files.length > 0 ? (
            <span className="tabular-nums">
              <T>
                <Var>{files.length}</Var> files
              </T>
              {totalAdditions > 0 ? (
                <span className="ml-1 text-success-foreground">+{totalAdditions}</span>
              ) : null}
              {totalDeletions > 0 ? (
                <span className="ml-1 text-destructive-foreground">−{totalDeletions}</span>
              ) : null}
            </span>
          ) : null}
        </div>
      </div>
      {body ? (
        <p className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap text-muted-foreground">
          {body}
        </p>
      ) : null}
      <div className="mt-1.5">
        {preview.isPending && files.length === 0 ? (
          <div className="flex items-center gap-2 py-1 text-muted-foreground">
            <Spinner size="sm" /> <T>Loading files…</T>
          </div>
        ) : preview.error ? (
          <p className="text-destructive-foreground">{preview.error}</p>
        ) : (
          files.map((file) => {
            const tab = diffForCommitFile(commit.sha, file, toWorkspace);
            const workspacePath = toWorkspace(file.path);
            return tab === null || workspacePath === null ? null : (
              <FileRow
                key={`${file.previousPath ?? ""}:${file.path}`}
                path={workspacePath}
                detail={
                  file.changeType === "new"
                    ? "A"
                    : file.changeType === "deleted"
                      ? "D"
                      : file.changeType?.startsWith("rename")
                        ? "R"
                        : undefined
                }
                additions={file.additions}
                deletions={file.deletions}
                actions={
                  <>
                    {file.changeType !== "deleted" ? (
                      <SharedTooltipTrigger
                        render={
                          <Button
                            size="icon-micro"
                            variant="ghost"
                            aria-label={gt`Open file at this commit`}
                            onClick={() =>
                              props.onOpenTab(ideRevisionTab(workspacePath, commit.sha), false)
                            }
                          />
                        }
                        label={gt`Open file at this commit`}
                      >
                        <FileClockIcon />
                      </SharedTooltipTrigger>
                    ) : null}
                    {file.changeType !== "deleted" ? (
                      <SharedTooltipTrigger
                        render={
                          <Button
                            size="icon-micro"
                            variant="ghost"
                            aria-label={gt`Open current file`}
                            onClick={() => props.onOpenTab(ideFileTab(workspacePath), false)}
                          />
                        }
                        label={gt`Open current file`}
                      >
                        <FileCode2Icon />
                      </SharedTooltipTrigger>
                    ) : null}
                  </>
                }
                onOpen={(previewTab) => props.onOpenTab(tab, previewTab)}
              />
            );
          })
        )}
      </div>
    </div>
  );
}

function CommitRow(props: {
  readonly commit: ReviewHistoryCommit;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const { commit } = props;
  return (
    <button
      type="button"
      aria-expanded={props.expanded}
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-start gap-1.5 rounded-sm px-2 py-1 text-left text-xs hover:bg-accent/60",
        props.expanded && "bg-accent/40",
      )}
      onClick={props.onToggle}
    >
      <ChevronRightIcon
        className={cn(
          "mt-0.5 size-3 shrink-0 text-muted-foreground transition-transform",
          props.expanded && "rotate-90",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-foreground">{commit.subject}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-3xs text-muted-foreground">
          <span className="font-mono">{shortRef(commit.sha)}</span>
          <span className="truncate">{commit.authorName}</span>
          <span className="shrink-0">
            <RelativeTime timestamp={commit.authoredAt} />
          </span>
          {commit.refs.slice(0, 2).map((ref) => (
            <span
              key={ref}
              className="max-w-24 shrink-0 truncate rounded-sm bg-primary/10 px-1 text-primary"
            >
              {ref}
            </span>
          ))}
        </span>
      </span>
    </button>
  );
}

interface HistoryProps extends IdeGitPanelProps {
  readonly branch: string | null;
  readonly headOid: string | null | undefined;
  readonly historyRevision: string;
  readonly repoRoot: string | undefined;
}

function useHistory(
  props: HistoryProps,
  filter: { path?: string; cursor?: number; query?: string },
) {
  // Pin every page to one commit. Decorations can still change when two branches share a tip.
  return useEnvironmentQuery(
    revisionedQuery(
      reviewEnvironment.commitHistory({
        environmentId: props.environmentId,
        input: {
          cwd: props.cwd,
          limit: HISTORY_PAGE_SIZE,
          ...(props.headOid ? { ref: props.headOid } : {}),
          ...filter,
        },
      }),
      props.historyRevision,
    ),
  );
}

function HistoryPage(
  props: HistoryProps & {
    readonly cursor: number;
    readonly query: string;
    readonly isLast: boolean;
    readonly expandedSha: string | null;
    readonly onToggle: (sha: string) => void;
    readonly onLoadMore: (cursor: number) => void;
  },
) {
  const history = useHistory(props, {
    ...(props.cursor > 0 ? { cursor: props.cursor } : {}),
    ...(props.query ? { query: props.query } : {}),
  });
  if (history.data === null) {
    return history.error ? (
      <p className="px-3 py-2 text-xs text-destructive-foreground">{history.error}</p>
    ) : (
      <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
        <Spinner size="sm" /> <T>Loading history…</T>
      </div>
    );
  }
  const { commits, nextCursor } = history.data;
  return (
    <>
      {commits.map((commit) => (
        <div key={commit.sha}>
          <CommitRow
            commit={commit}
            expanded={props.expandedSha === commit.sha}
            onToggle={() => props.onToggle(commit.sha)}
          />
          {props.expandedSha === commit.sha ? <CommitDetail {...props} commit={commit} /> : null}
        </div>
      ))}
      {props.cursor === 0 && commits.length === 0 ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {props.query ? <T>No matching commits.</T> : <T>No commits yet.</T>}
        </p>
      ) : null}
      {props.isLast && nextCursor !== null ? (
        <Button
          size="micro"
          variant="ghost"
          className="mx-2 my-1"
          onClick={() => props.onLoadMore(nextCursor)}
        >
          <T>Load more</T>
        </Button>
      ) : null}
    </>
  );
}

function CommitHistory(props: HistoryProps) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), 250);
  return (
    <div className="pb-2">
      <div className="px-2 pb-1">
        <Input
          size="sm"
          type="search"
          maxLength={200}
          value={search}
          placeholder={gt`Search commit messages`}
          aria-label={gt`Search commit messages`}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
      </div>
      <HistoryPages
        key={JSON.stringify([props.branch, props.headOid, query])}
        {...props}
        query={query}
      />
    </div>
  );
}

function HistoryPages(props: HistoryProps & { readonly query: string }) {
  const [cursors, setCursors] = useState([0]);
  const [expandedSha, setExpandedSha] = useState<string | null>(null);
  return cursors.map((cursor, index) => (
    <HistoryPage
      key={cursor}
      {...props}
      cursor={cursor}
      isLast={index === cursors.length - 1}
      expandedSha={expandedSha}
      onToggle={(sha) => setExpandedSha((current) => (current === sha ? null : sha))}
      onLoadMore={(next) => setCursors([...cursors, next])}
    />
  ));
}

function FileHistory(props: HistoryProps & { readonly path: string }) {
  const gt = useGT();
  const history = useHistory(props, { path: props.path });
  if (history.data === null) {
    return history.error ? (
      <p className="px-3 py-2 text-xs text-destructive-foreground">{history.error}</p>
    ) : (
      <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
        <Spinner size="sm" /> <T>Loading history…</T>
      </div>
    );
  }
  const { commits } = history.data;
  if (commits.length === 0) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        <T>This file has no commits yet.</T>
      </p>
    );
  }
  return (
    <div className="pb-2">
      {commits.map((commit, index) => {
        const pathAtCommit = commit.path ?? props.path;
        // --follow lists the path each commit used, so the older entry names the file before it.
        const pathBefore = commits[index + 1]?.path ?? pathAtCommit;
        return (
          <div
            key={commit.sha}
            className="group/history flex min-w-0 items-center gap-1 rounded-sm pe-1 hover:bg-accent/60"
          >
            <button
              type="button"
              className="flex min-w-0 flex-1 cursor-pointer flex-col px-2 py-1 text-left text-xs"
              onClick={(event) =>
                props.onOpenTab(
                  ideDiffTab(
                    { ref: `${commit.sha}^`, path: pathBefore },
                    { ref: commit.sha, path: pathAtCommit },
                  ),
                  event.detail < 2,
                )
              }
            >
              <span className="truncate text-foreground">{commit.subject}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-3xs text-muted-foreground">
                <span className="font-mono">{shortRef(commit.sha)}</span>
                <span className="truncate">{commit.authorName}</span>
                <span className="shrink-0">
                  <RelativeTime timestamp={commit.authoredAt} />
                </span>
                {pathAtCommit !== props.path ? (
                  <span className="truncate">{pathAtCommit}</span>
                ) : null}
              </span>
            </button>
            <span className="flex shrink-0 items-center opacity-0 pointer-coarse:opacity-100 group-hover/history:opacity-100 focus-within:opacity-100">
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost"
                    aria-label={gt`Open this version`}
                    onClick={() => props.onOpenTab(ideRevisionTab(pathAtCommit, commit.sha), false)}
                  />
                }
                label={gt`Open this version`}
              >
                <FileClockIcon />
              </SharedTooltipTrigger>
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost"
                    aria-label={gt`Compare with working tree`}
                    onClick={() =>
                      props.onOpenTab(
                        ideDiffTab(
                          { ref: commit.sha, path: pathAtCommit },
                          { ref: null, path: props.path },
                        ),
                        false,
                      )
                    }
                  />
                }
                label={gt`Compare with working tree`}
              >
                <GitCompareArrowsIcon />
              </SharedTooltipTrigger>
            </span>
          </div>
        );
      })}
    </div>
  );
}

type GitSection = "changes" | "fileHistory" | "history";

function repositoryTab(tab: IdeTabSpec, prefix: string): IdeTabSpec {
  if (!prefix) return tab;
  switch (tab.kind) {
    case "file":
      return ideFileTab(prefix + tab.relativePath);
    case "file-revision":
      return ideRevisionTab(prefix + tab.relativePath, tab.ref);
    case "diff":
      return ideDiffTab(
        tab.base && { ...tab.base, path: prefix + tab.base.path },
        tab.head && { ...tab.head, path: prefix + tab.head.path },
      );
    case "external-file":
      return tab;
  }
}

export function IdeGitPanel(
  props: IdeGitPanelProps & {
    readonly gitFolders: readonly IdeGitFolder[];
    readonly pendingPaths: ReadonlySet<string>;
  },
) {
  const gt = useGT();
  const { environmentId, cwd, gitFolders } = props;
  const active = props.activeFilePath ? ideGitFile(cwd, gitFolders, props.activeFilePath) : null;
  const [selectedCwd, setSelectedCwd] = useState(active?.cwd ?? null);
  const rootStatus = useEnvironmentQuery(
    gitFolders.length
      ? vcsEnvironment.status({ environmentId, input: { cwd, includeRemote: false } })
      : null,
  );
  const root = { cwd, name: pathBaseName(cwd), prefix: "" };
  const repositories = rootStatus.data?.isRepo === false ? gitFolders : [root, ...gitFolders];
  const selected = repositories.find((repo) => repo.cwd === selectedCwd) ?? repositories[0] ?? root;
  return (
    <>
      {gitFolders.length > 0 ? (
        <div className="px-2 pt-1">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="xs" variant="ghost-muted" />}
              disabled={repositories.length === 1}
              className="max-w-full"
              aria-label={gt`Repository: ${{ name: selected.name }}`}
            >
              <span className="truncate">{selected.name}</span>
              {repositories.length > 1 ? <ChevronDownIcon /> : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup value={selected.cwd} onValueChange={setSelectedCwd}>
                {repositories.map((repo) => (
                  <DropdownMenuRadioItem key={repo.cwd} value={repo.cwd} closeOnClick>
                    {repo.name}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      <GitRepositoryPanel
        key={selected.cwd}
        {...props}
        cwd={selected.cwd}
        activeFilePath={active?.cwd === selected.cwd ? active.path : null}
        pendingSave={[...props.pendingPaths].some(
          (path) => ideGitFile(cwd, gitFolders, path).cwd === selected.cwd,
        )}
        onOpenTab={(tab, preview) => props.onOpenTab(repositoryTab(tab, selected.prefix), preview)}
      />
    </>
  );
}

function GitRepositoryPanel(props: IdeGitPanelProps & { readonly pendingSave: boolean }) {
  const gt = useGT();
  const { environmentId, cwd, onOpenAgentChanges, activeFilePath } = props;
  const [collapsed, setCollapsed] = useState<ReadonlySet<GitSection>>(() => new Set());
  const toggle = (section: GitSection) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(section)) next.add(section);
      return next;
    });
  const [operation, setOperation] = useState<GitOperation | null>(null);
  const [reload, setReload] = useState(0);
  const [indexReload, setIndexReload] = useState(0);
  const canWrite = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const switchRef = useAtomCommand(vcsEnvironment.switchRef, { reportFailure: false });
  const refreshStatus = useAtomCommand(vcsEnvironment.refreshStatus, { reportFailure: false });
  useAtomMount(vcsStatusRevalidation({ environmentId, cwd }));
  const status = useEnvironmentQuery(
    vcsEnvironment.status({ environmentId, input: { cwd, omitWorkingTreeFiles: false } }),
  );
  const { data } = status;
  const switchDisabled = operation !== null || !canWrite || props.pendingSave;
  const checkout = async (refName: string) => {
    if (switchDisabled || refName === data?.refName) return;
    setOperation("switch");
    const result = await switchRef({ environmentId, input: { cwd, refName } });
    setOperation(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Failed to switch ref.`,
        description: toBranchActionErrorMessage(squashAtomCommandFailure(result)),
      });
    }
  };
  const refresh = async (verifyHead = false) => {
    const result = await refreshStatus({
      environmentId,
      input: { cwd, localOnly: true, omitResult: !verifyHead },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: gt`Refresh failed.`,
        description: toBranchActionErrorMessage(squashAtomCommandFailure(result)),
      });
    }
    setIndexReload((n) => n + 1);
  };
  const refreshPanel = async () => {
    if (operation !== null) return;
    setOperation("refresh");
    await refresh(true);
    setReload((n) => n + 1);
    setOperation(null);
  };
  if (!data) {
    return status.error ? (
      <div className="px-3 py-2 text-xs text-destructive-foreground">
        {status.error}
        <Button size="micro" variant="ghost" onClick={status.refresh}>{gt`Refresh`}</Button>
      </div>
    ) : (
      <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
        <Spinner size="sm" /> <T>Loading changes…</T>
      </div>
    );
  }
  if (!data.isRepo) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        <T>This folder is not a Git repository.</T>
      </p>
    );
  }
  const historyProps = {
    ...props,
    branch: data.refName,
    headOid: data.headOid,
    repoRoot: data.workingTree.rootPath,
    historyRevision: JSON.stringify([
      data.refName,
      data.refsRevision,
      reload,
      data.headOid === undefined ? props.workspaceRevision : null,
    ]),
  };
  return (
    <>
      <div className="flex min-w-0 items-center gap-1 px-2 pt-1.5 pb-1">
        <div className="min-w-0 flex-1">
          <RepositoryBranchPicker
            environmentId={environmentId}
            cwd={cwd}
            value={data.refName ?? ""}
            disabled={switchDisabled}
            onValueChange={(name) => void checkout(name)}
          />
        </div>
        {operation === "switch" ? (
          <Spinner size="sm" />
        ) : data.headOid ? (
          <SharedTooltipTrigger
            render={<span className="font-mono text-3xs text-muted-foreground" />}
            label={data.headOid}
          >
            {shortRef(data.headOid)}
          </SharedTooltipTrigger>
        ) : null}
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={gt`Refresh`}
              disabled={operation !== null}
              onClick={() => void refreshPanel()}
            />
          }
          label={gt`Refresh`}
        >
          <RefreshIcon refreshing={operation === "refresh"} />
        </SharedTooltipTrigger>
      </div>
      <ScrollArea className="min-h-0 flex-1" scrollFade>
        <div className="py-1">
          <div className="flex items-center pe-2">
            <CollapsibleSectionHeader
              variant="panel"
              expanded={!collapsed.has("changes")}
              onClick={() => toggle("changes")}
            >
              <T>Changes</T>
            </CollapsibleSectionHeader>
            {onOpenAgentChanges ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost"
                    aria-label={gt`Review agent changes`}
                    onClick={onOpenAgentChanges}
                  />
                }
                label={gt`Review agent changes and checkpoints`}
              >
                <BotIcon />
              </SharedTooltipTrigger>
            ) : null}
          </div>
          <div hidden={collapsed.has("changes")}>
            <WorkingTreeChanges
              {...props}
              data={data}
              indexReload={indexReload}
              operation={operation}
              setOperation={setOperation}
              onRefresh={refresh}
              canCommit={canWrite}
            />
          </div>
          {activeFilePath ? (
            <>
              <CollapsibleSectionHeader
                variant="panel"
                expanded={!collapsed.has("fileHistory")}
                onClick={() => toggle("fileHistory")}
              >
                <span className="inline-flex items-center gap-1.5">
                  <FileClockIcon className="size-3" />
                  {gt`History of ${{ file: pathBaseName(activeFilePath) }}`}
                </span>
              </CollapsibleSectionHeader>
              {collapsed.has("fileHistory") ? null : (
                <FileHistory key={activeFilePath} {...historyProps} path={activeFilePath} />
              )}
            </>
          ) : null}
          <CollapsibleSectionHeader
            variant="panel"
            expanded={!collapsed.has("history")}
            onClick={() => toggle("history")}
          >
            <span className="inline-flex items-center gap-1.5">
              <HistoryIcon className="size-3" />
              <T>Commits</T>
            </span>
          </CollapsibleSectionHeader>
          {collapsed.has("history") ? null : <CommitHistory {...historyProps} />}
        </div>
      </ScrollArea>
    </>
  );
}
