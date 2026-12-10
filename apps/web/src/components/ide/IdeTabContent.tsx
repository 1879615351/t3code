import type { EnvironmentId, LspLocation, LspRange, LspServerKey } from "@t3tools/contracts";
import { selectEnvironmentQueryData } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import type { EditorView } from "@codemirror/view";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Columns2Icon,
  GitCommitHorizontalIcon,
  LockIcon,
  MessageSquareIcon,
  RowsIcon,
  WholeWordIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  changeFileSaveSession,
  flushFileSaveSession,
  useFileSaveSession,
} from "~/components/files/fileSaveSessions";
import {
  getProjectFileContents,
  setProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Toggle } from "~/components/ui/toggle";
import type { ComposerThreadTarget } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { type IdeDiffSide, type IdeTabSpec, useIdeWorkspaceStore } from "~/ideWorkspaceStore";
import { isMacPlatform } from "~/lib/utils";
import { reviewEnvironment } from "~/state/review";

import {
  CodeMirrorDiffView,
  type IdeDiffNavigation,
  type IdeDiffProgress,
} from "./editor/CodeMirrorDiffView";
import { CodeMirrorEditor } from "./editor/CodeMirrorEditor";
import {
  type IdeGitBlameLine,
  ideGitBlameExtension,
  updateGitBlameState,
} from "./editor/cmGitBlameExtension";
import { ideGitGutterExtension, updateGitGutterHead } from "./editor/cmGitGutterExtension";
import { applyLspDiagnostics, applyLspTextEdits, ideLspExtension } from "./editor/cmLspExtension";
import { ideSelectionActions, type IdeEditorSelection } from "./editor/selectionActions";
import {
  addIdeSelectionToComposer,
  ideExplainBlameDraft,
  ideSelectionDraft,
  type IdeSelectionSource,
} from "./ideAgentActions";
import { IdeLspInstallBanner } from "./IdeLspControls";
import { shortRef } from "./idePaths";
import { setIdeCursor } from "./ideCursorStore";
import { useIdeFile, useIdeFileAtRef } from "./useIdeFile";
import {
  type IdeWorkspaceLspState,
  lspLanguageForPath,
  lspServerKeyForLanguage,
  runLspCodeActions,
  runLspCompletion,
  runLspDefinition,
  runLspFormatDocument,
  runLspHover,
  runLspReferences,
  runLspSignatureHelp,
  runLspSyncDocument,
} from "./useIdeLsp";

export interface IdeTabContext {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly workspaceKey: string;
  readonly workspaceRevision: string | null;
  readonly dark: boolean;
  readonly composerDraftTarget: ComposerThreadTarget;
  /** Null when the thread cannot start a side chat; `sideChatUnavailableReason` says why. */
  readonly onAskInSideChat: ((draft: string) => void) | null;
  readonly sideChatUnavailableReason: string | null;
  readonly onFocusComposer: () => void;
  readonly onPendingChange: (relativePath: string, pending: boolean) => void;
  readonly lsp: IdeWorkspaceLspState;
  readonly dismissedInstallServers: ReadonlySet<LspServerKey>;
  readonly onDismissInstallBanner: (serverKey: LspServerKey) => void;
  readonly onOpenLocation: (location: LspLocation) => void;
  readonly onShowReferences: (title: string, locations: ReadonlyArray<LspLocation>) => void;
  readonly onOpenCommitDiff: (relativePath: string, commitSha: string) => void;
  readonly onOpenWorkingDiff: (relativePath: string, line?: number) => void;
}

function TabMessage(props: { readonly children: ReactNode; readonly tone?: "error" }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <p
        className={
          props.tone === "error"
            ? "max-w-md text-center text-sm text-destructive-foreground"
            : "max-w-md text-center text-sm text-muted-foreground"
        }
      >
        {props.children}
      </p>
    </div>
  );
}

function TabLoading() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner />
    </div>
  );
}

function ReadOnlyBanner(props: { readonly children: ReactNode }) {
  return (
    <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border/60 bg-muted/40 px-3 text-3xs text-muted-foreground">
      <LockIcon className="size-3" />
      <span className="min-w-0 truncate">{props.children}</span>
    </div>
  );
}

/** The editor's selection bar, wired to the thread's side chat and composer. */
function useSelectionActions(
  context: IdeTabContext,
  read: () => { readonly source: IdeSelectionSource; readonly contents: string },
) {
  const gt = useGT();
  const mac = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
  const labels = useStableCallback(() => ({
    ask: gt`Ask`,
    edit: gt`Edit…`,
    addToChat: gt`Add to chat`,
    editPlaceholder: gt`Describe the change, then press Enter`,
    askShortcut: mac ? "⌘L" : "Ctrl+L",
    editShortcut: mac ? "⌘I" : "Ctrl+I",
  }));
  const ask = useStableCallback((selection: IdeEditorSelection) => {
    if (context.onAskInSideChat) {
      context.onAskInSideChat(ideSelectionDraft(read().source, selection));
    } else {
      toastManager.add({
        type: "info",
        title: gt`Side chat unavailable`,
        description: context.sideChatUnavailableReason ?? undefined,
      });
    }
  });
  const addToComposer = useStableCallback((selection: IdeEditorSelection, instruction: string) => {
    const { source, contents } = read();
    addIdeSelectionToComposer({
      target: context.composerDraftTarget,
      source,
      selection,
      fileContents: contents,
      instruction,
    });
    context.onFocusComposer();
  });
  const addToChat = useStableCallback((selection: IdeEditorSelection) =>
    addToComposer(selection, ""),
  );
  const [extension] = useState(() =>
    ideSelectionActions({ labels, onAsk: ask, onEdit: addToComposer, onAddToChat: addToChat }),
  );
  return extension;
}

function useRevealFor(workspaceKey: string, tabId: string) {
  const reveal = useIdeWorkspaceStore((state) =>
    state.reveal?.workspaceKey === workspaceKey && state.reveal.tabId === tabId
      ? state.reveal
      : null,
  );
  return reveal === null ? null : { line: reveal.line, requestId: reveal.requestId };
}

const consumeReveal = (requestId: number) =>
  useIdeWorkspaceStore.getState().consumeReveal(requestId);

function useIdeLspForFile(context: IdeTabContext, path: string, editorView: EditorView | null) {
  const gt = useGT();
  const lspLanguage = lspLanguageForPath(path);
  const serverKey = lspLanguage ? lspServerKeyForLanguage(lspLanguage) : null;
  const serverStatus = serverKey ? context.lsp.statusesByServer[serverKey] : undefined;
  const isReady = serverStatus?.phase === "ready";
  const fileDiagnostics = context.lsp.diagnosticsByPath[path]?.diagnostics ?? [];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes LSP availability when opening a supported language file without auto-installing
  useEffect(() => {
    if (!lspLanguage) return;
    void context.lsp.ensureServer(lspLanguage);
  }, [context.lsp, lspLanguage]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes server diagnostics into the mounted CodeMirror lint state
  useEffect(() => {
    if (!editorView || !lspLanguage) return;
    applyLspDiagnostics(editorView, fileDiagnostics);
  }, [editorView, lspLanguage, fileDiagnostics]);

  const isEnabled = useStableCallback(() => Boolean(lspLanguage && isReady));
  const handleSync = useStableCallback(
    (action: "open" | "change" | "close", version: number, text?: string) => {
      if (!lspLanguage) return;
      void runLspSyncDocument({
        environmentId: context.environmentId,
        cwd: context.cwd,
        path,
        languageId: lspLanguage,
        action,
        version,
        ...(text === undefined ? {} : { text }),
      });
    },
  );
  const handleHover = useStableCallback(async (position: { line: number; character: number }) => {
    if (!lspLanguage) return null;
    return runLspHover({
      environmentId: context.environmentId,
      cwd: context.cwd,
      path,
      languageId: lspLanguage,
      position,
    });
  });
  const handleDefinition = useStableCallback(
    async (position: { line: number; character: number }) => {
      if (!lspLanguage) return;
      const result = await runLspDefinition({
        environmentId: context.environmentId,
        cwd: context.cwd,
        path,
        languageId: lspLanguage,
        position,
      });
      if (!result || result.locations.length === 0) {
        toastManager.add({ type: "info", title: gt`No definition found` });
        return;
      }
      if (result.locations.length === 1) {
        context.onOpenLocation(result.locations[0]!);
      } else {
        context.onShowReferences(gt`Definitions`, result.locations);
      }
    },
  );
  const handleReferences = useStableCallback(
    async (position: { line: number; character: number }) => {
      if (!lspLanguage) return;
      const result = await runLspReferences({
        environmentId: context.environmentId,
        cwd: context.cwd,
        path,
        languageId: lspLanguage,
        position,
      });
      if (!result || result.locations.length === 0) {
        toastManager.add({ type: "info", title: gt`No references found` });
        return;
      }
      context.onShowReferences(gt`References`, result.locations);
    },
  );

  const handleCompletion = useStableCallback(
    async (position: { line: number; character: number }) => {
      if (!lspLanguage) return null;
      return runLspCompletion({
        environmentId: context.environmentId,
        cwd: context.cwd,
        path,
        languageId: lspLanguage,
        position,
      });
    },
  );
  const handleSignatureHelp = useStableCallback(
    async (position: { line: number; character: number }) => {
      if (!lspLanguage) return null;
      return runLspSignatureHelp({
        environmentId: context.environmentId,
        cwd: context.cwd,
        path,
        languageId: lspLanguage,
        position,
      });
    },
  );
  const handleFormatDocument = useStableCallback(async (view: EditorView) => {
    if (!lspLanguage) return;
    const result = await runLspFormatDocument({
      environmentId: context.environmentId,
      cwd: context.cwd,
      path,
      languageId: lspLanguage,
    });
    if (!result || result.edits.length === 0) {
      toastManager.add({ type: "info", title: gt`Document already formatted` });
      return;
    }
    applyLspTextEdits(view, result.edits);
  });
  const handleCodeActions = useStableCallback(async (view: EditorView, range: LspRange) => {
    if (!lspLanguage) return;
    const result = await runLspCodeActions({
      environmentId: context.environmentId,
      cwd: context.cwd,
      path,
      languageId: lspLanguage,
      range,
    });
    const first = result?.actions[0];
    if (!first) {
      toastManager.add({ type: "info", title: gt`No quick fixes available` });
      return;
    }
    applyLspTextEdits(view, first.edits);
    toastManager.add({ type: "success", title: first.title });
  });
  const [extension] = useState(() =>
    ideLspExtension({
      enabled: isEnabled,
      onSyncDocument: handleSync,
      onHover: handleHover,
      onDefinition: handleDefinition,
      onReferences: handleReferences,
      onCompletion: handleCompletion,
      onSignatureHelp: handleSignatureHelp,
      onFormatDocument: handleFormatDocument,
      onCodeActions: handleCodeActions,
    }),
  );

  return { lspLanguage, serverKey, serverStatus, extension };
}

function IdeFileBlameSync(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly editorView: EditorView | null;
}) {
  const result = useAtomValue(
    reviewEnvironment.fileBlame({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, relativePath: props.relativePath },
    }),
  );
  const blame = selectEnvironmentQueryData(result) ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes git blame ranges into the mounted CodeMirror view
  useEffect(() => {
    if (!props.editorView) return;
    updateGitBlameState(props.editorView, true, blame);
  }, [props.editorView, blame]);
  return null;
}

function IdeFileTab(props: {
  readonly context: IdeTabContext;
  readonly tab: Extract<IdeTabSpec, { kind: "file" }>;
}) {
  const { context, tab } = props;
  const gt = useGT();
  const { environmentId, cwd, workspaceKey } = context;
  const relativePath = tab.relativePath;
  const showInlineBlame = useIdeWorkspaceStore((state) => state.showInlineBlame);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const [selectedBlame, setSelectedBlame] = useState<IdeGitBlameLine | null>(null);
  const file = useIdeFile(environmentId, cwd, relativePath, context.workspaceRevision);
  const headFile = useIdeFileAtRef(
    environmentId,
    cwd,
    relativePath,
    "HEAD",
    context.workspaceRevision,
  );
  const saveTarget = { environmentId, cwd, relativePath };
  useFileSaveSession(saveTarget, context.onPendingChange);
  const reveal = useRevealFor(workspaceKey, tab.id);
  const selectionActions = useSelectionActions(context, () => ({
    source: { path: relativePath },
    contents: getProjectFileContents(environmentId, cwd, relativePath) ?? "",
  }));
  const lsp = useIdeLspForFile(context, relativePath, editorView);
  const handleBlameClick = useStableCallback((blame: IdeGitBlameLine) => {
    setSelectedBlame(blame);
  });
  const handleGutterHunkClick = useStableCallback((lineNumber: number) => {
    context.onOpenWorkingDiff(relativePath, lineNumber);
  });
  const [gitExtensions] = useState(() => [
    ideGitGutterExtension(handleGutterHunkClick),
    ideGitBlameExtension(handleBlameClick),
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes HEAD contents into the CodeMirror git gutter diff state
  useEffect(() => {
    if (!editorView) return;
    updateGitGutterHead(editorView, headFile.contents);
  }, [editorView, headFile.contents]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears inline blame decorations when toggled off
  useEffect(() => {
    if (!editorView || showInlineBlame) return;
    updateGitBlameState(editorView, false, null);
  }, [editorView, showInlineBlame]);

  const handleChange = (next: string) => {
    if (next === getProjectFileContents(environmentId, cwd, relativePath)) return;
    setProjectFileQueryData(environmentId, cwd, relativePath, next);
    changeFileSaveSession(saveTarget, next);
    useIdeWorkspaceStore.getState().keepTab(workspaceKey, tab.id);
  };
  const handleSave = () => {
    flushFileSaveSession(saveTarget);
    if (lsp.lspLanguage && lsp.serverStatus?.phase === "ready") {
      const savedText = getProjectFileContents(environmentId, cwd, relativePath);
      void runLspSyncDocument({
        environmentId,
        cwd,
        path: relativePath,
        languageId: lsp.lspLanguage,
        action: "save",
        version: 0,
        ...(savedText !== null ? { text: savedText } : {}),
      });
    }
  };
  if (file.contents === null) {
    if (file.isPending) return <TabLoading />;
    if (file.error) return <TabMessage tone="error">{file.error}</TabMessage>;
    if (file.missing) {
      return (
        <TabMessage>
          <T>This file does not exist anymore.</T>
        </TabMessage>
      );
    }
    if (file.binary) {
      return (
        <TabMessage>
          <T>This is a binary file. Open it from the files panel to preview it.</T>
        </TabMessage>
      );
    }
    return <TabLoading />;
  }
  const showInstallBanner =
    lsp.lspLanguage !== null &&
    lsp.serverStatus !== undefined &&
    (lsp.serverStatus.phase === "installing" ||
      (lsp.serverStatus.phase === "needs_install" &&
        !context.dismissedInstallServers.has(lsp.serverStatus.serverKey)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {showInlineBlame ? (
        <IdeFileBlameSync
          environmentId={environmentId}
          cwd={cwd}
          relativePath={relativePath}
          editorView={editorView}
        />
      ) : null}
      {showInstallBanner && lsp.lspLanguage && lsp.serverStatus ? (
        <IdeLspInstallBanner
          languageId={lsp.lspLanguage}
          status={lsp.serverStatus}
          onInstall={(serverKey) => {
            void context.lsp.installServer(serverKey);
          }}
          onDismiss={() => context.onDismissInstallBanner(lsp.serverStatus!.serverKey)}
        />
      ) : null}
      {selectedBlame ? (
        <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/60 bg-muted/40 px-3 text-xs">
          <GitCommitHorizontalIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-mono text-3xs text-muted-foreground">
            {shortRef(selectedBlame.commitSha)}
          </span>
          <span className="min-w-0 flex-1 truncate text-foreground">{selectedBlame.summary}</span>
          <span className="hidden shrink-0 text-3xs text-muted-foreground sm:inline">
            {selectedBlame.author}
          </span>
          <Button
            size="micro"
            variant="ghost"
            className="shrink-0"
            onClick={() => context.onOpenCommitDiff(relativePath, selectedBlame.commitSha)}
          >
            <T>View diff</T>
          </Button>
          {context.onAskInSideChat ? (
            <Button
              size="micro"
              variant="ghost"
              className="shrink-0"
              onClick={() =>
                context.onAskInSideChat?.(
                  ideExplainBlameDraft(
                    relativePath,
                    selectedBlame.line,
                    selectedBlame.commitSha,
                    selectedBlame.summary,
                  ),
                )
              }
            >
              <MessageSquareIcon className="size-3" />
              <T>Explain</T>
            </Button>
          ) : null}
          <Button
            size="icon-micro"
            variant="ghost"
            aria-label={gt`Close`}
            onClick={() => setSelectedBlame(null)}
          >
            <XIcon className="size-3" />
          </Button>
        </div>
      ) : null}
      {file.truncated ? (
        <ReadOnlyBanner>
          <T>This file is too large to edit here; it is shown in part, read-only.</T>
        </ReadOnlyBanner>
      ) : !file.writable ? (
        <ReadOnlyBanner>
          <T>Read-only</T>
        </ReadOnlyBanner>
      ) : null}
      <div className="min-h-0 flex-1">
        <CodeMirrorEditor
          cacheKey={`${workspaceKey}\u0000${tab.id}`}
          path={relativePath}
          contents={file.contents}
          readOnly={!file.writable}
          dark={context.dark}
          reveal={reveal}
          extensions={[selectionActions, lsp.extension, gitExtensions]}
          onChange={handleChange}
          onSave={handleSave}
          onCursorChange={setIdeCursor}
          onRevealHandled={consumeReveal}
          onViewChange={setEditorView}
        />
      </div>
    </div>
  );
}

function IdeReadOnlyTab(props: {
  readonly context: IdeTabContext;
  readonly tab: Extract<IdeTabSpec, { kind: "external-file" | "file-revision" }>;
}) {
  const { context, tab } = props;
  const gt = useGT();
  const path = tab.kind === "external-file" ? tab.path : tab.relativePath;
  const ref = tab.kind === "file-revision" ? tab.ref : null;
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const external = useIdeFile(
    context.environmentId,
    context.cwd,
    tab.kind === "external-file" ? path : null,
    null,
  );
  const revision = useIdeFileAtRef(
    context.environmentId,
    context.cwd,
    ref === null ? null : path,
    ref,
    context.workspaceRevision,
  );
  const file = tab.kind === "external-file" ? external : revision;
  const reveal = useRevealFor(context.workspaceKey, tab.id);
  const selectionActions = useSelectionActions(context, () => ({
    source: ref === null ? { path } : { path, ref },
    contents: file.contents ?? "",
  }));
  const lsp = useIdeLspForFile(context, tab.kind === "external-file" ? path : "", editorView);
  if (file.contents === null) {
    if (file.isPending) return <TabLoading />;
    if (file.error) return <TabMessage tone="error">{file.error}</TabMessage>;
    if (file.missing) {
      return (
        <TabMessage>
          {ref === null ? (
            <T>This file does not exist.</T>
          ) : (
            gt`This file did not exist at ${{ ref: shortRef(ref) }}.`
          )}
        </TabMessage>
      );
    }
    if (file.binary) {
      return (
        <TabMessage>
          <T>This is a binary file.</T>
        </TabMessage>
      );
    }
    return <TabLoading />;
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ReadOnlyBanner>
        {ref === null
          ? gt`${{ path }} (read-only)`
          : gt`${{ path }} at ${{ ref: shortRef(ref) }} (read-only)`}
      </ReadOnlyBanner>
      <div className="min-h-0 flex-1">
        <CodeMirrorEditor
          cacheKey={`${context.workspaceKey}\u0000${tab.id}`}
          path={path}
          contents={file.contents}
          readOnly
          dark={context.dark}
          reveal={reveal}
          extensions={
            tab.kind === "external-file" ? [selectionActions, lsp.extension] : selectionActions
          }
          onCursorChange={setIdeCursor}
          onRevealHandled={consumeReveal}
          onViewChange={setEditorView}
        />
      </div>
    </div>
  );
}

/** One side of a diff; a null side, or a file absent there, reads as empty. */
function useDiffSide(context: IdeTabContext, side: IdeDiffSide | null) {
  const working = useIdeFile(
    context.environmentId,
    context.cwd,
    side !== null && side.ref === null ? side.path : null,
    context.workspaceRevision,
  );
  const revision = useIdeFileAtRef(
    context.environmentId,
    context.cwd,
    side !== null && side.ref !== null ? side.path : null,
    side?.ref ?? null,
    context.workspaceRevision,
  );
  if (side === null) {
    return { contents: "", isPending: false, error: null, binary: false, writable: false };
  }
  const file = side.ref === null ? working : revision;
  return {
    contents: file.missing ? "" : file.contents,
    isPending: file.isPending,
    error: file.error,
    binary: file.binary,
    writable: side.ref === null && "writable" in file && file.writable,
  };
}

function IdeDiffTab(props: {
  readonly context: IdeTabContext;
  readonly tab: Extract<IdeTabSpec, { kind: "diff" }>;
}) {
  const { context, tab } = props;
  const gt = useGT();
  const { environmentId, cwd } = context;
  const layout = useIdeWorkspaceStore((state) => state.diffLayout);
  const ignoreWhitespace = useIdeWorkspaceStore((state) => state.diffIgnoreWhitespace);
  const base = useDiffSide(context, tab.base);
  const head = useDiffSide(context, tab.head);
  const navigationRef = useRef<IdeDiffNavigation>(null);
  const [progress, setProgress] = useState<IdeDiffProgress>({ total: 0, current: 0 });
  const path = tab.head?.path ?? tab.base?.path ?? "";
  const editablePath = tab.head?.ref === null && head.writable ? tab.head.path : null;
  const saveTarget = { environmentId, cwd, relativePath: editablePath ?? path };
  // Holds a save session only for a working-tree side that edits write to.
  useFileSaveSession(saveTarget, context.onPendingChange);
  const selectionActions = useSelectionActions(context, () => ({
    source:
      tab.head === null
        ? { path }
        : tab.head.ref === null
          ? { path: tab.head.path }
          : { path: tab.head.path, ref: tab.head.ref },
    contents: head.contents ?? "",
  }));
  const sideLabel = (side: IdeDiffSide | null) =>
    side === null ? gt`(none)` : side.ref === null ? gt`Working tree` : shortRef(side.ref);
  const handleChange = (next: string) => {
    if (editablePath === null) return;
    if (next === getProjectFileContents(environmentId, cwd, editablePath)) return;
    setProjectFileQueryData(environmentId, cwd, editablePath, next);
    changeFileSaveSession(saveTarget, next);
    useIdeWorkspaceStore.getState().keepTab(context.workspaceKey, tab.id);
  };
  const ready = base.contents !== null && head.contents !== null;
  const error = base.error ?? head.error;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border/60 px-2 text-3xs">
        <SharedTooltipTrigger
          label={path}
          render={<span className="min-w-0 truncate text-muted-foreground" />}
        >
          <span className="font-mono">{sideLabel(tab.base)}</span>
          {" ↔ "}
          <span className="font-mono">{sideLabel(tab.head)}</span>
        </SharedTooltipTrigger>
        <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
          {progress.total === 0
            ? gt`No changes`
            : gt`${{ current: progress.current }} / ${{ total: progress.total }} changes`}
        </span>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={gt`Previous change`}
              disabled={progress.total === 0}
              onClick={() => navigationRef.current?.previous()}
            />
          }
          label={gt`Previous change (Shift+Alt+F5)`}
        >
          <ArrowUpIcon />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={gt`Next change`}
              disabled={progress.total === 0}
              onClick={() => navigationRef.current?.next()}
            />
          }
          label={gt`Next change (Alt+F5)`}
        >
          <ArrowDownIcon />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Toggle
              size="xs"
              variant="ghost"
              aria-label={gt`Ignore whitespace`}
              pressed={ignoreWhitespace}
              onPressedChange={(pressed) =>
                useIdeWorkspaceStore.getState().setDiffIgnoreWhitespace(pressed)
              }
            />
          }
          label={gt`Ignore whitespace`}
        >
          <WholeWordIcon className="size-3.5" />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost"
              aria-label={layout === "split" ? gt`Show inline` : gt`Show side by side`}
              onClick={() =>
                useIdeWorkspaceStore
                  .getState()
                  .setDiffLayout(layout === "split" ? "unified" : "split")
              }
            />
          }
          label={layout === "split" ? gt`Show inline` : gt`Show side by side`}
        >
          {layout === "split" ? <RowsIcon /> : <Columns2Icon />}
        </SharedTooltipTrigger>
      </div>
      <div className="min-h-0 flex-1">
        {error ? (
          <TabMessage tone="error">{error}</TabMessage>
        ) : base.binary || head.binary ? (
          <TabMessage>
            <T>Binary files cannot be compared here.</T>
          </TabMessage>
        ) : !ready ? (
          <TabLoading />
        ) : (
          <CodeMirrorDiffView
            ref={navigationRef}
            path={path}
            original={base.contents ?? ""}
            modified={head.contents ?? ""}
            editable={editablePath !== null}
            layout={layout}
            ignoreWhitespace={ignoreWhitespace}
            dark={context.dark}
            modifiedExtensions={selectionActions}
            onChange={handleChange}
            onSave={() => flushFileSaveSession(saveTarget)}
            onProgressChange={setProgress}
          />
        )}
      </div>
    </div>
  );
}

export function IdeTabContent(props: {
  readonly context: IdeTabContext;
  readonly tab: IdeTabSpec;
}) {
  const { context, tab } = props;
  switch (tab.kind) {
    case "file":
      return <IdeFileTab key={tab.id} context={context} tab={tab} />;
    case "external-file":
    case "file-revision":
      return <IdeReadOnlyTab key={tab.id} context={context} tab={tab} />;
    case "diff":
      return <IdeDiffTab key={tab.id} context={context} tab={tab} />;
  }
}
