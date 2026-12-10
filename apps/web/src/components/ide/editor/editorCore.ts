import {
  Annotation,
  type EditorState,
  type Extension,
  type StateEffect,
  Transaction,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { type IdeLanguageId, loadIdeLanguage } from "./languages";

export interface IdeCursorInfo {
  readonly line: number;
  readonly column: number;
  readonly selectedCharacters: number;
}

const loadedLanguages = new Map<IdeLanguageId, Extension>();

/** The language's extension once loaded, so a later editor applies it without a flash. */
export function loadedIdeLanguage(language: IdeLanguageId): Extension | undefined {
  return loadedLanguages.get(language);
}

export function loadIdeLanguageOnce(language: IdeLanguageId): Promise<Extension> {
  const loaded = loadedLanguages.get(language);
  if (loaded !== undefined) return Promise.resolve(loaded);
  return loadIdeLanguage(language).then((extension) => {
    loadedLanguages.set(language, extension);
    return extension;
  });
}

interface CachedEditor {
  readonly state: EditorState;
  readonly scroll: StateEffect<unknown>;
}

const MAX_CACHED_EDITORS = 30;
const editorCache = new Map<string, CachedEditor>();

export function cachedIdeEditor(cacheKey: string): CachedEditor | undefined {
  return editorCache.get(cacheKey);
}

export function rememberIdeEditor(cacheKey: string, view: EditorView): void {
  editorCache.delete(cacheKey);
  editorCache.set(cacheKey, { state: view.state, scroll: view.scrollSnapshot() });
  if (editorCache.size > MAX_CACHED_EDITORS) {
    const oldest = editorCache.keys().next().value;
    if (oldest !== undefined) editorCache.delete(oldest);
  }
}

/** Drops kept editor state, for a tab that closed. */
export function forgetIdeEditor(cacheKey: string): void {
  editorCache.delete(cacheKey);
}

const fromOutside = Annotation.define<boolean>();

export const isOutsideChange = (transaction: Transaction) =>
  transaction.annotation(fromOutside) === true;

/** Applies `contents` as the smallest single replacement, so the selection and scroll survive. */
export function syncEditorContents(view: EditorView, contents: string): void {
  const current = view.state.doc.toString();
  if (current === contents) return;
  let start = 0;
  const shortest = Math.min(current.length, contents.length);
  while (start < shortest && current.charCodeAt(start) === contents.charCodeAt(start)) start += 1;
  let currentEnd = current.length;
  let nextEnd = contents.length;
  while (
    currentEnd > start &&
    nextEnd > start &&
    current.charCodeAt(currentEnd - 1) === contents.charCodeAt(nextEnd - 1)
  ) {
    currentEnd -= 1;
    nextEnd -= 1;
  }
  view.dispatch({
    changes: { from: start, to: currentEnd, insert: contents.slice(start, nextEnd) },
    // Undoing a reload would write the older text back over the file on disk.
    annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)],
  });
}

export function cursorInfo(state: EditorState): IdeCursorInfo {
  const range = state.selection.main;
  const line = state.doc.lineAt(range.head);
  return {
    line: line.number,
    column: range.head - line.from + 1,
    selectedCharacters: state.selection.ranges.reduce(
      (sum, selected) => sum + (selected.to - selected.from),
      0,
    ),
  };
}
