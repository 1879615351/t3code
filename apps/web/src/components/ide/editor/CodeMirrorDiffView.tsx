import {
  type DiffConfig,
  diff,
  getChunks,
  goToNextChunk,
  goToPreviousChunk,
  MergeView,
  unifiedMergeView,
} from "@codemirror/merge";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import {
  isOutsideChange,
  loadedIdeLanguage,
  loadIdeLanguageOnce,
  syncEditorContents,
} from "./editorCore";
import { ideLanguageForPath } from "./languages";
import { ideBaseExtensions } from "./setup";
import { ideEditorTheme } from "./theme";

export interface IdeDiffNavigation {
  readonly next: () => void;
  readonly previous: () => void;
  readonly revertCurrentChunk: () => boolean;
  readonly revertAll: () => boolean;
}

export interface IdeDiffProgress {
  readonly total: number;
  /** 1-based index of the change the caret is in or after; 0 before the first. */
  readonly current: number;
}

interface CodeMirrorDiffViewProps {
  readonly ref?: Ref<IdeDiffNavigation>;
  readonly path: string;
  readonly original: string;
  readonly modified: string;
  /** True when the modified side is the working tree, which edits save to. */
  readonly editable: boolean;
  readonly layout: "split" | "unified";
  readonly ignoreWhitespace: boolean;
  readonly dark: boolean;
  /** Read once per mount; keep handlers in them stable. */
  readonly modifiedExtensions?: Extension;
  readonly onChange?: (contents: string) => void;
  readonly onSave?: () => void;
  readonly onProgressChange?: (progress: IdeDiffProgress) => void;
}

const stripWhitespace = (text: string) => text.replace(/\s+/g, "");
const lineBreaks = (text: string) => text.split("\n").length;

/**
 * Drops changes that only move whitespace within lines. Changes that add or remove lines stay,
 * so both sides still line up.
 */
const whitespaceInsensitiveDiff: NonNullable<DiffConfig["override"]> = (a, b) =>
  diff(a, b, { scanLimit: 500 }).filter((change) => {
    const before = a.slice(change.fromA, change.toA);
    const after = b.slice(change.fromB, change.toB);
    return (
      stripWhitespace(before) !== stripWhitespace(after) || lineBreaks(before) !== lineBreaks(after)
    );
  });

function progressOf(state: EditorState): IdeDiffProgress {
  const chunks = getChunks(state);
  if (!chunks) return { total: 0, current: 0 };
  const head = state.selection.main.head;
  const side = chunks.side === "a" ? "A" : "B";
  let current = 0;
  for (const [index, chunk] of chunks.chunks.entries()) {
    if (chunk[`from${side}`] <= head) current = index + 1;
  }
  return { total: chunks.chunks.length, current };
}

export function CodeMirrorDiffView({ ref, ...props }: CodeMirrorDiffViewProps) {
  const { path, original, modified, editable, layout, ignoreWhitespace, dark } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const modifiedViewRef = useRef<EditorView | null>(null);
  const viewsRef = useRef<readonly EditorView[]>([]);
  const [compartments] = useState(() => ({
    theme: new Compartment(),
    language: new Compartment(),
  }));
  const handleChange = useStableCallback((next: string) => props.onChange?.(next));
  const handleSave = useStableCallback(() => props.onSave?.());
  const handleProgress = useStableCallback((progress: IdeDiffProgress) =>
    props.onProgressChange?.(progress),
  );
  const language = ideLanguageForPath(path);

  useImperativeHandle(
    ref,
    () => ({
      next: () => {
        const view = modifiedViewRef.current;
        if (view) goToNextChunk(view);
      },
      previous: () => {
        const view = modifiedViewRef.current;
        if (view) goToPreviousChunk(view);
      },
      revertCurrentChunk: () => {
        const view = modifiedViewRef.current;
        if (!view || !editable) return false;
        const info = getChunks(view.state);
        if (!info || info.chunks.length === 0) return false;
        const head = view.state.selection.main.head;
        const isSideA = info.side === "a";
        let chosen = info.chunks[0]!;
        for (const chunk of info.chunks) {
          const from = isSideA ? chunk.fromA : chunk.fromB;
          if (from <= head) chosen = chunk;
        }
        const from = isSideA ? chosen.fromA : chosen.fromB;
        const to = isSideA ? chosen.toA : chosen.toB;
        const origFrom = isSideA ? chosen.fromB : chosen.fromA;
        const origTo = isSideA ? chosen.toB : chosen.toA;
        const replacement = original.slice(origFrom, origTo);
        view.dispatch({
          changes: { from, to, insert: replacement },
          selection: { anchor: from },
        });
        return true;
      },
      revertAll: () => {
        const view = modifiedViewRef.current;
        if (!view || !editable) return false;
        const currentDoc = view.state.doc.toString();
        if (currentDoc === original) return false;
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: original },
          selection: { anchor: 0 },
        });
        return true;
      },
    }),
    [editable, original],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the imperative CodeMirror merge view; layout, whitespace mode and the base text rebuild it
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const shared: Extension = [
      ideBaseExtensions(),
      compartments.theme.of(ideEditorTheme(dark)),
      compartments.language.of(loadedIdeLanguage(language) ?? []),
    ];
    const diffConfig: DiffConfig = ignoreWhitespace
      ? { scanLimit: 500, override: whitespaceInsensitiveDiff }
      : { scanLimit: 500 };
    const modifiedExtensions: Extension = [
      shared,
      EditorState.readOnly.of(!editable),
      keymap.of([
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            handleSave();
            return true;
          },
        },
        { key: "Alt-F5", run: goToNextChunk },
        { key: "Shift-Alt-F5", run: goToPreviousChunk },
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some(isOutsideChange)) {
          handleChange(update.state.doc.toString());
        }
        handleProgress(progressOf(update.state));
      }),
      props.modifiedExtensions ?? [],
    ];
    let destroy: () => void;
    let views: EditorView[];
    if (layout === "split") {
      const merge = new MergeView({
        a: { doc: original, extensions: [shared, EditorState.readOnly.of(true)] },
        b: { doc: modified, extensions: modifiedExtensions },
        parent: host,
        gutter: true,
        diffConfig,
      });
      merge.dom.classList.add("h-full", "overflow-auto");
      modifiedViewRef.current = merge.b;
      views = [merge.a, merge.b];
      destroy = () => merge.destroy();
    } else {
      const view = new EditorView({
        state: EditorState.create({
          doc: modified,
          extensions: [
            modifiedExtensions,
            unifiedMergeView({
              original,
              gutter: true,
              mergeControls: false,
              diffConfig,
            }),
          ],
        }),
        parent: host,
      });
      modifiedViewRef.current = view;
      views = [view];
      destroy = () => view.destroy();
    }
    viewsRef.current = views;
    let disposed = false;
    if (loadedIdeLanguage(language) === undefined) {
      void loadIdeLanguageOnce(language).then((extension) => {
        if (disposed) return;
        for (const view of views) {
          view.dispatch({ effects: compartments.language.reconfigure(extension) });
        }
      });
    }
    // The merge view computes its changes after the first update.
    queueMicrotask(() => {
      if (!disposed && modifiedViewRef.current) {
        handleProgress(progressOf(modifiedViewRef.current.state));
      }
    });
    return () => {
      disposed = true;
      modifiedViewRef.current = null;
      viewsRef.current = [];
      destroy();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- edits to the modified text and theme changes reach the live views through the effects below
  }, [layout, ignoreWhitespace, original, editable, language]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes the app's light or dark theme into the CodeMirror views
  useEffect(() => {
    const effects = compartments.theme.reconfigure(ideEditorTheme(dark));
    for (const view of viewsRef.current) view.dispatch({ effects });
  }, [compartments, dark]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies modified text that changed outside this view, such as an agent's edit to the working tree
  useEffect(() => {
    const view = modifiedViewRef.current;
    if (view) syncEditorContents(view, modified);
  }, [modified]);

  return <div ref={hostRef} className="h-full min-h-0 min-w-0" data-ide-editor />;
}
