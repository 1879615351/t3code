import type { EnvironmentId } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import type { IdeLineTarget } from "./components/ide/ideCitation";
import type { IdeHistoryLink } from "./components/ide/ideHistoryLink";
import { resolveStorage } from "./lib/storage";

export type IdeMode = "chat" | "ide";
export type IdeRailView = "explorer" | "search" | "git" | "outline" | "problems";
export type IdeDiffLayout = "split" | "unified";

/** One side of a diff: a file at a revision, or in the working tree when `ref` is null. */
export interface IdeDiffSide {
  readonly ref: string | null;
  readonly path: string;
}

export type IdeTabSpec =
  | { readonly id: `file:${string}`; readonly kind: "file"; readonly relativePath: string }
  /** A host file outside the workspace, such as a system header; always read-only. */
  | { readonly id: `external:${string}`; readonly kind: "external-file"; readonly path: string }
  | {
      readonly id: `revision:${string}`;
      readonly kind: "file-revision";
      readonly relativePath: string;
      readonly ref: string;
      readonly history?: IdeHistoryLink;
    }
  /** A null side is a file that does not exist there, such as an added or deleted file. */
  | {
      readonly id: `diff:${string}`;
      readonly kind: "diff";
      readonly base: IdeDiffSide | null;
      readonly head: IdeDiffSide | null;
    };

export interface IdeWorkspaceTabs {
  readonly tabs: ReadonlyArray<IdeTabSpec>;
  readonly activeTabId: string | null;
  /** The tab a single click opened, which the next single click replaces until it is kept. */
  readonly previewTabId: string | null;
  /** Optional secondary tab shown side-by-side in split editor mode. */
  readonly splitTabId?: string | null;
}

export interface IdeRevealRequest {
  readonly workspaceKey: string;
  readonly tabId: string;
  readonly line: number;
  readonly excerpt?: readonly string[];
  readonly requestId: number;
}

interface IdeWorkspaceStore {
  readonly mode: IdeMode;
  /** Shared by conversation routes in the current window. */
  readonly compactChat: boolean;
  /** A temporary override for this IDE session. Never changes normal chat settings. */
  readonly showHiddenActivity: boolean;
  readonly toggleHiddenActivity: () => void;
  readonly setCompactChat: (visible: boolean) => void;
  /** Null when the side panel is collapsed. */
  readonly problemsOpen: boolean;
  readonly railView: IdeRailView | null;
  readonly diffLayout: IdeDiffLayout;
  readonly diffIgnoreWhitespace: boolean;
  readonly showInlineBlame: boolean;
  readonly showInlayHints: boolean;
  readonly formatOnSave: boolean;
  readonly wordWrap: boolean;
  readonly editorFontSize: number;
  readonly splitRatio: number;
  readonly byWorkspace: Readonly<Record<string, IdeWorkspaceTabs>>;
  /** Not persisted: a reload should not jump the editor again. */
  readonly reveal: IdeRevealRequest | null;
  readonly toggleMode: () => void;
  readonly setMode: (mode: IdeMode) => void;
  readonly toggleRailView: (view: IdeRailView) => void;
  readonly showRailView: (view: IdeRailView) => void;
  readonly setDiffLayout: (layout: IdeDiffLayout) => void;
  readonly setDiffIgnoreWhitespace: (ignore: boolean) => void;
  readonly toggleInlineBlame: () => void;
  readonly toggleInlayHints: () => void;
  readonly toggleFormatOnSave: () => void;
  readonly toggleWordWrap: () => void;
  readonly setEditorFontSize: (size: number) => void;
  readonly adjustEditorFontSize: (delta: number) => void;
  readonly openTab: (
    workspaceKey: string,
    spec: IdeTabSpec,
    options?: { readonly preview?: boolean; readonly line?: IdeLineTarget },
  ) => void;
  readonly consumeReveal: (requestId: number) => void;
  readonly keepTab: (workspaceKey: string, tabId: string) => void;
  readonly activateTab: (workspaceKey: string, tabId: string) => void;
  readonly closeTab: (workspaceKey: string, tabId: string) => void;
  readonly closeOtherTabs: (workspaceKey: string, tabId: string) => void;
  readonly closeTabsToRight: (workspaceKey: string, tabId: string) => void;
  readonly closeAllTabs: (workspaceKey: string) => void;
  readonly setSplitTab: (workspaceKey: string, tabId: string | null) => void;
  readonly setSplitRatio: (ratio: number) => void;
  readonly reorderTab: (workspaceKey: string, fromTabId: string, toTabId: string) => void;
}

const EMPTY_WORKSPACE_TABS: IdeWorkspaceTabs = { tabs: [], activeTabId: null, previewTabId: null };

/** Saved workspaces beyond this drop the least recently used, so storage stays bounded. */
const MAX_SAVED_WORKSPACES = 40;

export function ideWorkspaceKey(environmentId: EnvironmentId, cwd: string): string {
  return `${environmentId}::${cwd}`;
}

export const ideFileTab = (relativePath: string): IdeTabSpec => ({
  id: `file:${relativePath}`,
  kind: "file",
  relativePath,
});

export const ideExternalFileTab = (path: string): IdeTabSpec => ({
  id: `external:${path}`,
  kind: "external-file",
  path,
});

export const ideRevisionTab = (relativePath: string, ref: string): IdeTabSpec => ({
  id: `revision:${ref}:${relativePath}`,
  kind: "file-revision",
  relativePath,
  ref,
});

export const ideHistoryTab = (history: IdeHistoryLink): IdeTabSpec => ({
  id: `revision:${JSON.stringify([history.cwd, history.ref, history.path, history.lookup])}`,
  kind: "file-revision",
  relativePath: history.path,
  ref: history.ref,
  history,
});

const diffSideKey = (side: IdeDiffSide | null) =>
  side === null ? "-" : `${side.ref ?? "@"}:${side.path}`;

export const ideDiffTab = (base: IdeDiffSide | null, head: IdeDiffSide | null): IdeTabSpec => ({
  id: `diff:${diffSideKey(base)}..${diffSideKey(head)}`,
  kind: "diff",
  base,
  head,
});

export function selectIdeWorkspaceTabs(
  byWorkspace: Readonly<Record<string, IdeWorkspaceTabs>>,
  workspaceKey: string,
): IdeWorkspaceTabs {
  return byWorkspace[workspaceKey] ?? EMPTY_WORKSPACE_TABS;
}

function updateWorkspace(
  byWorkspace: Readonly<Record<string, IdeWorkspaceTabs>>,
  workspaceKey: string,
  update: (current: IdeWorkspaceTabs) => IdeWorkspaceTabs,
): Readonly<Record<string, IdeWorkspaceTabs>> {
  const current = byWorkspace[workspaceKey] ?? EMPTY_WORKSPACE_TABS;
  const next = update(current);
  if (next === current) return byWorkspace;
  // Reinserting keeps the most recently used workspace last, which trimming relies on.
  const { [workspaceKey]: _previous, ...rest } = byWorkspace;
  if (next.tabs.length === 0) return rest;
  const keys = Object.keys(rest);
  const kept = keys.length >= MAX_SAVED_WORKSPACES ? keys.slice(1 - MAX_SAVED_WORKSPACES) : keys;
  return {
    ...Object.fromEntries(kept.map((key) => [key, rest[key]!])),
    [workspaceKey]: next,
  };
}

function withoutTabs(current: IdeWorkspaceTabs, closing: (id: string) => boolean) {
  const tabs = current.tabs.filter((tab) => !closing(tab.id));
  if (tabs.length === current.tabs.length) return current;
  let activeTabId = current.activeTabId;
  if (activeTabId !== null && closing(activeTabId)) {
    // Like an editor: the tab that slides into the closed tab's place becomes active.
    const index = current.tabs.findIndex((tab) => tab.id === activeTabId);
    const following = current.tabs.slice(index + 1).find((tab) => !closing(tab.id));
    const preceding = current.tabs
      .slice(0, index)
      .toReversed()
      .find((tab) => !closing(tab.id));
    activeTabId = (following ?? preceding)?.id ?? null;
  }
  return {
    tabs,
    activeTabId,
    previewTabId:
      current.previewTabId !== null && closing(current.previewTabId) ? null : current.previewTabId,
    splitTabId:
      current.splitTabId != null && closing(current.splitTabId)
        ? null
        : (current.splitTabId ?? null),
  };
}

let lastRevealRequestId = 0;

export const useIdeWorkspaceStore = create<IdeWorkspaceStore>()(
  persist(
    (set) => ({
      mode: "chat",
      compactChat: false,
      showHiddenActivity: false,
      toggleHiddenActivity: () =>
        set((state) => ({ showHiddenActivity: !state.showHiddenActivity })),
      setCompactChat: (compactChat) => set({ compactChat }),
      railView: "explorer",
      problemsOpen: false,
      diffLayout: "split",
      diffIgnoreWhitespace: false,
      showInlineBlame: true,
      showInlayHints: true,
      formatOnSave: false,
      wordWrap: false,
      editorFontSize: 13,
      splitRatio: 0.5,
      byWorkspace: {},
      reveal: null,
      toggleMode: () =>
        set((state) => ({
          mode: state.mode === "ide" ? "chat" : "ide",
          compactChat: false,
          showHiddenActivity: false,
        })),
      setMode: (mode) => set({ mode, compactChat: false, showHiddenActivity: false }),
      toggleRailView: (view) =>
        set((state) =>
          view === "problems"
            ? { problemsOpen: !state.problemsOpen }
            : { railView: state.railView === view ? null : view },
        ),
      showRailView: (view) =>
        set(view === "problems" ? { problemsOpen: true } : { railView: view }),
      setDiffLayout: (diffLayout) => set({ diffLayout }),
      setDiffIgnoreWhitespace: (diffIgnoreWhitespace) => set({ diffIgnoreWhitespace }),
      toggleInlineBlame: () => set((state) => ({ showInlineBlame: !state.showInlineBlame })),
      toggleInlayHints: () => set((state) => ({ showInlayHints: !state.showInlayHints })),
      toggleFormatOnSave: () => set((state) => ({ formatOnSave: !state.formatOnSave })),
      toggleWordWrap: () => set((state) => ({ wordWrap: !state.wordWrap })),
      setEditorFontSize: (size) =>
        set({ editorFontSize: Math.max(10, Math.min(24, Math.round(size))) }),
      adjustEditorFontSize: (delta) =>
        set((state) => ({
          editorFontSize: Math.max(10, Math.min(24, Math.round(state.editorFontSize + delta))),
        })),
      openTab: (workspaceKey, spec, options = {}) =>
        set((state) => {
          const preview = options.preview === true;
          const byWorkspace = updateWorkspace(state.byWorkspace, workspaceKey, (current) => {
            const existing = current.tabs.some((tab) => tab.id === spec.id);
            if (existing) {
              return {
                ...current,
                activeTabId: spec.id,
                // Opening a preview tab again keeps it a preview; any other open keeps it.
                previewTabId:
                  current.previewTabId === spec.id && !preview ? null : current.previewTabId,
              };
            }
            const previewIndex =
              preview && current.previewTabId !== null
                ? current.tabs.findIndex((tab) => tab.id === current.previewTabId)
                : -1;
            const tabs =
              previewIndex < 0
                ? [...current.tabs, spec]
                : current.tabs.map((tab, index) => (index === previewIndex ? spec : tab));
            return {
              tabs,
              activeTabId: spec.id,
              previewTabId: preview ? spec.id : current.previewTabId,
            };
          });
          return {
            byWorkspace,
            reveal:
              options.line === undefined
                ? state.reveal
                : {
                    workspaceKey,
                    tabId: spec.id,
                    line: Math.max(
                      1,
                      Math.trunc(
                        typeof options.line === "number" ? options.line : options.line.line,
                      ),
                    ),
                    ...(typeof options.line === "number" ? {} : { excerpt: options.line.excerpt }),
                    requestId: ++lastRevealRequestId,
                  },
          };
        }),
      consumeReveal: (requestId) =>
        set((state) => (state.reveal?.requestId === requestId ? { reveal: null } : state)),
      keepTab: (workspaceKey, tabId) =>
        set((state) => {
          if (selectIdeWorkspaceTabs(state.byWorkspace, workspaceKey).previewTabId !== tabId) {
            return state;
          }
          return {
            byWorkspace: updateWorkspace(state.byWorkspace, workspaceKey, (current) => ({
              ...current,
              previewTabId: null,
            })),
          };
        }),
      activateTab: (workspaceKey, tabId) =>
        set((state) => ({
          byWorkspace: updateWorkspace(state.byWorkspace, workspaceKey, (current) =>
            current.activeTabId === tabId || !current.tabs.some((tab) => tab.id === tabId)
              ? current
              : { ...current, activeTabId: tabId },
          ),
        })),
      closeTab: (workspaceKey, tabId) =>
        set((state) => ({
          byWorkspace: updateWorkspace(state.byWorkspace, workspaceKey, (current) =>
            withoutTabs(current, (id) => id === tabId),
          ),
        })),
      closeOtherTabs: (workspaceKey, tabId) =>
        set((state) => ({
          byWorkspace: updateWorkspace(state.byWorkspace, workspaceKey, (current) => ({
            ...withoutTabs(current, (id) => id !== tabId),
            activeTabId: current.tabs.some((tab) => tab.id === tabId) ? tabId : null,
          })),
        })),
      closeTabsToRight: (workspaceKey, tabId) =>
        set((state) => ({
          byWorkspace: updateWorkspace(state.byWorkspace, workspaceKey, (current) => {
            const index = current.tabs.findIndex((tab) => tab.id === tabId);
            if (index < 0 || index >= current.tabs.length - 1) return current;
            const toClose = new Set<string>(current.tabs.slice(index + 1).map((tab) => tab.id));
            return withoutTabs(current, (id) => toClose.has(id));
          }),
        })),
      closeAllTabs: (workspaceKey) =>
        set((state) => ({
          byWorkspace: updateWorkspace(state.byWorkspace, workspaceKey, () => EMPTY_WORKSPACE_TABS),
        })),
      setSplitTab: (workspaceKey, tabId) =>
        set((state) => ({
          byWorkspace: updateWorkspace(state.byWorkspace, workspaceKey, (current) => ({
            ...current,
            splitTabId: tabId !== null && current.tabs.some((t) => t.id === tabId) ? tabId : null,
          })),
        })),
      setSplitRatio: (ratio) =>
        set({ splitRatio: Math.max(0.2, Math.min(0.8, Number.isFinite(ratio) ? ratio : 0.5)) }),
      reorderTab: (workspaceKey, fromTabId, toTabId) =>
        set((state) => {
          if (fromTabId === toTabId) return state;
          return {
            byWorkspace: updateWorkspace(state.byWorkspace, workspaceKey, (current) => {
              const fromIdx = current.tabs.findIndex((t) => t.id === fromTabId);
              const toIdx = current.tabs.findIndex((t) => t.id === toTabId);
              if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return current;
              const nextTabs = [...current.tabs];
              const [moved] = nextTabs.splice(fromIdx, 1);
              if (!moved) return current;
              nextTabs.splice(toIdx, 0, moved);
              return { ...current, tabs: nextTabs };
            }),
          };
        }),
    }),
    {
      name: "t3code:ide-workspace:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      merge: (persisted, current) => {
        const saved = persisted as Partial<typeof current> | undefined;
        return saved?.railView === "problems"
          ? { ...current, ...saved, railView: "explorer", problemsOpen: true }
          : { ...current, ...saved };
      },
      partialize: ({
        mode,
        railView,
        problemsOpen,
        diffLayout,
        diffIgnoreWhitespace,
        showInlineBlame,
        showInlayHints,
        formatOnSave,
        wordWrap,
        editorFontSize,
        splitRatio,
        byWorkspace,
      }) => ({
        mode,
        railView,
        problemsOpen,
        diffLayout,
        diffIgnoreWhitespace,
        showInlineBlame,
        showInlayHints,
        formatOnSave,
        wordWrap,
        editorFontSize,
        splitRatio,
        byWorkspace,
      }),
    },
  ),
);

type IdeFileOpener = (
  target: string | IdeTabSpec,
  line: IdeLineTarget | undefined,
  preview: boolean,
) => void;

// File links route here while a thread shows IDE mode, so chat links open in its editor.
const ideFileOpeners = new Map<string, IdeFileOpener>();

/** Sends `threadKey`'s file opens to `open` until the returned cleanup runs. */
export function routeThreadFileOpensToIde(threadKey: string, open: IdeFileOpener): () => void {
  ideFileOpeners.set(threadKey, open);
  return () => {
    if (ideFileOpeners.get(threadKey) === open) ideFileOpeners.delete(threadKey);
  };
}

/** True when the thread's IDE editor took the file open. */
export function openThreadFileInIde(
  threadKey: string,
  target: string | IdeTabSpec,
  line: IdeLineTarget | undefined,
  preview: boolean,
): boolean {
  const open = ideFileOpeners.get(threadKey);
  if (open === undefined) return false;
  open(target, line, preview);
  return true;
}
