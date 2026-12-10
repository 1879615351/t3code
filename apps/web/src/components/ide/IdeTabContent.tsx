import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  Columns2Icon,
  LockIcon,
  RowsIcon,
  WholeWordIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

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

import {
  CodeMirrorDiffView,
  type IdeDiffNavigation,
  type IdeDiffProgress,
} from "./editor/CodeMirrorDiffView";
import { CodeMirrorEditor } from "./editor/CodeMirrorEditor";
import { ideSelectionActions, type IdeEditorSelection } from "./editor/selectionActions";
import {
  addIdeSelectionToComposer,
  ideSelectionDraft,
  type IdeSelectionSource,
} from "./ideAgentActions";
import { shortRef } from "./idePaths";
import { setIdeCursor } from "./ideCursorStore";
import { useIdeFile, useIdeFileAtRef } from "./useIdeFile";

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

function IdeFileTab(props: {
  readonly context: IdeTabContext;
  readonly tab: Extract<IdeTabSpec, { kind: "file" }>;
}) {
  const { context, tab } = props;
  const { environmentId, cwd, workspaceKey } = context;
  const relativePath = tab.relativePath;
  const file = useIdeFile(environmentId, cwd, relativePath, context.workspaceRevision);
  const saveTarget = { environmentId, cwd, relativePath };
  useFileSaveSession(saveTarget, context.onPendingChange);
  const reveal = useRevealFor(workspaceKey, tab.id);
  const selectionActions = useSelectionActions(context, () => ({
    source: { path: relativePath },
    contents: getProjectFileContents(environmentId, cwd, relativePath) ?? "",
  }));
  const handleChange = (next: string) => {
    if (next === getProjectFileContents(environmentId, cwd, relativePath)) return;
    setProjectFileQueryData(environmentId, cwd, relativePath, next);
    changeFileSaveSession(saveTarget, next);
    useIdeWorkspaceStore.getState().keepTab(workspaceKey, tab.id);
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
  return (
    <div className="flex h-full min-h-0 flex-col">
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
          extensions={selectionActions}
          onChange={handleChange}
          onSave={() => flushFileSaveSession(saveTarget)}
          onCursorChange={setIdeCursor}
          onRevealHandled={consumeReveal}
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
          extensions={selectionActions}
          onCursorChange={setIdeCursor}
          onRevealHandled={consumeReveal}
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
