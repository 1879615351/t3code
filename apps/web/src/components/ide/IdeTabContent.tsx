import type {
  EnvironmentId,
  ScopedThreadRef,
  LspCodeAction,
  LspLocation,
  LspPosition,
  LspRange,
  LspServerKey,
  VcsStatusResult,
} from "@t3tools/contracts";
import { resolveWorkspaceFilePath } from "@t3tools/shared/path";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { AsyncResult } from "effect/reactivity";
import { runAtomCommand, selectEnvironmentQueryData } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { EditorView } from "@codemirror/view";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  Columns2Icon,
  GitCommitHorizontalIcon,
  LockIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  RowsIcon,
  Undo2Icon,
  WholeWordIcon,
  XIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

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
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { Toggle } from "~/components/ui/toggle";
import type { ComposerThreadTarget } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useIdeLayout } from "./useIdePanels";
import { type IdeDiffSide, type IdeTabSpec, useIdeWorkspaceStore } from "~/ideWorkspaceStore";
import { isMacPlatform } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { projectEnvironment } from "~/state/projects";
import { reviewEnvironment } from "~/state/review";
import { useEnvironmentQuerySelector } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";

import type { IdeDiffNavigation, IdeDiffProgress } from "./editor/CodeMirrorDiffView";
import { CodeMirrorEditor } from "./editor/CodeMirrorEditor";
import {
  type IdeGitBlameLine,
  ideGitBlameExtension,
  updateGitBlameState,
} from "./editor/cmGitBlameExtension";
import { ideGitGutterExtension, updateGitGutterHead } from "./editor/cmGitGutterExtension";
import {
  applyLspDiagnostics,
  applyLspTextEdits,
  applyLspTextEditsToString,
  ideLspExtension,
  updateLspInlayHints,
} from "./editor/cmLspExtension";
import { ideSelectionActions, type IdeEditorSelection } from "./editor/selectionActions";
import {
  addIdeSelectionToComposer,
  ideExplainBlameDraft,
  ideSelectionDraft,
  type IdeSelectionSource,
} from "./ideAgentActions";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { fileMarkdownBaseDir } from "~/components/files/FileMarkdownPreview";
import {
  IdeCsvTableView,
  IdeHtmlPreview,
  IdeImagePreview,
  isIdeCsvPath,
  isIdeHtmlPath,
  isIdeImagePath,
  isIdeLogPath,
  isIdeMarkdownPath,
} from "./IdeDataPreview";
import { IdeLspInstallBanner } from "./IdeLspControls";
import { type IdeGitFolder, ideGitFile, shortRef } from "./idePaths";
import { useVisiblePoll } from "./useVisiblePoll";
import { setIdeCursor } from "./ideCursorStore";
import { agentReviewExtension } from "./editor/cmAgentReview";

const ChatMarkdown = lazy(() => import("~/components/ChatMarkdown"));
const CodeMirrorDiffView = lazy(() =>
  import("./editor/CodeMirrorDiffView").then((m) => ({ default: m.CodeMirrorDiffView })),
);
const IdeAgentReview = lazy(() =>
  import("./IdeAgentReview").then((m) => ({ default: m.IdeAgentReview })),
);
import type { useIdeAgentActivity } from "./IdeAgentActivity";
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
  runLspInlayHints,
  runLspReferences,
  runLspRename,
  runLspSignatureHelp,
  runLspSyncDocument,
} from "./useIdeLsp";

export interface IdeTabContext {
  readonly agent: ReturnType<typeof useIdeAgentActivity>["activity"];
  readonly agentThread: ScopedThreadRef | null;
  readonly checkpoint: ReturnType<typeof useIdeAgentActivity>["checkpoint"];
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly gitFolders: readonly IdeGitFolder[];
  readonly workspaceKey: string;
  readonly workspaceRevision: string | null;
  readonly dark: boolean;
  readonly onChatAction: (action: string | ((target: ComposerThreadTarget) => void)) => void;
  readonly onPendingChange: (relativePath: string, pending: boolean) => void;
  readonly lsp: IdeWorkspaceLspState;
  readonly dismissedInstallServers: ReadonlySet<LspServerKey>;
  readonly onDismissInstallBanner: (serverKey: LspServerKey) => void;
  readonly onOpenPath: (path: string, line: number | undefined, preview: boolean) => void;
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

function ReadOnlyBanner(props: { readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-border/60 bg-muted/40 px-3 text-3xs text-muted-foreground">
      <LockIcon className="size-3" />
      <span className="min-w-0 truncate">{props.children}</span>
      {props.action}
    </div>
  );
}

/** The editor's selection bar, wired to the focused chat composer. */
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
    context.onChatAction(ideSelectionDraft(read().source, selection));
  });
  const addToComposer = useStableCallback((selection: IdeEditorSelection, instruction: string) => {
    const { source, contents } = read();
    context.onChatAction((target) =>
      addIdeSelectionToComposer({
        target,
        source,
        selection,
        fileContents: contents,
        instruction,
      }),
    );
  });
  const addToChat = useStableCallback((selection: IdeEditorSelection) =>
    addToComposer(selection, ""),
  );
  const [extension] = useState(() =>
    ideSelectionActions({ labels, onAsk: ask, onEdit: addToComposer, onAddToChat: addToChat }),
  );
  return extension;
}

function useRevealFor(workspaceKey: string, tabId: string, refreshing: boolean) {
  const reveal = useIdeWorkspaceStore((state) =>
    state.reveal?.workspaceKey === workspaceKey && state.reveal.tabId === tabId
      ? state.reveal
      : null,
  );
  return refreshing || reveal === null ? null : { line: reveal.line, requestId: reveal.requestId };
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
  const [quickFixMenu, setQuickFixMenu] = useState<{
    readonly view: EditorView;
    readonly actions: ReadonlyArray<LspCodeAction>;
    readonly x: number;
    readonly y: number;
  } | null>(null);
  const [renamePrompt, setRenamePrompt] = useState<{
    readonly view: EditorView;
    readonly position: LspPosition;
    readonly initialName: string;
  } | null>(null);
  const [editorContextMenu, setEditorContextMenu] = useState<{
    readonly view: EditorView;
    readonly position: LspPosition;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  const handleCodeActions = useStableCallback(async (view: EditorView, range: LspRange) => {
    if (!lspLanguage) return;
    const result = await runLspCodeActions({
      environmentId: context.environmentId,
      cwd: context.cwd,
      path,
      languageId: lspLanguage,
      range,
    });
    const actions = result?.actions ?? [];
    if (actions.length === 0) {
      toastManager.add({ type: "info", title: gt`No quick fixes available` });
      return;
    }
    if (actions.length === 1) {
      const only = actions[0]!;
      applyLspTextEdits(view, only.edits);
      toastManager.add({ type: "success", title: only.title });
      return;
    }
    const coords = view.coordsAtPos(view.state.selection.main.head);
    setQuickFixMenu({
      view,
      actions,
      x: coords ? Math.min(coords.left, window.innerWidth - 280) : 120,
      y: coords ? Math.min(coords.bottom + 4, window.innerHeight - 240) : 120,
    });
  });

  const handleOpenRename = useStableCallback((view: EditorView, position: LspPosition) => {
    const line = view.state.doc.line(
      Math.max(1, Math.min(position.line + 1, view.state.doc.lines)),
    );
    const text = line.text;
    let start = Math.min(position.character, text.length);
    let end = start;
    while (start > 0 && /[\w$]/u.test(text[start - 1] ?? "")) start -= 1;
    while (end < text.length && /[\w$]/u.test(text[end] ?? "")) end += 1;
    const word = text.slice(start, end);
    setRenamePrompt({ view, position, initialName: word });
  });

  const handleApplyRename = useStableCallback(async (newName: string) => {
    if (!renamePrompt || !lspLanguage) return;
    const trimmed = newName.trim();
    if (!trimmed || trimmed === renamePrompt.initialName) {
      setRenamePrompt(null);
      return;
    }
    const { view, position } = renamePrompt;
    setRenamePrompt(null);
    const result = await runLspRename({
      environmentId: context.environmentId,
      cwd: context.cwd,
      path,
      languageId: lspLanguage,
      position,
      newName: trimmed,
    });
    if (!result || result.fileEdits.length === 0) {
      toastManager.add({ type: "info", title: gt`Symbol cannot be renamed here` });
      return;
    }
    let updatedFiles = 0;
    for (const fileEdit of result.fileEdits) {
      if (fileEdit.path === path) {
        applyLspTextEdits(view, fileEdit.edits);
        updatedFiles += 1;
        continue;
      }
      let source: string | null =
        getProjectFileContents(context.environmentId, context.cwd, fileEdit.path) ?? null;
      if (source === null) {
        const readAtom = projectEnvironment.readFile({
          environmentId: context.environmentId,
          input: { cwd: context.cwd, relativePath: fileEdit.path, allowMissing: true },
        });
        const readRes = await appAtomRegistry.get(readAtom);
        if (readRes._tag !== "Success" || !readRes.value.exists) continue;
        source = readRes.value.contents;
      }
      const next = applyLspTextEditsToString(source, fileEdit.edits);
      if (next === source) continue;
      const writeRes = await runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
        environmentId: context.environmentId,
        input: { cwd: context.cwd, relativePath: fileEdit.path, contents: next },
      });
      if (writeRes._tag === "Success") {
        setProjectFileQueryData(context.environmentId, context.cwd, fileEdit.path, next);
        updatedFiles += 1;
      }
    }
    toastManager.add({
      type: "success",
      title: gt`Renamed symbol in ${{ count: updatedFiles }} file(s)`,
    });
  });

  const handleContextMenu = useStableCallback(
    (view: EditorView, position: LspPosition, clientX: number, clientY: number) => {
      setQuickFixMenu(null);
      setEditorContextMenu({
        view,
        position,
        x: Math.min(clientX, window.innerWidth - 220),
        y: Math.min(clientY, window.innerHeight - 240),
      });
    },
  );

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
      onRename: handleOpenRename,
      onContextMenu: handleContextMenu,
    }),
  );

  return {
    lspLanguage,
    serverKey,
    serverStatus,
    extension,
    quickFixMenu,
    setQuickFixMenu,
    renamePrompt,
    setRenamePrompt,
    handleApplyRename,
    editorContextMenu,
    setEditorContextMenu,
    handleDefinition,
    handleReferences,
    handleFormatDocument,
    handleCodeActions,
    handleOpenRename,
  };
}

function IdeRenameSymbolDialog(props: {
  readonly initialName: string;
  readonly onCancel: () => void;
  readonly onSubmit: (newName: string) => void;
}) {
  const gt = useGT();
  const [value, setValue] = useState(props.initialName);
  return (
    <Dialog open onOpenChange={(open) => (!open ? props.onCancel() : undefined)}>
      <DialogPopup className="max-w-sm">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            props.onSubmit(value);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Rename symbol</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Input
              autoFocus
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={gt`New symbol name`}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={props.onCancel}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={value.trim().length === 0}>
              <T>Rename</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function IdeFileBlameSync(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly workspaceRevision: string | null;
  readonly editorView: EditorView | null;
}) {
  const result = useAtomValue(
    revisionedQuery(
      reviewEnvironment.fileBlame({
        environmentId: props.environmentId,
        input: { cwd: props.cwd, relativePath: props.relativePath },
      }),
      props.workspaceRevision,
    ),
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
  const showInlayHints = useIdeWorkspaceStore((state) => state.showInlayHints);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const [selectedBlame, setSelectedBlame] = useState<IdeGitBlameLine | null>(null);
  const [csvTableMode, setCsvTableMode] = useState(() => isIdeCsvPath(relativePath));
  const [markdownMode, setMarkdownMode] = useState<"preview" | "split" | "source">(() =>
    isIdeMarkdownPath(relativePath) ? "preview" : "source",
  );
  const [htmlPreviewMode, setHtmlPreviewMode] = useState(() => isIdeHtmlPath(relativePath));
  const [followLog, setFollowLog] = useState(false);
  const isImage = isIdeImagePath(relativePath);
  const isCsv = isIdeCsvPath(relativePath);
  const isLog = isIdeLogPath(relativePath);
  const isMarkdown = isIdeMarkdownPath(relativePath);
  const isHtml = isIdeHtmlPath(relativePath);
  const file = useIdeFile(
    environmentId,
    cwd,
    isImage ? null : relativePath,
    context.workspaceRevision,
  );
  const gitFile = ideGitFile(cwd, context.gitFolders, relativePath);
  const headFile = useIdeFileAtRef(
    environmentId,
    gitFile.cwd,
    gitFile.path,
    "HEAD",
    context.workspaceRevision,
  );
  const saveTarget = { environmentId, cwd, relativePath };
  useFileSaveSession(saveTarget, context.onPendingChange);
  const reveal = useRevealFor(workspaceKey, tab.id, file.refreshing);
  const selectionActions = useSelectionActions(context, () => ({
    source: { path: relativePath },
    contents: file.contents ?? "",
  }));
  const lsp = useIdeLspForFile(context, relativePath, editorView);
  const handleBlameClick = useStableCallback((blame: IdeGitBlameLine) => {
    setSelectedBlame(blame);
  });
  const handleGutterHunkClick = useStableCallback((lineNumber: number) => {
    context.onOpenWorkingDiff(relativePath, lineNumber);
  });
  const [gitExtensions] = useState(() => [
    agentReviewExtension,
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

  useVisiblePoll(
    isLog && followLog ? JSON.stringify([environmentId, cwd, relativePath]) : null,
    2_000,
    () => {
      appAtomRegistry.refresh(
        projectEnvironment.readFile({
          environmentId,
          input: { cwd, relativePath, allowMissing: true },
        }),
      );
      if (editorView)
        editorView.dispatch({
          effects: EditorView.scrollIntoView(editorView.state.doc.length, { y: "end" }),
        });
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches LSP inlay hints for the open file and pushes them into CodeMirror decorations
  useEffect(() => {
    if (!editorView) return;
    if (!showInlayHints || !lsp.lspLanguage || lsp.serverStatus?.phase !== "ready") {
      updateLspInlayHints(editorView, []);
      return;
    }
    let cancelled = false;
    const lang = lsp.lspLanguage;
    const endLine = Math.max(0, (file.contents ? file.contents.split("\n").length : 1) - 1);
    const timer = window.setTimeout(() => {
      void runLspInlayHints({
        environmentId,
        cwd,
        path: relativePath,
        languageId: lang,
        range: {
          start: { line: 0, character: 0 },
          end: { line: endLine, character: 0 },
        },
      }).then((result) => {
        if (cancelled) return;
        updateLspInlayHints(editorView, result?.hints ?? []);
      });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    editorView,
    showInlayHints,
    lsp.lspLanguage,
    lsp.serverStatus?.phase,
    environmentId,
    cwd,
    relativePath,
    file.contents,
  ]);

  const handleChange = (next: string) => {
    if (next === file.contents) return;
    setProjectFileQueryData(environmentId, cwd, relativePath, next);
    changeFileSaveSession(saveTarget, next);
    useIdeWorkspaceStore.getState().keepTab(workspaceKey, tab.id);
  };
  const handleSave = () => {
    const finishSave = () => {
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
    const view = editorView;
    const lang = lsp.lspLanguage;
    if (
      !useIdeWorkspaceStore.getState().formatOnSave ||
      !file.writable ||
      view === null ||
      lang === null ||
      lsp.serverStatus?.phase !== "ready"
    ) {
      finishSave();
      return;
    }
    void runLspFormatDocument({
      environmentId,
      cwd,
      path: relativePath,
      languageId: lang,
    })
      .then((result) => {
        if (result && result.edits.length > 0) {
          applyLspTextEdits(view, result.edits);
        }
      })
      .finally(() => {
        finishSave();
      });
  };
  if (isImage) {
    return (
      <IdeImagePreview
        environmentId={environmentId}
        cwd={cwd}
        relativePath={relativePath}
        workspaceRevision={context.workspaceRevision}
      />
    );
  }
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
      {editorView && context.agent ? (
        <Suspense fallback={null}>
          <IdeAgentReview context={context} path={relativePath} view={editorView} file={file} />
        </Suspense>
      ) : null}
      {showInlineBlame ? (
        <IdeFileBlameSync
          environmentId={environmentId}
          cwd={gitFile.cwd}
          relativePath={gitFile.path}
          workspaceRevision={context.workspaceRevision}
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
          {context.onChatAction ? (
            <Button
              size="micro"
              variant="ghost"
              className="shrink-0"
              onClick={() =>
                context.onChatAction(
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
      {isCsv ? (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-2.5 text-3xs">
          <span className="text-muted-foreground">
            <T>CSV / TSV Preview</T>
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="micro"
              variant={csvTableMode ? "secondary" : "ghost"}
              onClick={() => setCsvTableMode(true)}
            >
              <T>Table</T>
            </Button>
            <Button
              size="micro"
              variant={!csvTableMode ? "secondary" : "ghost"}
              onClick={() => setCsvTableMode(false)}
            >
              <T>Source</T>
            </Button>
          </div>
        </div>
      ) : null}
      {isMarkdown ? (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-2.5 text-3xs">
          <span className="text-muted-foreground">
            <T>Markdown</T>
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="micro"
              variant={markdownMode === "preview" ? "secondary" : "ghost"}
              onClick={() => setMarkdownMode("preview")}
            >
              <T>Preview</T>
            </Button>
            <Button
              size="micro"
              variant={markdownMode === "split" ? "secondary" : "ghost"}
              onClick={() => setMarkdownMode("split")}
            >
              <T>Split</T>
            </Button>
            <Button
              size="micro"
              variant={markdownMode === "source" ? "secondary" : "ghost"}
              onClick={() => setMarkdownMode("source")}
            >
              <T>Source</T>
            </Button>
          </div>
        </div>
      ) : null}
      {isHtml ? (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-2.5 text-3xs">
          <span className="text-muted-foreground">
            <T>HTML Preview</T>
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="micro"
              variant={htmlPreviewMode ? "secondary" : "ghost"}
              onClick={() => setHtmlPreviewMode(true)}
            >
              <T>Preview</T>
            </Button>
            <Button
              size="micro"
              variant={!htmlPreviewMode ? "secondary" : "ghost"}
              onClick={() => setHtmlPreviewMode(false)}
            >
              <T>Source</T>
            </Button>
          </div>
        </div>
      ) : null}
      {isLog ? (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-2.5 text-3xs">
          <span className="text-muted-foreground">
            <T>Log viewer</T>
          </span>
          <Button
            size="micro"
            variant={followLog ? "secondary" : "ghost"}
            onClick={() => setFollowLog((cur) => !cur)}
          >
            {followLog ? <T>Following (tail -f)</T> : <T>Follow log</T>}
          </Button>
        </div>
      ) : null}
      {isCsv && csvTableMode ? (
        <div className="min-h-0 flex-1">
          <IdeCsvTableView path={relativePath} contents={file.contents} />
        </div>
      ) : isHtml && htmlPreviewMode ? (
        <div className="min-h-0 flex-1">
          <IdeHtmlPreview title={relativePath} contents={file.contents} />
        </div>
      ) : isMarkdown && markdownMode === "preview" ? (
        <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto bg-background">
          <Suspense fallback={<TabLoading />}>
            <ChatMarkdown
              text={maskMarkdownFrontmatter(file.contents)}
              cwd={cwd}
              imageBaseDir={fileMarkdownBaseDir(cwd, relativePath)}
              environmentId={environmentId}
              workspaceMutationId={context.workspaceRevision}
              className="mx-auto max-w-4xl px-6 py-5"
            />
          </Suspense>
        </div>
      ) : isMarkdown && markdownMode === "split" ? (
        <div className="flex min-h-0 flex-1">
          <div
            className="min-h-0 min-w-0 flex-1 border-r border-border/60"
            onPointerDown={() => {
              if (lsp.quickFixMenu) lsp.setQuickFixMenu(null);
              if (lsp.editorContextMenu) lsp.setEditorContextMenu(null);
            }}
          >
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
          <div className="scrollbar-gutter-both min-h-0 min-w-0 flex-1 overflow-auto bg-background">
            <Suspense fallback={<TabLoading />}>
              <ChatMarkdown
                text={maskMarkdownFrontmatter(file.contents)}
                cwd={cwd}
                imageBaseDir={fileMarkdownBaseDir(cwd, relativePath)}
                environmentId={environmentId}
                workspaceMutationId={context.workspaceRevision}
                className="mx-auto max-w-3xl px-5 py-4"
              />
            </Suspense>
          </div>
        </div>
      ) : (
        <div
          className="min-h-0 flex-1"
          onPointerDown={() => {
            if (lsp.quickFixMenu) lsp.setQuickFixMenu(null);
            if (lsp.editorContextMenu) lsp.setEditorContextMenu(null);
          }}
        >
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
      )}
      {lsp.quickFixMenu ? (
        <div
          role="menu"
          style={{ left: lsp.quickFixMenu.x, top: lsp.quickFixMenu.y }}
          className="fixed z-50 max-h-60 min-w-56 overflow-y-auto rounded-md border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="px-2 py-1 text-3xs font-medium text-muted-foreground">
            <T>Quick fixes</T>
          </div>
          {lsp.quickFixMenu.actions.map((action) => (
            <button
              key={`${action.kind ?? ""}:${action.title}`}
              type="button"
              role="menuitem"
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent"
              onClick={() => {
                applyLspTextEdits(lsp.quickFixMenu!.view, action.edits);
                toastManager.add({ type: "success", title: action.title });
                lsp.setQuickFixMenu(null);
              }}
            >
              <span className="truncate">{action.title}</span>
            </button>
          ))}
        </div>
      ) : null}
      {lsp.editorContextMenu ? (
        <div
          role="menu"
          style={{ left: lsp.editorContextMenu.x, top: lsp.editorContextMenu.y }}
          className="fixed z-50 min-w-48 rounded-md border border-border bg-popover p-1 text-xs text-popover-foreground shadow-md"
          onPointerDown={(event) => event.stopPropagation()}
        >
          {lsp.lspLanguage ? (
            <>
              <button
                type="button"
                role="menuitem"
                className="flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1 text-left hover:bg-accent"
                onClick={() => {
                  const pos = lsp.editorContextMenu!.position;
                  lsp.setEditorContextMenu(null);
                  void lsp.handleDefinition(pos);
                }}
              >
                <span>
                  <T>Go to definition</T>
                </span>
                <span className="font-mono text-3xs text-muted-foreground">F12</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1 text-left hover:bg-accent"
                onClick={() => {
                  const pos = lsp.editorContextMenu!.position;
                  lsp.setEditorContextMenu(null);
                  void lsp.handleReferences(pos);
                }}
              >
                <span>
                  <T>Find references</T>
                </span>
                <span className="font-mono text-3xs text-muted-foreground">Shift+F12</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1 text-left hover:bg-accent"
                onClick={() => {
                  const { view, position } = lsp.editorContextMenu!;
                  lsp.setEditorContextMenu(null);
                  lsp.handleOpenRename(view, position);
                }}
              >
                <span>
                  <T>Rename symbol</T>
                </span>
                <span className="font-mono text-3xs text-muted-foreground">F2</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1 text-left hover:bg-accent"
                onClick={() => {
                  const { view, position } = lsp.editorContextMenu!;
                  lsp.setEditorContextMenu(null);
                  void lsp.handleCodeActions(view, { start: position, end: position });
                }}
              >
                <span>
                  <T>Quick fix</T>
                </span>
                <span className="font-mono text-3xs text-muted-foreground">
                  {isMacPlatform(navigator.platform) ? "⌘." : "Ctrl+."}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1 text-left hover:bg-accent"
                onClick={() => {
                  const { view } = lsp.editorContextMenu!;
                  lsp.setEditorContextMenu(null);
                  void lsp.handleFormatDocument(view);
                }}
              >
                <span>
                  <T>Format document</T>
                </span>
                <span className="font-mono text-3xs text-muted-foreground">Shift+Alt+F</span>
              </button>
            </>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="flex w-full cursor-pointer items-center justify-between rounded-sm px-2 py-1 text-left hover:bg-accent"
            onClick={() => {
              const { view, position } = lsp.editorContextMenu!;
              lsp.setEditorContextMenu(null);
              const sel = view.state.selection.main;
              const startLine = view.state.doc.lineAt(sel.from).number;
              const endLine = view.state.doc.lineAt(sel.to).number;
              const lineNum = sel.empty ? position.line + 1 : startLine;
              const text = sel.empty
                ? view.state.doc.line(Math.max(1, Math.min(lineNum, view.state.doc.lines))).text
                : view.state.sliceDoc(sel.from, sel.to);
              context.onChatAction(
                ideSelectionDraft(
                  { path: relativePath },
                  {
                    startLine: sel.empty ? lineNum : startLine,
                    endLine: sel.empty ? lineNum : endLine,
                    text,
                  },
                ),
              );
            }}
          >
            <span>
              <T>Ask Agent</T>
            </span>
          </button>
        </div>
      ) : null}
      {lsp.renamePrompt ? (
        <IdeRenameSymbolDialog
          initialName={lsp.renamePrompt.initialName}
          onCancel={() => lsp.setRenamePrompt(null)}
          onSubmit={(nextName) => {
            void lsp.handleApplyRename(nextName);
          }}
        />
      ) : null}
    </div>
  );
}

function IdeReadOnlyTab(props: {
  readonly context: IdeTabContext;
  readonly tab: Extract<IdeTabSpec, { kind: "external-file" | "file-revision" }>;
}) {
  const { context, tab } = props;
  const gt = useGT();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const path = tab.kind === "external-file" ? tab.path : tab.relativePath;
  const ref = tab.kind === "file-revision" ? tab.ref : null;
  const history = tab.kind === "file-revision" ? tab.history : undefined;
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  // A line citation needs the source editor even for files that normally open in preview.
  const [htmlPreviewMode, setHtmlPreviewMode] = useState(() => !history && isIdeHtmlPath(path));
  const [markdownPreviewMode, setMarkdownPreviewMode] = useState(
    () => !history && isIdeMarkdownPath(path),
  );
  const [csvTableMode, setCsvTableMode] = useState(() => !history && isIdeCsvPath(path));
  const isHtml = isIdeHtmlPath(path);
  const isMarkdown = isIdeMarkdownPath(path);
  const isCsv = isIdeCsvPath(path);
  const isImage = isIdeImagePath(path);
  const isLocalProxyArtifact =
    tab.kind === "external-file" &&
    (path.includes("/local-proxy-workspace/") || path.includes("\\local-proxy-workspace\\"));
  const canFallbackToLocal =
    tab.kind === "external-file" &&
    primaryEnvironmentId !== null &&
    primaryEnvironmentId !== context.environmentId;
  const parentDir = (() => {
    const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return slash > 0 ? path.slice(0, slash) : "/";
  })();

  const external = useIdeFile(
    context.environmentId,
    context.cwd,
    tab.kind === "external-file" && !isLocalProxyArtifact ? path : null,
    null,
  );
  const shouldReadLocalFallback =
    canFallbackToLocal && (isLocalProxyArtifact || external.missing || external.error !== null);
  const localFallback = useIdeFile(
    primaryEnvironmentId ?? context.environmentId,
    parentDir,
    shouldReadLocalFallback ? path : null,
    null,
  );
  const gitFile = history ?? ideGitFile(context.cwd, context.gitFolders, path);
  const revision = useIdeFileAtRef(
    context.environmentId,
    gitFile.cwd,
    ref === null ? null : gitFile.path,
    ref,
    context.workspaceRevision,
    history?.lookup,
  );
  const revisionLabel = history?.turn
    ? gt`Turn ${{ count: history.turn }}`
    : shortRef(revision.ref ?? ref ?? "");
  const resolvedPath = history ? (revision.relativePath ?? path) : path;
  const openCurrent = history ? (
    <Button
      className="ml-auto shrink-0"
      size="micro"
      variant="ghost"
      onClick={() =>
        context.onOpenPath(
          resolveWorkspaceFilePath(resolvedPath, history.cwd),
          editorView?.state.doc.lineAt(editorView.state.selection.main.head).number,
          false,
        )
      }
    >{gt`Open current file`}</Button>
  ) : null;
  const usingLocalFallback =
    shouldReadLocalFallback &&
    (isLocalProxyArtifact || localFallback.contents !== null || localFallback.isPending);
  const file =
    tab.kind === "external-file" ? (usingLocalFallback ? localFallback : external) : revision;
  const effectiveEnvironmentId =
    usingLocalFallback && primaryEnvironmentId ? primaryEnvironmentId : context.environmentId;
  const effectiveCwd = usingLocalFallback ? parentDir : (history?.cwd ?? context.cwd);
  const reveal = useRevealFor(context.workspaceKey, tab.id, file.refreshing);
  const selectionActions = useSelectionActions(context, () => ({
    source: ref === null ? { path } : { path: resolvedPath, ref: revision.ref ?? ref },
    contents: file.contents ?? "",
  }));
  const lsp = useIdeLspForFile(
    context,
    tab.kind === "external-file" && !usingLocalFallback ? path : "",
    editorView,
  );
  if (isImage && tab.kind === "external-file") {
    return (
      <IdeImagePreview
        environmentId={effectiveEnvironmentId}
        cwd={effectiveCwd}
        relativePath={path}
        workspaceRevision={context.workspaceRevision}
      />
    );
  }
  if (file.contents === null) {
    if (file.isPending) return <TabLoading />;
    if (file.error) return <TabMessage tone="error">{file.error}</TabMessage>;
    if (file.missing) {
      return (
        <TabMessage>
          {ref === null ? (
            <T>This file does not exist.</T>
          ) : history ? (
            <>
              <T>The historical file is unavailable or the link matches multiple files.</T>{" "}
              {openCurrent}
            </>
          ) : (
            gt`This file did not exist at ${{ ref: revisionLabel }}.`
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
      <ReadOnlyBanner action={openCurrent}>
        {history ? (
          <SharedTooltipTrigger
            label={resolveWorkspaceFilePath(resolvedPath, history.cwd)}
            render={<span />}
          >
            {gt`${{ path: revisionLabel }} (read-only)`} · {resolvedPath}
          </SharedTooltipTrigger>
        ) : ref === null ? (
          usingLocalFallback ? (
            gt`${{ path }} (local · read-only)`
          ) : (
            gt`${{ path }} (read-only)`
          )
        ) : (
          gt`${{ path }} at ${{ ref: revisionLabel }} (read-only)`
        )}
      </ReadOnlyBanner>
      {isHtml ? (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-2.5 text-3xs">
          <span className="text-muted-foreground">
            <T>HTML Preview</T>
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="micro"
              variant={htmlPreviewMode ? "secondary" : "ghost"}
              onClick={() => setHtmlPreviewMode(true)}
            >
              <T>Preview</T>
            </Button>
            <Button
              size="micro"
              variant={!htmlPreviewMode ? "secondary" : "ghost"}
              onClick={() => setHtmlPreviewMode(false)}
            >
              <T>Source</T>
            </Button>
          </div>
        </div>
      ) : null}
      {isMarkdown ? (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-2.5 text-3xs">
          <span className="text-muted-foreground">
            <T>Markdown</T>
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="micro"
              variant={markdownPreviewMode ? "secondary" : "ghost"}
              onClick={() => setMarkdownPreviewMode(true)}
            >
              <T>Preview</T>
            </Button>
            <Button
              size="micro"
              variant={!markdownPreviewMode ? "secondary" : "ghost"}
              onClick={() => setMarkdownPreviewMode(false)}
            >
              <T>Source</T>
            </Button>
          </div>
        </div>
      ) : null}
      {isCsv ? (
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/60 bg-muted/20 px-2.5 text-3xs">
          <span className="text-muted-foreground">
            <T>CSV / TSV Preview</T>
          </span>
          <div className="flex items-center gap-1">
            <Button
              size="micro"
              variant={csvTableMode ? "secondary" : "ghost"}
              onClick={() => setCsvTableMode(true)}
            >
              <T>Table</T>
            </Button>
            <Button
              size="micro"
              variant={!csvTableMode ? "secondary" : "ghost"}
              onClick={() => setCsvTableMode(false)}
            >
              <T>Source</T>
            </Button>
          </div>
        </div>
      ) : null}
      {isHtml && htmlPreviewMode ? (
        <div className="min-h-0 flex-1">
          <IdeHtmlPreview title={path} contents={file.contents} />
        </div>
      ) : isMarkdown && markdownPreviewMode ? (
        <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-auto bg-background">
          <Suspense fallback={<TabLoading />}>
            <ChatMarkdown
              text={maskMarkdownFrontmatter(file.contents)}
              cwd={effectiveCwd}
              imageBaseDir={effectiveCwd}
              environmentId={effectiveEnvironmentId}
              workspaceMutationId={context.workspaceRevision}
              className="mx-auto max-w-4xl px-6 py-5"
            />
          </Suspense>
        </div>
      ) : isCsv && csvTableMode ? (
        <div className="min-h-0 flex-1">
          <IdeCsvTableView path={path} contents={file.contents} />
        </div>
      ) : (
        <div className="min-h-0 flex-1">
          <CodeMirrorEditor
            cacheKey={`${context.workspaceKey}\u0000${tab.id}`}
            path={path}
            contents={file.contents}
            readOnly
            dark={context.dark}
            reveal={reveal}
            extensions={
              tab.kind === "external-file" && !usingLocalFallback
                ? [selectionActions, lsp.extension]
                : selectionActions
            }
            onCursorChange={setIdeCursor}
            onRevealHandled={consumeReveal}
            onViewChange={setEditorView}
          />
        </div>
      )}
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
  const gitFile = ideGitFile(context.cwd, context.gitFolders, side?.path ?? "");
  const revision = useIdeFileAtRef(
    context.environmentId,
    gitFile.cwd,
    side !== null && side.ref !== null ? gitFile.path : null,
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
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  const narrow = useIdeLayout(panel) === "phone";
  // A small diff can also be one half of a desktop split. Keep that override local.
  const [narrowLayout, setNarrowLayout] = useState<"split" | "unified">("unified");
  const preferredLayout = useIdeWorkspaceStore((state) => state.diffLayout);
  const layout = narrow ? narrowLayout : preferredLayout;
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
    <div ref={setPanel} className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-1 border-b border-border/60 px-2 py-1 text-3xs pointer-coarse:[&_button]:min-h-8 pointer-coarse:[&_button]:min-w-8">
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
        {editablePath !== null && progress.total > 0 ? (
          <div className="flex shrink-0 items-center gap-1 border-r border-border/60 pr-1.5">
            <SharedTooltipTrigger
              render={
                <Button
                  size="micro"
                  variant="ghost"
                  onClick={() => navigationRef.current?.next()}
                />
              }
              label={gt`Keep this hunk and jump to next`}
            >
              <CheckIcon className="size-3" />
              <T>Keep</T>
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={
                <Button
                  size="micro"
                  variant="ghost"
                  onClick={() => {
                    if (navigationRef.current?.revertCurrentChunk()) {
                      flushFileSaveSession(saveTarget);
                      toastManager.add({ type: "info", title: gt`Reverted hunk` });
                    }
                  }}
                />
              }
              label={gt`Revert current hunk to base`}
            >
              <Undo2Icon className="size-3" />
              <T>Revert hunk</T>
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={
                <Button
                  size="micro"
                  variant="ghost"
                  onClick={() => {
                    if (navigationRef.current?.revertAll()) {
                      flushFileSaveSession(saveTarget);
                      toastManager.add({ type: "info", title: gt`Reverted file to base` });
                    }
                  }}
                />
              }
              label={gt`Revert all changes in this file`}
            >
              <RotateCcwIcon className="size-3" />
              <T>Revert file</T>
            </SharedTooltipTrigger>
          </div>
        ) : null}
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
                narrow
                  ? setNarrowLayout(layout === "split" ? "unified" : "split")
                  : useIdeWorkspaceStore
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
          <Suspense fallback={<TabLoading />}>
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
          </Suspense>
        )}
      </div>
    </div>
  );
}

function checkoutRevision(status: AsyncResult.AsyncResult<VcsStatusResult, unknown>) {
  const data = AsyncResult.getOrElse(status, () => null);
  return data?.isRepo ? JSON.stringify([data.refName, data.headOid]) : null;
}

export function IdeTabContent(props: {
  readonly context: IdeTabContext;
  readonly tab: IdeTabSpec;
}) {
  const { tab, context: workspace } = props;
  const livePath =
    tab.kind === "file"
      ? tab.relativePath
      : tab.kind === "diff"
        ? [tab.head, tab.base].find((side) => side && (side.ref === null || side.ref === "HEAD"))
            ?.path
        : undefined;
  const checkout = useEnvironmentQuerySelector(
    livePath
      ? vcsEnvironment.status({
          environmentId: workspace.environmentId,
          input: {
            cwd: ideGitFile(workspace.cwd, workspace.gitFolders, livePath).cwd,
            includeRemote: false,
          },
        })
      : null,
    checkoutRevision,
  );
  const context =
    checkout === null
      ? workspace
      : {
          ...workspace,
          workspaceRevision: JSON.stringify([workspace.workspaceRevision, checkout]),
        };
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
