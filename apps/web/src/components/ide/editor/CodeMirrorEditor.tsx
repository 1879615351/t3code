import { Compartment, EditorState, type Extension, StateEffect } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { resolveCitationLine } from "../ideCitation";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useIdeWorkspaceStore, type IdeRevealRequest } from "~/ideWorkspaceStore";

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
  readonly reveal: IdeRevealRequest | null;
  /** Read once per mount; keep handlers in them stable. */
  readonly extensions?: Extension;
  readonly onChange?: (contents: string) => void;
  readonly onSave?: () => void;
  readonly onCursorChange?: (cursor: IdeCursorInfo) => void;
  readonly onRevealHandled?: (requestId: number) => void;
  readonly onViewChange?: (view: EditorView | null) => void;
}

function goToLine(view: EditorView, number: number) {
  const line = view.state.doc.line(Math.min(number, view.state.doc.lines));
  view.dispatch({
    selection: { anchor: line.from },
    effects: EditorView.scrollIntoView(line.from, { y: "center" }),
  });
  view.focus();
}

export function CodeMirrorEditor(props: CodeMirrorEditorProps) {
  const gt = useGT();
  const [correction, setCorrection] = useState<{ original: number; match: number } | null>(null);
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

  const excerpt = reveal?.excerpt;
  const revealLine = reveal?.line;
  const revealRequestId = reveal?.requestId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the CodeMirror caret to a requested line, once per request
  useEffect(() => {
    const view = viewRef.current;
    if (!view || revealLine === undefined || revealRequestId === undefined) return;
    const match = excerpt ? resolveCitationLine(view.state.doc, revealLine, excerpt) : revealLine;
    setCorrection(match === revealLine ? null : { original: revealLine, match });
    goToLine(view, match);
    handleRevealHandled(revealRequestId);
  }, [excerpt, handleRevealHandled, revealLine, revealRequestId]);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {correction ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/60 bg-muted/40 px-2 py-1 text-3xs">
          <span role="status" className="mr-auto">
            {gt`Code in reply matched line ${{ line: correction.match }}`}
          </span>
          <Button
            size="micro"
            variant="outline"
            onClick={() => {
              if (viewRef.current) goToLine(viewRef.current, correction.original);
              setCorrection(null);
            }}
          >
            {gt`Go to line ${{ line: correction.original }}`}
          </Button>
          <Button
            size="icon-micro"
            variant="ghost"
            aria-label={gt`Dismiss`}
            onClick={() => setCorrection(null)}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
      <div ref={hostRef} className="min-h-0 min-w-0 flex-1" data-ide-editor />
    </div>
  );
}
