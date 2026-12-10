import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ReviewDiffFileStat, ReviewHistoryCommit } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  BotIcon,
  ChevronRightIcon,
  CopyIcon,
  FileClockIcon,
  GitCompareArrowsIcon,
  HistoryIcon,
} from "lucide-react";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";

import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { CollapsibleSectionHeader } from "~/components/ui/collapsible-section-header";
import { Input } from "~/components/ui/input";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";

import { useTheme } from "~/hooks/useTheme";
import { ideDiffTab, ideRevisionTab, type IdeTabSpec } from "~/ideWorkspaceStore";
import { cn } from "~/lib/utils";
import { useDebouncedValue } from "~/state/queries";
import { useEnvironmentQuery } from "~/state/query";
import { reviewEnvironment } from "~/state/review";
import { vcsEnvironment } from "~/state/vcs";

import { ideExplainCommitDraft } from "./ideAgentActions";
import { pathBaseName, pathDirectory, repoPathToWorkspacePath, shortRef } from "./idePaths";

const HISTORY_PAGE_SIZE = 50;

interface IdeGitPanelProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly workspaceRevision: string | null;
  /** The active tab's workspace file, whose history the panel lists. */
  readonly activeFilePath: string | null;
  readonly onOpenTab: (spec: IdeTabSpec, preview: boolean) => void;
  /** Null when the thread cannot start a side chat. */
  readonly onAskInSideChat: ((draft: string) => void) | null;
  readonly onOpenAgentChanges: (() => void) | null;
}

function FileRow(props: {
  readonly path: string;
  readonly detail?: string | undefined;
  readonly additions?: number;
  readonly deletions?: number;
  readonly onOpen: (preview: boolean) => void;
}) {
  const { resolvedTheme } = useTheme();
  const directory = pathDirectory(props.path);
  return (
    <SharedTooltipTrigger
      label={props.path}
      render={
        <button
          type="button"
          className="flex h-6 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-left text-xs hover:bg-accent/60"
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
      <span className="shrink-0 text-foreground">{pathBaseName(props.path)}</span>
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
  );
}

function WorkingTreeChanges(props: IdeGitPanelProps & { readonly repoRoot: string | undefined }) {
  const status = useAtomValue(
    vcsEnvironment.status({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, omitWorkingTreeFiles: false },
    }),
  );
  const data = AsyncResult.getOrElse(status, () => null);
  if (data === null) {
    return status.waiting ? (
      <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
        <Spinner size="sm" /> <T>Loading changes…</T>
      </div>
    ) : null;
  }
  if (!data.isRepo) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        <T>This folder is not a Git repository.</T>
      </p>
    );
  }
  const files = data.workingTree.files.flatMap((file) => {
    const path = repoPathToWorkspacePath(file.path, data.workingTree.rootPath, props.cwd);
    return path === null ? [] : [{ ...file, path }];
  });
  if (files.length === 0) {
    return (
      <p className="px-3 py-2 text-xs text-muted-foreground">
        <T>No uncommitted changes.</T>
      </p>
    );
  }
  return (
    <div className="pb-1">
      {files.map((file) => (
        <FileRow
          key={file.path}
          path={file.path}
          additions={file.insertions}
          deletions={file.deletions}
          onOpen={(preview) =>
            props.onOpenTab(
              ideDiffTab({ ref: "HEAD", path: file.path }, { ref: null, path: file.path }),
              preview,
            )
          }
        />
      ))}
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
  const { onAskInSideChat } = props;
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
        {onAskInSideChat ? (
          <Button
            size="micro"
            variant="ghost"
            className="ml-auto"
            onClick={() =>
              onAskInSideChat(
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
            return tab === null ? null : (
              <FileRow
                key={`${file.previousPath ?? ""}:${file.path}`}
                path={toWorkspace(file.path) ?? file.path}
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

function HistoryPage(
  props: IdeGitPanelProps & {
    readonly cursor: number;
    readonly query: string;
    readonly isLast: boolean;
    readonly expandedSha: string | null;
    readonly repoRoot: string | undefined;
    readonly onToggle: (sha: string) => void;
    readonly onLoadMore: (cursor: number) => void;
  },
) {
  const history = useEnvironmentQuery(
    reviewEnvironment.commitHistory({
      environmentId: props.environmentId,
      input: {
        cwd: props.cwd,
        limit: HISTORY_PAGE_SIZE,
        ...(props.cursor > 0 ? { cursor: props.cursor } : {}),
        ...(props.query ? { query: props.query } : {}),
      },
    }),
  );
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

function CommitHistory(props: IdeGitPanelProps & { readonly repoRoot: string | undefined }) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), 250);
  const [pages, setPages] = useState<{ readonly query: string; readonly cursors: number[] }>({
    query: "",
    cursors: [0],
  });
  const cursors = pages.query === query ? pages.cursors : [0];
  const [expandedSha, setExpandedSha] = useState<string | null>(null);
  return (
    <div className="pb-2">
      <div className="px-2 pb-1">
        <Input
          size="sm"
          type="search"
          value={search}
          placeholder={gt`Search commit messages`}
          aria-label={gt`Search commit messages`}
          onChange={(event) => setSearch(event.currentTarget.value)}
        />
      </div>
      {cursors.map((cursor, index) => (
        <HistoryPage
          key={`${query}:${cursor}`}
          {...props}
          cursor={cursor}
          query={query}
          isLast={index === cursors.length - 1}
          expandedSha={expandedSha}
          onToggle={(sha) => setExpandedSha((current) => (current === sha ? null : sha))}
          onLoadMore={(next) => setPages({ query, cursors: [...cursors, next] })}
        />
      ))}
    </div>
  );
}

function FileHistory(props: IdeGitPanelProps & { readonly path: string }) {
  const gt = useGT();
  const history = useEnvironmentQuery(
    reviewEnvironment.commitHistory({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, path: props.path, limit: HISTORY_PAGE_SIZE },
    }),
  );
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
            <span className="flex shrink-0 items-center opacity-0 group-hover/history:opacity-100 focus-within:opacity-100">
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

export function IdeGitPanel(props: IdeGitPanelProps) {
  const gt = useGT();
  const [collapsed, setCollapsed] = useState<ReadonlySet<GitSection>>(() => new Set());
  const toggle = (section: GitSection) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(section)) next.add(section);
      return next;
    });
  // Shares the chat's status stream; asking for files upgrades it while this panel shows.
  const status = useAtomValue(
    vcsEnvironment.status({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, omitWorkingTreeFiles: false },
    }),
  );
  const repoRoot = AsyncResult.getOrElse(status, () => null)?.workingTree.rootPath;
  const { onOpenAgentChanges, activeFilePath } = props;
  return (
    <ScrollArea className="min-h-0 flex-1" scrollFade>
      <div className="py-1">
        <CollapsibleSectionHeader
          variant="panel"
          expanded={!collapsed.has("changes")}
          onClick={() => toggle("changes")}
          accessory={
            onOpenAgentChanges ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-micro"
                    variant="ghost"
                    aria-label={gt`Review agent changes`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenAgentChanges();
                    }}
                  />
                }
                label={gt`Review agent changes and checkpoints`}
              >
                <BotIcon />
              </SharedTooltipTrigger>
            ) : undefined
          }
        >
          <T>Changes</T>
        </CollapsibleSectionHeader>
        {collapsed.has("changes") ? null : <WorkingTreeChanges {...props} repoRoot={repoRoot} />}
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
              <FileHistory key={activeFilePath} {...props} path={activeFilePath} />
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
        {collapsed.has("history") ? null : <CommitHistory {...props} repoRoot={repoRoot} />}
      </div>
    </ScrollArea>
  );
}
