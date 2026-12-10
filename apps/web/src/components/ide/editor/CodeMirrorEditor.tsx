import { Compartment, EditorState, type Extension, StateEffect } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useIdeWorkspaceStore } from "~/ideWorkspaceStore";

import {
  type IdeCursorInfo,
  cachedIdeEditor,
  cursorInfo,
  isOutsideChange,
  loadedIdeLanguage,
  loadIdeLanguageOnce,
  rememberIdeEditor,
  syncEditorContents,
} from "./editorCore";
import { ideLanguageForPath } from "./languages";
import { ideBaseExtensions } from "./setup";
import { ideEditorTheme } from "./theme";

interface CodeMirrorEditorProps {
  /** Where the editor keeps its state, history and scroll when the tab is hidden. */
  readonly cacheKey: string;
  readonly path: string;
  readonly contents: string;
  readonly readOnly: boolean;
  readonly dark: boolean;
  readonly reveal: { readonly line: number; readonly requestId: number } | null;
  /** Read once per mount; keep handlers in them stable. */
  readonly extensions?: Extension;
  readonly onChange?: (contents: string) => void;
  readonly onSave?: () => void;
  readonly onCursorChange?: (cursor: IdeCursorInfo) => void;
  readonly onRevealHandled?: (requestId: number) => void;
  readonly onViewChange?: (view: EditorView | null) => void;
}

export function CodeMirrorEditor(props: CodeMirrorEditorProps) {
  const { cacheKey, path, contents, readOnly, dark, reveal } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const wordWrap = useIdeWorkspaceStore((state) => state.wordWrap);
  const editorFontSize = useIdeWorkspaceStore((state) => state.editorFontSize);
  const [compartments] = useState(() => ({
    theme: new Compartment(),
    readOnly: new Compartment(),
    language: new Compartment(),
    wordWrap: new Compartment(),
    fontSize: new Compartment(),
  }));
  const handleChange = useStableCallback((next: string) => props.onChange?.(next));
  const handleSave = useStableCallback(() => props.onSave?.());
  const handleCursor = useStableCallback((cursor: IdeCursorInfo) => props.onCursorChange?.(cursor));
  const handleRevealHandled = useStableCallback((requestId: number) =>
    props.onRevealHandled?.(requestId),
  );
  const handleViewChange = useStableCallback((view: EditorView | null) =>
    props.onViewChange?.(view),
  );
  const language = ideLanguageForPath(path);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the imperative CodeMirror view for this mount and hands its state to the cache when the tab hides
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const extensions: Extension = [
      ideBaseExtensions(),
      compartments.theme.of(ideEditorTheme(dark)),
      compartments.readOnly.of(EditorState.readOnly.of(readOnly)),
      compartments.language.of(loadedIdeLanguage(language) ?? []),
      compartments.wordWrap.of(wordWrap ? EditorView.lineWrapping : []),
      compartments.fontSize.of(EditorView.theme({ "&": { fontSize: `${editorFontSize}px` } })),
      keymap.of([
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            handleSave();
            return true;
          },
        },
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some(isOutsideChange)) {
          handleChange(update.state.doc.toString());
        }
        if (update.docChanged || update.selectionSet) handleCursor(cursorInfo(update.state));
      }),
      props.extensions ?? [],
    ];
    const cached = cachedIdeEditor(cacheKey);
    // Reconfiguring keeps the cached history, which lives in a field both configurations share.
    const state = cached
      ? cached.state.update({ effects: StateEffect.reconfigure.of(extensions) }).state
      : EditorState.create({ doc: contents, extensions });
    const view = new EditorView({
      state,
      parent: host,
      ...(cached ? { scrollTo: cached.scroll } : {}),
    });
    viewRef.current = view;
    handleViewChange(view);
    syncEditorContents(view, contents);
    handleCursor(cursorInfo(view.state));
    let disposed = false;
    if (loadedIdeLanguage(language) === undefined) {
      void loadIdeLanguageOnce(language).then((extension) => {
        if (!disposed) view.dispatch({ effects: compartments.language.reconfigure(extension) });
      });
    }
    return () => {
      disposed = true;
      handleViewChange(null);
      rememberIdeEditor(cacheKey, view);
      view.destroy();
      viewRef.current = null;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the view is built once per tab; later prop changes reach it through the effects below
  }, [cacheKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes the app's light or dark theme into the CodeMirror view
  useEffect(() => {
    viewRef.current?.dispatch({ effects: compartments.theme.reconfigure(ideEditorTheme(dark)) });
  }, [compartments, dark]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes read-only access into the CodeMirror view
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.readOnly.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [compartments, readOnly]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- toggles CodeMirror line wrapping when user switches word wrap
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.wordWrap.reconfigure(wordWrap ? EditorView.lineWrapping : []),
    });
  }, [compartments, wordWrap]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates CodeMirror font size when user zooms editor typography
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.fontSize.reconfigure(
        EditorView.theme({ "&": { fontSize: `${editorFontSize}px` } }),
      ),
    });
  }, [compartments, editorFontSize]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies file contents that changed outside this editor, such as an agent's edit
  useEffect(() => {
    const view = viewRef.current;
    if (view) syncEditorContents(view, contents);
  }, [contents]);

  const revealLine = reveal?.line;
  const revealRequestId = reveal?.requestId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the CodeMirror caret to a requested line, once per request
  useEffect(() => {
    const view = viewRef.current;
    if (!view || revealLine === undefined || revealRequestId === undefined) return;
    const line = view.state.doc.line(Math.min(revealLine, view.state.doc.lines));
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    view.focus();
    handleRevealHandled(revealRequestId);
  }, [handleRevealHandled, revealLine, revealRequestId]);

  return <div ref={hostRef} className="h-full min-h-0 min-w-0" data-ide-editor />;
}
