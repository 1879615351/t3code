import type { EnvironmentId } from "@t3tools/contracts";
import { isHostPath } from "@t3tools/shared/path";
import { T, useGT } from "gt-react";
import {
  FilesIcon,
  GitBranchIcon,
  GitCompareArrowsIcon,
  LockIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";

import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon";
import FileBrowserPanel from "~/components/files/FileBrowserPanel";
import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { Kbd } from "~/components/ui/kbd";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import type { ComposerThreadTarget } from "~/composerDraftStore";
import { useResizableWidth, RESIZABLE_WIDTH_PROPERTY } from "~/hooks/useResizableWidth";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import {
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
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";

import { IDE_LANGUAGE_LABELS, ideLanguageForPath } from "./editor/languages";
import { setIdeCursor, useIdeCursor } from "./ideCursorStore";
import { IdeGitPanel } from "./IdeGitPanel";
import { pathBaseName, shortRef } from "./idePaths";
import { IdeSearchPanel } from "./IdeSearchPanel";
import { IdeTabContent, type IdeTabContext } from "./IdeTabContent";

export interface IdeWorkspaceProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly projectName: string;
  /** The thread whose file links open here while this workspace shows. */
  readonly threadKey: string | null;
  readonly workspaceRevision: string | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly onAskInSideChat: ((draft: string) => void) | null;
  readonly sideChatUnavailableReason: string | null;
  readonly onFocusComposer: () => void;
  readonly onOpenAgentChanges: (() => void) | null;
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
          <span className="shrink-0 font-mono text-muted-foreground">{shortRef(tab.ref)}</span>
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
      return `${tab.relativePath} @ ${tab.ref}`;
    case "diff":
      return `${tab.base ? `${tab.base.ref ?? "working tree"}:${tab.base.path}` : "∅"} ↔ ${
        tab.head ? `${tab.head.ref ?? "working tree"}:${tab.head.path}` : "∅"
      }`;
  }
}

function ActivityButton(props: {
  readonly view: IdeRailView;
  readonly active: boolean;
  readonly label: string;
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
            "flex size-9 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-4.5",
            props.active && "bg-accent text-foreground",
          )}
          onClick={() => useIdeWorkspaceStore.getState().toggleRailView(props.view)}
        />
      }
      label={props.label}
      side="right"
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

function IdeStatusBar(props: { readonly activeTab: IdeTabSpec | null }) {
  const gt = useGT();
  const cursor = useIdeCursor();
  const language =
    props.activeTab === null
      ? null
      : IDE_LANGUAGE_LABELS[ideLanguageForPath(tabPath(props.activeTab))];
  return (
    <div className="flex h-6 shrink-0 items-center gap-3 border-t border-border/60 px-3 text-3xs text-muted-foreground">
      <span className="min-w-0 truncate">{props.activeTab ? tabTitle(props.activeTab) : null}</span>
      <span className="ml-auto flex shrink-0 items-center gap-3 tabular-nums">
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

export default function IdeWorkspace(props: IdeWorkspaceProps) {
  const gt = useGT();
  const { environmentId, cwd, threadKey } = props;
  const { resolvedTheme } = useTheme();
  const workspaceKey = ideWorkspaceKey(environmentId, cwd);
  const workspace = useIdeWorkspaceStore((state) =>
    selectIdeWorkspaceTabs(state.byWorkspace, workspaceKey),
  );
  const railView = useIdeWorkspaceStore((state) => state.railView);
  const activeTab = workspace.tabs.find((tab) => tab.id === workspace.activeTabId) ?? null;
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
  const { width: railWidth, handlers: railResizeHandlers } = useResizableWidth({
    storageKey: "t3code:ide-rail-width",
    defaultWidth: 264,
    minWidth: 180,
    maxWidth: 560,
    edge: "right",
  });

  const openTab = useStableCallback((spec: IdeTabSpec, preview: boolean, line?: number) =>
    useIdeWorkspaceStore
      .getState()
      .openTab(workspaceKey, spec, { preview, ...(line === undefined ? {} : { line }) }),
  );
  const openPath = useStableCallback((path: string, line: number | undefined, preview: boolean) =>
    openTab(isHostPath(path) ? ideExternalFileTab(path) : ideFileTab(path), preview, line),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- routes the thread's file links, which other surfaces open through the panel store, into this editor while it shows
  useEffect(() => {
    if (threadKey === null) return;
    return routeThreadFileOpensToIde(threadKey, openPath);
  }, [threadKey, openPath]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the status bar's caret readout, an external store, when no editor shows
  useEffect(() => {
    if (activeTab === null) setIdeCursor(null);
  }, [activeTab]);

  const tabContext: IdeTabContext = {
    environmentId,
    cwd,
    workspaceKey,
    workspaceRevision: props.workspaceRevision,
    dark: resolvedTheme === "dark",
    composerDraftTarget: props.composerDraftTarget,
    onAskInSideChat: props.onAskInSideChat,
    sideChatUnavailableReason: props.sideChatUnavailableReason,
    onFocusComposer: props.onFocusComposer,
    onPendingChange: handlePendingChange,
  };
  const activeFilePath = activeTab?.kind === "file" ? activeTab.relativePath : null;

  // The top row is the window's title bar: draggable on desktop, clear of a collapsed sidebar's controls.
  const titlebar = cn(
    "flex h-(--workspace-topbar-height) shrink-0 items-center",
    isElectron && "drag-region",
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 bg-background" data-ide-workspace>
      <nav
        aria-label={gt`IDE views`}
        className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-border/60"
      >
        <div className={cn(titlebar, "w-full")} />
        <ActivityButton view="explorer" active={railView === "explorer"} label={gt`Explorer`}>
          <FilesIcon />
        </ActivityButton>
        <ActivityButton view="search" active={railView === "search"} label={gt`Search`}>
          <SearchIcon />
        </ActivityButton>
        <ActivityButton view="git" active={railView === "git"} label={gt`Source control`}>
          <GitBranchIcon />
        </ActivityButton>
      </nav>
      {railView === null ? null : (
        <aside
          aria-label={gt`IDE side panel`}
          className="relative flex min-h-0 shrink-0 flex-col border-r border-border/60"
          style={
            {
              [RESIZABLE_WIDTH_PROPERTY]: `${railWidth}px`,
              width: `var(${RESIZABLE_WIDTH_PROPERTY})`,
            } as CSSProperties
          }
        >
          <div
            className={cn(
              titlebar,
              "px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground",
              COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
            )}
          >
            <span className="truncate">
              {railView === "explorer" ? (
                props.projectName
              ) : railView === "search" ? (
                <T>Search</T>
              ) : (
                <T>Source control</T>
              )}
            </span>
          </div>
          {railView === "explorer" ? (
            <FileBrowserPanel
              key={workspaceKey}
              environmentId={environmentId}
              cwd={cwd}
              projectName={props.projectName}
              selectedPath={activeFilePath}
              selectedPathRevealId={0}
              workspaceMutationId={props.workspaceRevision}
              onOpenFile={(relativePath, tabMode) =>
                openTab(ideFileTab(relativePath), tabMode === "preview")
              }
            />
          ) : railView === "search" ? (
            <IdeSearchPanel
              key={workspaceKey}
              environmentId={environmentId}
              cwd={cwd}
              onOpenMatch={(path, line, preview) => openTab(ideFileTab(path), preview, line)}
            />
          ) : (
            <IdeGitPanel
              key={workspaceKey}
              environmentId={environmentId}
              cwd={cwd}
              workspaceRevision={props.workspaceRevision}
              activeFilePath={activeFilePath}
              onOpenTab={(spec, preview) => openTab(spec, preview)}
              onAskInSideChat={props.onAskInSideChat}
              onOpenAgentChanges={props.onOpenAgentChanges}
            />
          )}
          <RightPanelResizeHandle
            handlers={railResizeHandlers}
            label={gt`Resize side panel`}
            className="right-0 left-auto translate-x-1/2"
          />
        </aside>
      )}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          className={cn(
            titlebar,
            "items-end border-b border-border/60",
            railView === null && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
          )}
        >
          <div
            role="tablist"
            aria-label={gt`Open editors`}
            className="flex h-full min-w-0 flex-1 items-end overflow-x-auto [scrollbar-width:none]"
            data-drag-region-clipped-no-drag
          >
            {workspace.tabs.map((tab) => {
              const active = tab.id === workspace.activeTabId;
              const dirty = tab.kind === "file" && pendingPaths.has(tab.relativePath);
              return (
                <SharedTooltipTrigger
                  key={tab.id}
                  label={tabTitle(tab)}
                  render={
                    <div
                      role="tab"
                      aria-selected={active}
                      className={cn(
                        "group/tab flex h-[calc(100%-0.375rem)] max-w-60 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md border border-b-0 px-2.5 text-xs",
                        active
                          ? "border-border/60 bg-background text-foreground"
                          : "border-transparent text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                        workspace.previewTabId === tab.id && "italic",
                      )}
                      onClick={() =>
                        useIdeWorkspaceStore.getState().activateTab(workspaceKey, tab.id)
                      }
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
        </div>
        <div className="min-h-0 flex-1">
          {activeTab ? (
            <IdeTabContent key={activeTab.id} context={tabContext} tab={activeTab} />
          ) : (
            <EmptyEditor shortcuts={props.shortcuts} />
          )}
        </div>
        <IdeStatusBar activeTab={activeTab} />
      </div>
    </div>
  );
}
