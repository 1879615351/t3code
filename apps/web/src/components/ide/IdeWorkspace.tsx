import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { threadGitRepositories } from "@t3tools/client-runtime/state/thread-repositories";
import type {
  EnvironmentId,
  ScopedThreadRef,
  LspDiagnosticsEntry,
  LspLocation,
  LspServerKey,
  ProjectId,
} from "@t3tools/contracts";
import { isHostPath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronRightIcon,
  Columns2Icon,
  FilesIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitCompareArrowsIcon,
  GitForkIcon,
  LaptopIcon,
  ListTreeIcon,
  LockIcon,
  SearchIcon,
  ServerIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import FileBrowserPanel from "~/components/files/FileBrowserPanel";
import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { toastManager } from "~/components/ui/toast";
import { useResizableWidth, RESIZABLE_WIDTH_PROPERTY } from "~/hooks/useResizableWidth";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import {
  ideDiffTab,
  ideExternalFileTab,
  ideFileTab,
  type IdeRailView,
  type IdeTabSpec,
  ideWorkspaceKey,
  routeThreadFileOpensToIde,
  selectIdeWorkspaceTabs,
  useIdeWorkspaceStore,
} from "~/ideWorkspaceStore";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { filesystemEnvironment } from "~/state/filesystem";
import { useEnvironmentQueryData } from "~/state/query";
import { useEnvironmentPresentation } from "~/state/presentation";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { remoteWorkspaceEnvironment } from "~/state/remoteWorkspace";
import { usePreparedConnection } from "~/state/session";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";

import type { IdeLineTarget } from "./ideCitation";
import { refreshIdeFile } from "./useIdeFile";
import { IDE_LANGUAGE_LABELS, ideLanguageForPath } from "./editor/languages";
import { ideFixDiagnosticsDraft } from "./ideAgentActions";
import { setIdeCursor, useIdeCursor } from "./ideCursorStore";
import { IdeGpuMonitorPopover } from "./IdeGpuMonitorPopover";
import { IdeLspStatusControl, IdeReferencesDrawer } from "./IdeLspControls";
import { isIdeLogPath } from "./IdeDataPreview";
import { ideGitFolders, pathBaseName, shortRef } from "./idePaths";
import { IdeAgentActivity, IdeCommandOutput, useIdeAgentActivity } from "./IdeAgentActivity";
import { IdeConnectionStatus } from "./IdeConnectionStatus";
import { IdeProcessManagerPopover } from "./IdeProcessManagerPopover";
import { IdeSnippetsPopover } from "./IdeSnippetsPopover";
import { IdeSshPortForwardPopover } from "./IdeSshPortForwardPopover";
import { IdeSystemMonitorPopover } from "./IdeSystemMonitorPopover";
import { IdeTabContent, type IdeTabContext } from "./IdeTabContent";

const IdeGitPanel = lazy(() => import("./IdeGitPanel").then((m) => ({ default: m.IdeGitPanel })));
const IdeOutlinePanel = lazy(() =>
  import("./IdeOutlinePanel").then((m) => ({ default: m.IdeOutlinePanel })),
);
const IdeProblemsPanel = lazy(() =>
  import("./IdeProblemsPanel").then((m) => ({ default: m.IdeProblemsPanel })),
);
const IdeQuickOpenDialog = lazy(() =>
  import("./IdeQuickOpenDialog").then((m) => ({ default: m.IdeQuickOpenDialog })),
);
const IdeSearchPanel = lazy(() =>
  import("./IdeSearchPanel").then((m) => ({ default: m.IdeSearchPanel })),
);
import {
  type IdeWorkspaceLspState,
  lspLanguageForPath,
  runLspGenerateCompileCommands,
  useIdeWorkspaceLsp,
} from "./useIdeLsp";

export interface IdeWorkspaceProps {
  readonly layout: "phone" | "compact" | "wide";
  readonly toolId: string | null;
  readonly terminalOpen: boolean;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly trackedProjectId: ProjectId | null;
  readonly worktreePath: string | null;
  readonly projectName: string;
  /** The thread whose file links open here while this workspace shows. */
  readonly threadKey: string | null;
  readonly agentThread: ScopedThreadRef | null;
  readonly layoutControls: ReactNode;
  readonly modeControl: ReactNode;
  readonly terminalControl: ReactNode;
  readonly dockHidden: boolean;
  readonly workspaceRevision: string | null;
  readonly onChatAction: IdeTabContext["onChatAction"];
  readonly toolContent: ReactNode;
  readonly toolCount: number;
  readonly setToolHost: (host: HTMLDivElement | null) => void;
  readonly onShowEditor: () => void;
  readonly terminal: ReactNode;
  readonly onOpenAgentChanges: (() => void) | null;
  readonly onForkConversation?: (() => Promise<void>) | null;
  readonly shortcuts: {
    readonly filePicker: string | null;
    readonly projectSearch: string | null;
    readonly toggle: string | null;
  };
}

const EMPTY_PENDING: ReadonlySet<string> = new Set();

function tabPath(tab: IdeTabSpec): string {
  switch (tab.kind) {
    case "file":
    case "file-revision":
      return tab.relativePath;
    case "external-file":
      return tab.path;
    case "diff":
      return tab.head?.path ?? tab.base?.path ?? "";
  }
}

function isLogTab(tab: IdeTabSpec) {
  return tab.kind === "file" && isIdeLogPath(tab.relativePath);
}

function TabLabel(props: { readonly tab: IdeTabSpec }) {
  const gt = useGT();
  const { tab } = props;
  const name = pathBaseName(tabPath(tab));
  switch (tab.kind) {
    case "file":
      return <span className="truncate">{name}</span>;
    case "external-file":
      return (
        <>
          <span className="truncate">{name}</span>
          <LockIcon className="size-3 shrink-0 text-muted-foreground" />
        </>
      );
    case "file-revision":
      return (
        <>
          <span className="truncate">{name}</span>
          <span className="shrink-0 font-mono text-muted-foreground">
            {tab.history?.turn ? gt`Turn ${{ count: tab.history.turn }}` : shortRef(tab.ref)}
          </span>
        </>
      );
    case "diff": {
      const side = (ref: string | null | undefined) =>
        ref === undefined ? gt`none` : ref === null ? gt`working` : shortRef(ref);
      return (
        <>
          <GitCompareArrowsIcon className="size-3 shrink-0 text-muted-foreground" />
          <span className="truncate">{name}</span>
          <span className="shrink-0 font-mono text-muted-foreground">
            {side(tab.base?.ref)}↔{side(tab.head?.ref)}
          </span>
        </>
      );
    }
  }
}

function tabTitle(tab: IdeTabSpec): string {
  switch (tab.kind) {
    case "file":
    case "external-file":
      return tabPath(tab);
    case "file-revision":
      return `${tab.relativePath} @ ${tab.history?.turn ? `#${tab.history.turn}` : tab.ref}`;
    case "diff":
      return `${tab.base ? `${tab.base.ref ?? "working tree"}:${tab.base.path}` : "∅"} ↔ ${
        tab.head ? `${tab.head.ref ?? "working tree"}:${tab.head.path}` : "∅"
      }`;
  }
}

function ActivityButton(props: {
  readonly view: IdeRailView;
  readonly onToggle: (view: IdeRailView) => void;
  readonly active: boolean;
  readonly label: string;
  readonly badgeCount?: number;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          aria-label={props.label}
          aria-pressed={props.active}
          className={cn(
            "relative flex size-9 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-4.5",
            props.active && "bg-accent text-foreground",
          )}
          onClick={() => props.onToggle(props.view)}
        />
      }
      label={props.label}
      side="right"
    >
      {props.children}
      {props.badgeCount && props.badgeCount > 0 ? (
        <span className="pointer-events-none absolute right-0.5 bottom-0.5 flex min-w-3.5 items-center justify-center rounded-full bg-destructive px-1 text-4xs leading-3.5 font-medium text-destructive-foreground tabular-nums">
          {props.badgeCount > 99 ? "99+" : props.badgeCount}
        </span>
      ) : null}
    </SharedTooltipTrigger>
  );
}

function IdeEnvironmentStatusPill(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const preparedConnection = usePreparedConnection(props.environmentId);
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const ssh =
    presentation?.entry.profile._tag === "Some" &&
    presentation.entry.profile.value._tag === "SshConnectionProfile"
      ? presentation.entry.profile.value.target
      : null;
  const isRemote =
    ssh !== null ||
    (presentation !== null && presentation.entry.target._tag !== "PrimaryConnectionTarget");
  const phase = presentation?.connection.phase ?? "connected";
  const label = ssh
    ? `SSH: ${ssh.alias || ssh.hostname}`
    : isRemote
      ? (presentation?.entry.target.label ?? gt`Remote`)
      : gt`Local`;

  const prepared = preparedConnection._tag === "Some" ? preparedConnection.value : null;
  const bearerToken =
    prepared?.httpAuthorization?._tag === "Bearer" ? prepared.httpAuthorization.token : null;
  const remoteHttpBaseUrl = prepared?.httpBaseUrl ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the active remote SSH workspace with the local primary t3 server so local proxied agents can call remote_* MCP tools
  useEffect(() => {
    if (!isRemote || !primaryEnvironmentId || !remoteHttpBaseUrl || !bearerToken) return;
    void runAtomCommand(appAtomRegistry, remoteWorkspaceEnvironment.registerTarget, {
      environmentId: primaryEnvironmentId,
      input: {
        targetId: ideWorkspaceKey(props.environmentId, props.cwd),
        label,
        httpBaseUrl: remoteHttpBaseUrl,
        bearerToken,
        cwd: props.cwd,
      },
    });
  }, [
    isRemote,
    primaryEnvironmentId,
    remoteHttpBaseUrl,
    bearerToken,
    props.environmentId,
    props.cwd,
    label,
  ]);

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={cn(
              "flex shrink-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 font-medium hover:bg-accent",
              ssh
                ? "bg-primary/12 text-primary hover:bg-primary/20"
                : isRemote
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
            )}
          />
        }
      >
        {isRemote ? <ServerIcon className="size-3" /> : <LaptopIcon className="size-3" />}
        <span className="max-w-36 truncate">{label}</span>
        {isRemote ? (
          <span
            className={cn(
              "size-1.5 rounded-full",
              phase === "connected"
                ? "bg-success"
                : phase === "connecting" || phase === "reconnecting"
                  ? "bg-warning"
                  : "bg-destructive",
            )}
          />
        ) : null}
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" className="w-72">
        <div className="space-y-2.5 p-2.5 text-xs">
          <div className="space-y-0.5">
            <div className="font-medium text-foreground">{label}</div>
            <div className="font-mono text-3xs break-all text-muted-foreground">{props.cwd}</div>
          </div>
          {ssh ? (
            <div className="space-y-1 rounded border border-border/60 bg-muted/30 p-2 font-mono text-3xs text-muted-foreground">
              <div>
                {ssh.username ? `${ssh.username}@` : ""}
                {ssh.hostname}
                {ssh.port ? `:${ssh.port}` : ""}
              </div>
              {ssh.proxyJump ? (
                <div>
                  <T>
                    Jump: <Var>{ssh.proxyJump}</Var>
                  </T>
                </div>
              ) : null}
              {ssh.remoteInstallMode === "upload" ? (
                <div>
                  <T>Install channel: Upload local archive</T>
                </div>
              ) : null}
            </div>
          ) : null}
          <Button
            size="micro"
            variant="outline"
            className="w-full"
            onClick={() => void navigate({ to: "/settings" })}
          >
            <ServerIcon className="size-3" />
            <T>Manage SSH &amp; environments</T>
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function IdeStatusBar(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly activeTab: IdeTabSpec | null;
  readonly lsp: IdeWorkspaceLspState;
}) {
  const gt = useGT();
  const cursor = useIdeCursor();
  const showInlineBlame = useIdeWorkspaceStore((state) => state.showInlineBlame);
  const showInlayHints = useIdeWorkspaceStore((state) => state.showInlayHints);
  const formatOnSave = useIdeWorkspaceStore((state) => state.formatOnSave);
  const wordWrap = useIdeWorkspaceStore((state) => state.wordWrap);
  const editorFontSize = useIdeWorkspaceStore((state) => state.editorFontSize);
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const sshTarget =
    presentation?.entry.profile._tag === "Some" &&
    presentation.entry.profile.value._tag === "SshConnectionProfile"
      ? presentation.entry.profile.value.target
      : null;
  const activePath = props.activeTab ? tabPath(props.activeTab) : null;
  const language = activePath === null ? null : IDE_LANGUAGE_LABELS[ideLanguageForPath(activePath)];
  const activeLspLanguage = activePath ? lspLanguageForPath(activePath) : null;

  return (
    <div className="flex h-full min-w-0 flex-1 items-center gap-2 overflow-x-auto px-1 text-3xs whitespace-nowrap text-muted-foreground [scrollbar-width:none] [&>*]:shrink-0">
      <IdeEnvironmentStatusPill environmentId={props.environmentId} cwd={props.cwd} />
      <IdeConnectionStatus environmentId={props.environmentId} />
      {sshTarget ? <IdeSshPortForwardPopover target={sshTarget} /> : null}
      <IdeSystemMonitorPopover environmentId={props.environmentId} cwd={props.cwd} />
      <IdeGpuMonitorPopover environmentId={props.environmentId} />
      <IdeProcessManagerPopover environmentId={props.environmentId} />
      <IdeSnippetsPopover environmentId={props.environmentId} cwd={props.cwd} />
      <button
        type="button"
        className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded px-1 py-0.5 tabular-nums hover:bg-accent hover:text-foreground"
        aria-label={gt`Toggle Problems panel`}
        onClick={() => useIdeWorkspaceStore.getState().toggleRailView("problems")}
      >
        <span className="flex items-center gap-0.5">
          <AlertCircleIcon
            className={cn("size-3", props.lsp.errorCount > 0 && "text-destructive-foreground")}
          />
          {props.lsp.errorCount}
        </span>
        <span className="flex items-center gap-0.5">
          <AlertTriangleIcon
            className={cn("size-3", props.lsp.warningCount > 0 && "text-warning")}
          />
          {props.lsp.warningCount}
        </span>
      </button>
      <span className="min-w-0 truncate">{props.activeTab ? tabTitle(props.activeTab) : null}</span>
      <span className="ml-auto flex shrink-0 items-center gap-2.5 tabular-nums">
        <IdeLspStatusControl
          activeLanguageId={activeLspLanguage}
          statusesByServer={props.lsp.statusesByServer}
          environments={props.lsp.environments}
          onInstall={(serverKey) => {
            void props.lsp.installServer(serverKey);
          }}
          onRestart={(serverKey, overrides) => {
            void props.lsp.restartServer(serverKey, overrides);
          }}
          onGenerateCompileCommands={async () => {
            const res = await runLspGenerateCompileCommands(props.environmentId, props.cwd);
            if (res?.ok) {
              toastManager.add({
                type: "success",
                title: gt`Generated compile_commands.json`,
                ...(res.compileCommandsDir ? { description: res.compileCommandsDir } : {}),
              });
            } else {
              toastManager.add({
                type: "error",
                title: gt`Failed to generate compile_commands.json`,
                description: res?.output ?? gt`Check CMakeLists.txt and cmake installation.`,
              });
            }
          }}
        />
        {props.activeTab?.kind === "file" ? (
          <>
            {activeLspLanguage ? (
              <>
                <button
                  type="button"
                  className={cn(
                    "flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 hover:bg-accent",
                    showInlayHints && "text-foreground",
                  )}
                  aria-label={showInlayHints ? gt`Hide LSP inlay hints` : gt`Show LSP inlay hints`}
                  aria-pressed={showInlayHints}
                  onClick={() => useIdeWorkspaceStore.getState().toggleInlayHints()}
                >
                  <span>{showInlayHints ? gt`Hints: On` : gt`Hints: Off`}</span>
                </button>
                <button
                  type="button"
                  className={cn(
                    "flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 hover:bg-accent",
                    formatOnSave && "text-foreground",
                  )}
                  aria-label={formatOnSave ? gt`Disable format on save` : gt`Enable format on save`}
                  aria-pressed={formatOnSave}
                  onClick={() => useIdeWorkspaceStore.getState().toggleFormatOnSave()}
                >
                  <span>{formatOnSave ? gt`Fmt: On` : gt`Fmt: Off`}</span>
                </button>
              </>
            ) : null}
            <button
              type="button"
              className={cn(
                "flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 hover:bg-accent",
                wordWrap && "text-foreground",
              )}
              aria-label={wordWrap ? gt`Disable word wrap (Alt+Z)` : gt`Enable word wrap (Alt+Z)`}
              aria-pressed={wordWrap}
              onClick={() => useIdeWorkspaceStore.getState().toggleWordWrap()}
            >
              <span>{wordWrap ? gt`Wrap: On` : gt`Wrap`}</span>
            </button>
            <button
              type="button"
              className="flex cursor-pointer items-center rounded px-1 py-0.5 font-mono hover:bg-accent hover:text-foreground"
              aria-label={gt`Reset editor font size (Cmd/Ctrl +/- to zoom)`}
              onClick={() => useIdeWorkspaceStore.getState().setEditorFontSize(13)}
            >
              {editorFontSize}px
            </button>
            <button
              type="button"
              className={cn(
                "flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 hover:bg-accent",
                showInlineBlame && "text-foreground",
              )}
              aria-label={showInlineBlame ? gt`Hide inline Git blame` : gt`Show inline Git blame`}
              aria-pressed={showInlineBlame}
              onClick={() => useIdeWorkspaceStore.getState().toggleInlineBlame()}
            >
              <GitCommitHorizontalIcon className="size-3" />
              <span>{gt`Blame`}</span>
            </button>
          </>
        ) : null}
        {cursor && props.activeTab ? (
          <span>
            {cursor.selectedCharacters > 0
              ? gt`Ln ${{ line: cursor.line }}, Col ${{ column: cursor.column }} (${{ selected: cursor.selectedCharacters }} selected)`
              : gt`Ln ${{ line: cursor.line }}, Col ${{ column: cursor.column }}`}
          </span>
        ) : null}
        {language ? <span>{language}</span> : null}
      </span>
    </div>
  );
}

function EmptyEditor(props: { readonly shortcuts: IdeWorkspaceProps["shortcuts"] }) {
  const hint = (label: string | null, children: ReactNode) =>
    label === null ? null : (
      <li className="flex items-center justify-between gap-6">
        <span>{children}</span>
        <Kbd>{label}</Kbd>
      </li>
    );
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-xs text-sm text-muted-foreground">
        <p className="mb-3 text-center">
          <T>Open a file from the explorer, or ask the agent in the chat.</T>
        </p>
        <ul className="space-y-1.5 text-xs">
          {hint(props.shortcuts.filePicker, <T>Go to file</T>)}
          {hint(props.shortcuts.projectSearch, <T>Search in files</T>)}
          {hint(props.shortcuts.toggle, <T>Back to chat</T>)}
        </ul>
      </div>
    </div>
  );
}

interface IdeNavHistoryEntry {
  readonly spec: IdeTabSpec;
  readonly line?: IdeLineTarget;
}

interface IdeNavHistoryState {
  readonly entries: ReadonlyArray<IdeNavHistoryEntry>;
  readonly index: number;
}

const EMPTY_NAV_HISTORY: IdeNavHistoryState = { entries: [], index: -1 };

function IdeBreadcrumbBar(props: {
  readonly activeTab: IdeTabSpec | null;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly onGoBack: () => void;
  readonly onGoForward: () => void;
  readonly onQuickOpen: () => void;
  readonly onForkConversation?: (() => Promise<void>) | null;
  readonly isSplitOpen?: boolean;
  readonly onToggleSplit?: () => void;
}) {
  const gt = useGT();
  const [forking, setForking] = useState(false);
  const path = props.activeTab ? tabPath(props.activeTab) : null;
  const segments = path ? path.split("/").filter(Boolean) : [];
  const isExternal = props.activeTab?.kind === "external-file";

  return (
    <div className="flex h-7 shrink-0 items-center gap-1 border-b border-border/60 bg-background/80 px-2 text-3xs text-muted-foreground">
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          disabled={!props.canGoBack}
          aria-label={gt`Navigate back`}
          className="flex size-5 cursor-pointer items-center justify-center rounded hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          onClick={props.onGoBack}
        >
          <ArrowLeftIcon className="size-3.5" />
        </button>
        <button
          type="button"
          disabled={!props.canGoForward}
          aria-label={gt`Navigate forward`}
          className="flex size-5 cursor-pointer items-center justify-center rounded hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
          onClick={props.onGoForward}
        >
          <ArrowRightIcon className="size-3.5" />
        </button>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {isExternal ? (
          <span className="mr-1 inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-4xs text-muted-foreground">
            <LockIcon className="size-2.5" />
            <T>Read-only</T>
          </span>
        ) : null}
        {segments.length === 0 ? (
          <span className="truncate text-muted-foreground/70">
            <T>No file open</T>
          </span>
        ) : (
          segments.map((segment, index) => {
            const isLast = index === segments.length - 1;
            const key = segments.slice(0, index + 1).join("/");
            return (
              <span key={key} className="flex shrink-0 items-center gap-0.5">
                {index > 0 ? (
                  <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground/50" />
                ) : null}
                <span
                  className={cn(
                    "font-mono",
                    isLast ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {segment}
                </span>
              </span>
            );
          })
        )}
      </div>
      {props.onForkConversation ? (
        <button
          type="button"
          disabled={forking}
          aria-label={gt`Fork conversation`}
          className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
          onClick={() => {
            setForking(true);
            void props.onForkConversation?.().finally(() => setForking(false));
          }}
        >
          <GitForkIcon className={cn("size-3", forking && "motion-safe:animate-pulse")} />
          <span className="hidden sm:inline">
            <T>Fork</T>
          </span>
        </button>
      ) : null}
      {props.activeTab && props.onToggleSplit ? (
        <button
          type="button"
          aria-label={props.isSplitOpen ? gt`Close split editor` : gt`Split editor right`}
          aria-pressed={props.isSplitOpen}
          className={cn(
            "flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground",
            props.isSplitOpen ? "bg-accent text-foreground" : "text-muted-foreground",
          )}
          onClick={props.onToggleSplit}
        >
          <Columns2Icon className="size-3" />
        </button>
      ) : null}
      <button
        type="button"
        aria-label={gt`Quick open file`}
        className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={props.onQuickOpen}
      >
        <SearchIcon className="size-3" />
        <span className="hidden sm:inline">
          <T>Quick open</T>
        </span>
      </button>
    </div>
  );
}

export default function IdeWorkspace({ setToolHost, ...props }: IdeWorkspaceProps) {
  const gt = useGT();
  const { environmentId, cwd, threadKey } = props;
  const folders = useEnvironmentQueryData(
    props.trackedProjectId && !props.worktreePath
      ? filesystemEnvironment.listFolders({
          environmentId,
          input: { projectId: props.trackedProjectId },
        })
      : null,
  );
  const task = useEnvironmentQueryData(
    props.trackedProjectId && props.worktreePath
      ? filesystemEnvironment.taskFolder({
          environmentId,
          input: { worktreePath: props.worktreePath },
        })
      : null,
  );
  const gitFolders = ideGitFolders(
    cwd,
    threadGitRepositories({
      changed: [],
      folders: folders?.folders ?? null,
      taskFolder: task?.taskFolder ?? null,
      threadCwd: cwd,
    }),
  );
  const { resolvedTheme } = useTheme();
  const workspaceKey = ideWorkspaceKey(environmentId, cwd);
  const workspace = useIdeWorkspaceStore((state) =>
    selectIdeWorkspaceTabs(state.byWorkspace, workspaceKey),
  );
  const phone = props.layout === "phone";
  const compact = props.layout !== "wide";
  const problemsOpen = useIdeWorkspaceStore((state) => state.problemsOpen);
  const selectedRail = useIdeWorkspaceStore((state) => state.railView);
  // Let a tool opened from chat take over a phone's only pane. Tapping a view
  // again brings the rail back without closing the underlying tool or editor.
  const [covered, setCovered] = useState({
    tool: props.toolId,
    terminal: props.terminalOpen,
    problems: problemsOpen,
    rail: selectedRail,
  });
  const [railDismissed, setRailDismissed] = useState(
    !!workspace.activeTabId || !!props.toolId || props.terminalOpen || problemsOpen,
  );
  if (
    covered.tool !== props.toolId ||
    covered.terminal !== props.terminalOpen ||
    covered.problems !== problemsOpen ||
    covered.rail !== selectedRail
  ) {
    setCovered({
      tool: props.toolId,
      terminal: props.terminalOpen,
      problems: problemsOpen,
      rail: selectedRail,
    });
    if (covered.rail !== selectedRail) setRailDismissed(false);
    else if (props.toolId || props.terminalOpen || problemsOpen) setRailDismissed(true);
  }
  const railView = phone && railDismissed ? null : selectedRail;
  const splitRatio = useIdeWorkspaceStore((state) => state.splitRatio);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const selectedTab = workspace.tabs.find((tab) => tab.id === workspace.activeTabId) ?? null;
  const logTab = selectedTab?.kind === "file" && isLogTab(selectedTab) ? selectedTab : null;
  // Opening a log uses the output drawer. Keep the last editor (including a preview) mounted.
  const [editorId, setEditorId] = useState<string | null>(null);
  if (!logTab && editorId !== workspace.activeTabId) setEditorId(workspace.activeTabId);
  const activeTab = logTab
    ? (workspace.tabs.find((tab) => tab.id === editorId && !isLogTab(tab)) ??
      workspace.tabs.findLast((tab) => !isLogTab(tab)) ??
      null)
    : selectedTab;
  const splitTab =
    workspace.splitTabId != null
      ? (workspace.tabs.find((tab) => tab.id === workspace.splitTabId) ?? null)
      : null;
  const [tabContextMenu, setTabContextMenu] = useState<{
    readonly tab: IdeTabSpec;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const lsp = useIdeWorkspaceLsp(environmentId, cwd);
  const [dismissedInstallServers, setDismissedInstallServers] = useState<ReadonlySet<LspServerKey>>(
    () => new Set(),
  );
  const [referencesState, setReferencesState] = useState<{
    readonly title: string;
    readonly locations: ReadonlyArray<LspLocation>;
  } | null>(null);
  const [quickOpenState, setQuickOpenState] = useState<{
    readonly open: boolean;
    readonly initialQuery: string;
  }>({ open: false, initialQuery: "" });
  const [navHistory, setNavHistory] = useState<{
    readonly key: string;
    readonly state: IdeNavHistoryState;
  }>({ key: workspaceKey, state: EMPTY_NAV_HISTORY });
  const currentNav = navHistory.key === workspaceKey ? navHistory.state : EMPTY_NAV_HISTORY;
  const [pending, setPending] = useState<{
    readonly key: string;
    readonly paths: ReadonlySet<string>;
  }>({ key: workspaceKey, paths: EMPTY_PENDING });
  const pendingPaths = pending.key === workspaceKey ? pending.paths : EMPTY_PENDING;
  const handlePendingChange = useStableCallback((relativePath: string, isPending: boolean) => {
    setPending((current) => {
      const paths = new Set(current.key === workspaceKey ? current.paths : EMPTY_PENDING);
      if (isPending) paths.add(relativePath);
      else paths.delete(relativePath);
      return { key: workspaceKey, paths };
    });
  });
  const handleDismissInstallBanner = useStableCallback((serverKey: LspServerKey) => {
    setDismissedInstallServers((current) => {
      const next = new Set(current);
      next.add(serverKey);
      return next;
    });
  });
  const { width: railWidth, handlers: railResizeHandlers } = useResizableWidth({
    storageKey: "t3code:ide-rail-width",
    defaultWidth: 264,
    minWidth: 180,
    maxWidth: 560,
    edge: "right",
  });

  const pushNavHistory = useStableCallback((spec: IdeTabSpec, line?: IdeLineTarget) => {
    setNavHistory((current) => {
      const base = current.key === workspaceKey ? current.state : EMPTY_NAV_HISTORY;
      const top = base.entries[base.index];
      if (top && top.spec.id === spec.id && top.line === line) return current;
      const sliced = base.entries.slice(0, base.index + 1);
      const nextEntries = [...sliced, { spec, ...(line === undefined ? {} : { line }) }].slice(-50);
      return {
        key: workspaceKey,
        state: { entries: nextEntries, index: nextEntries.length - 1 },
      };
    });
  });

  const toggleView = (view: IdeRailView) => {
    const store = useIdeWorkspaceStore.getState();
    if (phone && view !== "problems" && railDismissed) {
      setRailDismissed(false);
      store.showRailView(view);
    } else store.toggleRailView(view);
  };
  const showTab = useStableCallback((spec: IdeTabSpec) => {
    if (phone) setRailDismissed(true);
    if (!isLogTab(spec)) props.onShowEditor();
    else if (problemsOpen) useIdeWorkspaceStore.getState().toggleRailView("problems");
  });
  const openTab = useStableCallback(
    (spec: IdeTabSpec, preview: boolean, line?: IdeLineTarget, recordHistory = true) => {
      showTab(spec);
      if (recordHistory) pushNavHistory(spec, line);
      useIdeWorkspaceStore.getState().openTab(workspaceKey, spec, {
        preview: preview && !isLogTab(spec),
        ...(line === undefined ? {} : { line }),
      });
    },
  );
  const navigateHistory = useStableCallback((delta: -1 | 1) => {
    const base = navHistory.key === workspaceKey ? navHistory.state : EMPTY_NAV_HISTORY;
    const nextIndex = base.index + delta;
    const target = base.entries[nextIndex];
    if (!target) return;
    setNavHistory({ key: workspaceKey, state: { entries: base.entries, index: nextIndex } });
    openTab(target.spec, false, target.line, false);
  });
  const openPath = useStableCallback(
    (path: string | IdeTabSpec, line: IdeLineTarget | undefined, preview: boolean) => {
      if (typeof path !== "string") {
        openTab(path, preview, line);
        return;
      }
      const cleaned = path.replace(/^file:\/\//u, "");
      const relative = workspaceRelativeFilePath(cleaned, cwd);
      const tab =
        relative !== null
          ? ideFileTab(relative)
          : isHostPath(cleaned)
            ? ideExternalFileTab(cleaned)
            : ideFileTab(cleaned.replace(/^\.\//u, ""));
      // A second click on a mounted tab does not remount its file query. Revalidate
      // even if git restore or an external edit left HEAD unchanged.
      if (activeTab?.id === tab.id || splitTab?.id === tab.id) {
        refreshIdeFile(environmentId, cwd, tabPath(tab));
      }
      openTab(tab, preview, line);
    },
  );
  const openLocation = useStableCallback((location: LspLocation) =>
    openTab(
      location.external ? ideExternalFileTab(location.path) : ideFileTab(location.path),
      false,
      location.range.start.line + 1,
    ),
  );
  const showReferences = useStableCallback(
    (title: string, locations: ReadonlyArray<LspLocation>) => {
      setReferencesState({ title, locations });
    },
  );
  const openCommitDiff = useStableCallback((relativePath: string, commitSha: string) => {
    openTab(
      ideDiffTab(
        { ref: `${commitSha}^`, path: relativePath },
        { ref: commitSha, path: relativePath },
      ),
      false,
    );
  });
  const openWorkingDiff = useStableCallback((relativePath: string, line?: number) => {
    openTab(
      ideDiffTab({ ref: "HEAD", path: relativePath }, { ref: null, path: relativePath }),
      false,
      line,
    );
  });
  const handleGoToLine = useStableCallback((line: number) => {
    if (!activeTab) return;
    if (activeTab.kind !== "diff") {
      openTab(activeTab, false, line);
    }
  });
  const fixDiagnosticsWithAgent = useStableCallback((entry: LspDiagnosticsEntry) => {
    props.onChatAction(ideFixDiagnosticsDraft(entry));
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- routes the thread's file links, which other surfaces open through the panel store, into this editor while it shows
  useEffect(() => {
    if (threadKey === null) return;
    return routeThreadFileOpensToIde(threadKey, openPath);
  }, [threadKey, openPath]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the status bar's caret readout, an external store, when no editor shows
  useEffect(() => {
    if (activeTab === null) setIdeCursor(null);
  }, [activeTab]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses the floating tab context menu on outside click or Escape
  useEffect(() => {
    if (!tabContextMenu) return;
    const dismiss = () => setTabContextMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTabContextMenu(null);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", onKey);
    };
  }, [tabContextMenu]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers IDE keyboard shortcuts (Cmd/Ctrl+P Quick Open, Ctrl+G Go to Line, Alt+Left/Right navigation) on window while mounted
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // CodeMirror's search field uses Ctrl+G for the next match. Don't also
      // open Quick Open over the search panel.
      if (
        event.defaultPrevented &&
        event.target instanceof Element &&
        event.target.closest(".cm-search")
      )
        return;
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey) {
        if (event.key.toLowerCase() === "o") {
          event.preventDefault();
          setQuickOpenState({ open: true, initialQuery: "@" });
          return;
        }
      }
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
        const lower = event.key.toLowerCase();
        if (lower === "p") {
          event.preventDefault();
          setQuickOpenState({ open: true, initialQuery: "" });
          return;
        }
        if (lower === "t") {
          event.preventDefault();
          setQuickOpenState({ open: true, initialQuery: "#" });
          return;
        }
        if (event.key === "=" || event.key === "+") {
          event.preventDefault();
          useIdeWorkspaceStore.getState().adjustEditorFontSize(1);
          return;
        }
        if (event.key === "-") {
          event.preventDefault();
          useIdeWorkspaceStore.getState().adjustEditorFontSize(-1);
          return;
        }
        if (event.key === "0") {
          event.preventDefault();
          useIdeWorkspaceStore.getState().setEditorFontSize(13);
          return;
        }
      }
      if (event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
        if (event.key.toLowerCase() === "g") {
          event.preventDefault();
          setQuickOpenState({ open: true, initialQuery: ":" });
          return;
        }
      }
      if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        if (event.key.toLowerCase() === "z") {
          event.preventDefault();
          useIdeWorkspaceStore.getState().toggleWordWrap();
          return;
        }
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          navigateHistory(-1);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          navigateHistory(1);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigateHistory]);

  const agent = useIdeAgentActivity({
    cwd,
    thread: props.agentThread,
    worktreePath: props.worktreePath,
    canFollow:
      (!compact || (props.dockHidden && (!phone || !railView))) &&
      pendingPaths.size === 0 &&
      !props.toolContent &&
      !problemsOpen &&
      !logTab,
    openFile: (path, line) => openTab(ideFileTab(path), true, line, false),
  });
  const tabContext: IdeTabContext = {
    agent: agent.activity,
    agentThread: props.agentThread,
    checkpoint: agent.checkpoint,
    environmentId,
    cwd,
    gitFolders,
    workspaceKey,
    workspaceRevision: props.workspaceRevision,
    dark: resolvedTheme === "dark",
    onChatAction: props.onChatAction,
    onPendingChange: handlePendingChange,
    lsp,
    dismissedInstallServers,
    onDismissInstallBanner: handleDismissInstallBanner,
    onOpenPath: openPath,
    onOpenLocation: openLocation,
    onShowReferences: showReferences,
    onOpenCommitDiff: openCommitDiff,
    onOpenWorkingDiff: openWorkingDiff,
  };
  const activeFilePath = activeTab?.kind === "file" ? activeTab.relativePath : null;
  const activeOutlinePath =
    activeTab?.kind === "file"
      ? activeTab.relativePath
      : activeTab?.kind === "external-file"
        ? activeTab.path
        : null;
  const problemCount = lsp.errorCount + lsp.warningCount;

  // The top row is the window's title bar: draggable on desktop, clear of a collapsed sidebar's controls.
  const titlebar = cn(
    "flex h-(--workspace-topbar-height) shrink-0 items-center",
    isElectron && "drag-region",
  );
  return (
    <div
      className={cn("flex min-h-0 min-w-0 flex-1 bg-background", phone && "flex-col")}
      data-ide-workspace
      onPointerDownCapture={(event) => {
        if (event.target instanceof Element && !event.target.closest("[data-ide-agent-controls]"))
          agent.pause();
      }}
      onWheelCapture={(event) => {
        if (event.target instanceof Element && event.target.closest(".cm-editor")) agent.pause();
      }}
      onKeyDownCapture={(event) => {
        if (event.target instanceof Element && event.target.closest(".cm-editor")) agent.pause();
      }}
    >
      <nav
        aria-label={gt`IDE views`}
        className={
          phone
            ? "flex h-11 shrink-0 items-center justify-evenly gap-1 border-b border-border/60 [&_button]:size-10"
            : "flex w-11 shrink-0 flex-col items-center gap-1 border-r border-border/60"
        }
      >
        {compact ? null : (
          <div className={cn(titlebar, "w-full justify-center")}>{props.modeControl}</div>
        )}
        <ActivityButton
          onToggle={toggleView}
          view="explorer"
          active={railView === "explorer"}
          label={gt`Explorer`}
        >
          <FilesIcon />
        </ActivityButton>
        <ActivityButton
          onToggle={toggleView}
          view="search"
          active={railView === "search"}
          label={gt`Search`}
        >
          <SearchIcon />
        </ActivityButton>
        <ActivityButton
          onToggle={toggleView}
          view="git"
          active={railView === "git"}
          label={gt`Source control`}
        >
          <GitBranchIcon />
        </ActivityButton>
        <ActivityButton
          onToggle={toggleView}
          view="outline"
          active={railView === "outline"}
          label={gt`Outline`}
        >
          <ListTreeIcon />
        </ActivityButton>
        <ActivityButton
          onToggle={toggleView}
          view="problems"
          active={problemsOpen}
          label={gt`Problems`}
          badgeCount={problemCount}
        >
          <AlertTriangleIcon />
        </ActivityButton>
      </nav>
      {railView === null ? null : (
        <aside
          aria-label={gt`IDE side panel`}
          className={
            phone
              ? "relative flex min-h-0 flex-1 flex-col"
              : "relative flex min-h-0 shrink-0 flex-col border-r border-border/60"
          }
          style={
            phone
              ? undefined
              : ({
                  maxWidth: "calc(100% - 21rem)",
                  [RESIZABLE_WIDTH_PROPERTY]: `${railWidth}px`,
                  width: `var(${RESIZABLE_WIDTH_PROPERTY})`,
                } as CSSProperties)
          }
        >
          <div
            className={cn(
              titlebar,
              "px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground",
              !compact && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
            )}
          >
            <span className="truncate">
              {railView === "explorer" ? (
                props.projectName
              ) : railView === "search" ? (
                <T>Search</T>
              ) : railView === "git" ? (
                <T>Source control</T>
              ) : railView === "outline" ? (
                <T>Outline</T>
              ) : (
                <T>Problems</T>
              )}
            </span>
          </div>
          {railView === "explorer" ? (
            <FileBrowserPanel
              key={workspaceKey}
              environmentId={environmentId}
              cwd={cwd}
              projectName={props.projectName}
              agentPath={
                agent.activity?.active &&
                agent.activity.last &&
                agent.activity.last.kind !== "command"
                  ? agent.activity.last.path
                  : null
              }
              selectedPath={activeFilePath}
              selectedPathRevealId={0}
              workspaceMutationId={props.workspaceRevision}
              onOpenFile={(relativePath, tabMode) =>
                openTab(ideFileTab(relativePath), tabMode === "preview")
              }
            />
          ) : railView === "search" ? (
            <Suspense fallback={null}>
              <IdeSearchPanel
                key={workspaceKey}
                environmentId={environmentId}
                cwd={cwd}
                onOpenMatch={(path, line, preview) => openTab(ideFileTab(path), preview, line)}
              />
            </Suspense>
          ) : railView === "git" ? (
            <Suspense fallback={null}>
              <IdeGitPanel
                key={workspaceKey}
                environmentId={environmentId}
                cwd={cwd}
                gitFolders={gitFolders}
                pendingPaths={pendingPaths}
                workspaceRevision={props.workspaceRevision}
                activeFilePath={activeFilePath}
                onOpenTab={(spec, preview) => openTab(spec, preview)}
                onChatAction={props.onChatAction}
                onOpenAgentChanges={props.onOpenAgentChanges}
              />
            </Suspense>
          ) : railView === "outline" ? (
            <Suspense fallback={null}>
              <IdeOutlinePanel
                environmentId={environmentId}
                cwd={cwd}
                activeFilePath={activeOutlinePath}
                onRevealLine={(line) => {
                  if (activeTab?.kind === "file" || activeTab?.kind === "external-file") {
                    openTab(activeTab, false, line);
                  }
                }}
              />
            </Suspense>
          ) : null}
          {phone ? null : (
            <RightPanelResizeHandle
              handlers={railResizeHandlers}
              label={gt`Resize side panel`}
              className="right-0 left-auto translate-x-1/2"
            />
          )}
        </aside>
      )}
      <div className={phone && railView ? "hidden" : "flex min-h-0 min-w-0 flex-1 flex-col"}>
        <div
          className={cn(
            titlebar,
            "items-end border-b border-border/60",
            !compact && railView === null && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          )}
        >
          <div
            role="tablist"
            aria-label={gt`Open editors`}
            className="flex h-full min-w-0 flex-1 items-end overflow-x-auto [scrollbar-width:none]"
            data-drag-region-clipped-no-drag
          >
            {workspace.tabs.map((tab) => {
              const active = !props.toolContent && tab.id === workspace.activeTabId;
              const dirty = tab.kind === "file" && pendingPaths.has(tab.relativePath);
              return (
                <SharedTooltipTrigger
                  key={tab.id}
                  label={tabTitle(tab)}
                  render={
                    <div
                      role="tab"
                      aria-selected={active}
                      draggable
                      className={cn(
                        "group/tab flex h-[calc(100%-0.375rem)] max-w-60 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md border border-b-0 px-2.5 text-xs",
                        active
                          ? "border-border/60 bg-background text-foreground"
                          : "border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                        workspace.previewTabId === tab.id && "italic",
                        dragOverTabId === tab.id &&
                          draggedTabId !== tab.id &&
                          "border-l-2 border-l-primary",
                      )}
                      onDragStart={(event) => {
                        setDraggedTabId(tab.id);
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", tab.id);
                      }}
                      onDragOver={(event) => {
                        if (!draggedTabId || draggedTabId === tab.id) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        setDragOverTabId(tab.id);
                      }}
                      onDragLeave={() => {
                        setDragOverTabId((cur) => (cur === tab.id ? null : cur));
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        const fromId = draggedTabId ?? event.dataTransfer.getData("text/plain");
                        if (fromId && fromId !== tab.id) {
                          useIdeWorkspaceStore.getState().reorderTab(workspaceKey, fromId, tab.id);
                        }
                        setDraggedTabId(null);
                        setDragOverTabId(null);
                      }}
                      onDragEnd={() => {
                        setDraggedTabId(null);
                        setDragOverTabId(null);
                      }}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setTabContextMenu({ tab, x: event.clientX, y: event.clientY });
                      }}
                      onClick={() => {
                        showTab(tab);
                        useIdeWorkspaceStore.getState().activateTab(workspaceKey, tab.id);
                      }}
                      onDoubleClick={() =>
                        useIdeWorkspaceStore.getState().keepTab(workspaceKey, tab.id)
                      }
                      onAuxClick={(event) => {
                        if (event.button === 1) {
                          event.preventDefault();
                          useIdeWorkspaceStore.getState().closeTab(workspaceKey, tab.id);
                        }
                      }}
                    />
                  }
                >
                  {tab.kind === "file" ||
                  tab.kind === "file-revision" ||
                  tab.kind === "external-file" ? (
                    <PierreEntryIcon
                      pathValue={tabPath(tab)}
                      kind="file"
                      theme={resolvedTheme}
                      className="size-3.5 shrink-0"
                    />
                  ) : null}
                  <TabLabel tab={tab} />
                  <button
                    type="button"
                    aria-label={gt`Close ${{ name: pathBaseName(tabPath(tab)) }}`}
                    className="relative flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-muted"
                    onClick={(event) => {
                      event.stopPropagation();
                      useIdeWorkspaceStore.getState().closeTab(workspaceKey, tab.id);
                    }}
                  >
                    {dirty ? (
                      <span className="size-2 rounded-full bg-foreground/70 group-hover/tab:hidden" />
                    ) : null}
                    <XIcon
                      className={cn(
                        "size-3",
                        dirty
                          ? "hidden group-hover/tab:block"
                          : active
                            ? "block"
                            : "invisible group-hover/tab:visible",
                      )}
                    />
                  </button>
                </SharedTooltipTrigger>
              );
            })}
          </div>
          <div className="flex h-full shrink-0 items-center">
            <IdeAgentActivity agent={agent} />
          </div>
          <div
            ref={setToolHost}
            className={cn(
              "flex h-full min-w-0 items-center [-webkit-app-region:no-drag]",
              props.toolCount ? "w-2/5 max-w-lg" : "w-10",
            )}
          />
          {!compact && props.layoutControls ? (
            <div
              className={cn(
                "flex h-full shrink-0 items-center pr-1",
                props.dockHidden && "wco:pr-(--workspace-native-controls-inset)",
              )}
            >
              {props.layoutControls}
            </div>
          ) : null}
        </div>
        {props.toolContent ? (
          <div
            className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
            data-ide-tool
            data-preview-panel-mode="embedded"
          >
            {props.toolContent}
          </div>
        ) : (
          <>
            <IdeBreadcrumbBar
              activeTab={activeTab}
              canGoBack={currentNav.index > 0}
              canGoForward={
                currentNav.index >= 0 && currentNav.index < currentNav.entries.length - 1
              }
              onGoBack={() => navigateHistory(-1)}
              onGoForward={() => navigateHistory(1)}
              onQuickOpen={() => setQuickOpenState({ open: true, initialQuery: "" })}
              onForkConversation={props.onForkConversation ?? null}
              isSplitOpen={splitTab !== null}
              onToggleSplit={() => {
                const store = useIdeWorkspaceStore.getState();
                if (splitTab !== null) {
                  store.setSplitTab(workspaceKey, null);
                } else if (activeTab) {
                  store.setSplitTab(workspaceKey, activeTab.id);
                }
              }}
            />
            <div ref={splitContainerRef} className={cn("flex min-h-0 flex-1", phone && "flex-col")}>
              <div
                className="min-h-0 min-w-0"
                style={
                  splitTab ? { flex: `0 0 ${Math.round(splitRatio * 1000) / 10}%` } : { flex: 1 }
                }
              >
                {activeTab ? (
                  <IdeTabContent key={activeTab.id} context={tabContext} tab={activeTab} />
                ) : (
                  <EmptyEditor shortcuts={props.shortcuts} />
                )}
              </div>
              {splitTab ? (
                <>
                  <div
                    role="separator"
                    aria-orientation={phone ? "horizontal" : "vertical"}
                    aria-label={gt`Resize split editor`}
                    className={cn(
                      "shrink-0 touch-none bg-border/60 transition-colors hover:bg-primary/60",
                      phone ? "h-2 cursor-row-resize" : "w-1 cursor-col-resize",
                    )}
                    onDoubleClick={() => useIdeWorkspaceStore.getState().setSplitRatio(0.5)}
                    onPointerDown={(event) => {
                      const target = event.currentTarget;
                      target.setPointerCapture(event.pointerId);
                      const onMove = (moveEvent: PointerEvent) => {
                        const rect = splitContainerRef.current?.getBoundingClientRect();
                        if (!rect || rect.width <= 0 || rect.height <= 0) return;
                        const ratio = phone
                          ? (moveEvent.clientY - rect.top) / rect.height
                          : (moveEvent.clientX - rect.left) / rect.width;
                        useIdeWorkspaceStore.getState().setSplitRatio(ratio);
                      };
                      const onUp = () => {
                        target.removeEventListener("pointermove", onMove);
                        target.removeEventListener("pointerup", onUp);
                        target.removeEventListener("pointercancel", onUp);
                      };
                      target.addEventListener("pointermove", onMove);
                      target.addEventListener("pointerup", onUp);
                      target.addEventListener("pointercancel", onUp);
                    }}
                  />
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                    <div className="flex h-7 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/25 px-2.5 text-3xs text-muted-foreground">
                      <span className="min-w-0 truncate font-mono text-foreground">
                        {tabTitle(splitTab)}
                      </span>
                      <button
                        type="button"
                        aria-label={gt`Close split editor`}
                        className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm hover:bg-accent hover:text-foreground"
                        onClick={() =>
                          useIdeWorkspaceStore.getState().setSplitTab(workspaceKey, null)
                        }
                      >
                        <XIcon className="size-3" />
                      </button>
                    </div>
                    <div className="min-h-0 flex-1">
                      <IdeTabContent
                        key={`split:${splitTab.id}`}
                        context={tabContext}
                        tab={splitTab}
                      />
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </>
        )}
        {agent.command && !problemsOpen && !logTab ? (
          <IdeCommandOutput agent={agent} item={agent.command} />
        ) : logTab || problemsOpen ? (
          <div
            data-ide-output
            className="flex h-[30%] min-h-24 flex-col overflow-hidden border-t border-border"
          >
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/50 px-2 text-xs">
              {problemsOpen ? <T>Problems</T> : logTab?.relativePath}
              <button
                className="rounded p-1 hover:bg-accent"
                aria-label={gt`Close`}
                onClick={() => {
                  const store = useIdeWorkspaceStore.getState();
                  if (problemsOpen) store.toggleRailView("problems");
                  else if (logTab) {
                    store.closeTab(workspaceKey, logTab.id);
                    if (activeTab) store.activateTab(workspaceKey, activeTab.id);
                  }
                }}
              >
                <XIcon className="size-3" />
              </button>
            </div>
            {problemsOpen ? (
              <Suspense fallback={null}>
                <IdeProblemsPanel
                  diagnosticsByPath={lsp.diagnosticsByPath}
                  onOpenLocation={(path, external, line) =>
                    openTab(external ? ideExternalFileTab(path) : ideFileTab(path), false, line)
                  }
                  onFixWithAgent={fixDiagnosticsWithAgent}
                />
              </Suspense>
            ) : logTab ? (
              <div className="min-h-0 flex-1">
                <IdeTabContent key={logTab.id} context={tabContext} tab={logTab} />
              </div>
            ) : null}
          </div>
        ) : null}
        {props.terminal}
        {tabContextMenu ? (
          <div
            role="menu"
            style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
            className="fixed z-50 min-w-44 rounded-md border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center rounded-sm px-2 py-1 text-left hover:bg-accent"
              onClick={() => {
                useIdeWorkspaceStore.getState().setSplitTab(workspaceKey, tabContextMenu.tab.id);
                setTabContextMenu(null);
              }}
            >
              <T>Split right</T>
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center rounded-sm px-2 py-1 text-left hover:bg-accent"
              onClick={() => {
                const rel = tabPath(tabContextMenu.tab);
                void navigator.clipboard?.writeText(rel);
                setTabContextMenu(null);
              }}
            >
              <T>Copy relative path</T>
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center rounded-sm px-2 py-1 text-left hover:bg-accent"
              onClick={() => {
                const rel = tabPath(tabContextMenu.tab);
                const full = isHostPath(rel) ? rel : `${cwd.replace(/\/+$/u, "")}/${rel}`;
                void navigator.clipboard?.writeText(full);
                setTabContextMenu(null);
              }}
            >
              <T>Copy full path</T>
            </button>
            <div className="my-1 h-px bg-border/60" />
            <button
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center rounded-sm px-2 py-1 text-left hover:bg-accent"
              onClick={() => {
                useIdeWorkspaceStore.getState().closeTab(workspaceKey, tabContextMenu.tab.id);
                setTabContextMenu(null);
              }}
            >
              <T>Close</T>
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center rounded-sm px-2 py-1 text-left hover:bg-accent"
              onClick={() => {
                useIdeWorkspaceStore.getState().closeOtherTabs(workspaceKey, tabContextMenu.tab.id);
                setTabContextMenu(null);
              }}
            >
              <T>Close others</T>
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center rounded-sm px-2 py-1 text-left hover:bg-accent"
              onClick={() => {
                useIdeWorkspaceStore
                  .getState()
                  .closeTabsToRight(workspaceKey, tabContextMenu.tab.id);
                setTabContextMenu(null);
              }}
            >
              <T>Close to the right</T>
            </button>
            <button
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center rounded-sm px-2 py-1 text-left hover:bg-accent"
              onClick={() => {
                useIdeWorkspaceStore.getState().closeAllTabs(workspaceKey);
                setTabContextMenu(null);
              }}
            >
              <T>Close all</T>
            </button>
          </div>
        ) : null}
        {referencesState ? (
          <IdeReferencesDrawer
            title={referencesState.title}
            locations={referencesState.locations}
            onSelect={openLocation}
            onClose={() => setReferencesState(null)}
          />
        ) : null}
        <div
          className="flex h-7 min-w-0 shrink-0 items-center gap-1 border-t border-border/60 px-1 pointer-coarse:h-10"
          data-ide-status-bar
        >
          {compact ? null : props.terminalControl}
          <IdeStatusBar environmentId={environmentId} cwd={cwd} activeTab={activeTab} lsp={lsp} />
        </div>
      </div>
      {quickOpenState.open ? (
        <Suspense fallback={null}>
          <IdeQuickOpenDialog
            open={quickOpenState.open}
            initialQuery={quickOpenState.initialQuery}
            environmentId={environmentId}
            cwd={cwd}
            activeFilePath={activeOutlinePath}
            openTabs={workspace.tabs}
            onOpenChange={(open) => setQuickOpenState((current) => ({ ...current, open }))}
            onOpenFile={(relativePath, line) => openTab(ideFileTab(relativePath), false, line)}
            onOpenLocation={openLocation}
            onGoToLine={handleGoToLine}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
