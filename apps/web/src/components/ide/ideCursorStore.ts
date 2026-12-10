import { create } from "zustand";

import type { IdeCursorInfo } from "./editor/editorCore";

// Kept out of the workspace's React state, so a caret move re-renders only the status bar.
const useIdeCursorStore = create<{ readonly cursor: IdeCursorInfo | null }>()(() => ({
  cursor: null,
}));

export function setIdeCursor(cursor: IdeCursorInfo | null): void {
  useIdeCursorStore.setState({ cursor });
}

export function useIdeCursor(): IdeCursorInfo | null {
  return useIdeCursorStore((state) => state.cursor);
}
