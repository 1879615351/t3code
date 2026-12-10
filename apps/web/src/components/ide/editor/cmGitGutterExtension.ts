import { Chunk } from "@codemirror/merge";
import {
  type Extension,
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Text,
} from "@codemirror/state";
import { EditorView, gutter, GutterMarker } from "@codemirror/view";

type GitGutterKind = "added" | "modified" | "deleted";

class GitGutterBarMarker extends GutterMarker {
  readonly kind: GitGutterKind;

  constructor(kind: GitGutterKind) {
    super();
    this.kind = kind;
  }

  override toDOM() {
    const el = document.createElement("div");
    el.className = `cm-ide-git-gutter-bar cm-ide-git-gutter-${this.kind}`;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}

const ADDED_MARKER = new GitGutterBarMarker("added");
const MODIFIED_MARKER = new GitGutterBarMarker("modified");
const DELETED_MARKER = new GitGutterBarMarker("deleted");

const setGitGutterHeadEffect = StateEffect.define<string | null>();

interface GitGutterState {
  readonly headText: string | null;
  readonly markers: RangeSet<GutterMarker>;
}

function buildMarkers(headText: string | null, doc: Text): RangeSet<GutterMarker> {
  if (headText === null) return RangeSet.empty;
  const headDoc = Text.of(headText.split("\n"));
  const chunks = Chunk.build(headDoc, doc);
  if (chunks.length === 0) return RangeSet.empty;

  const lineKinds = new Map<number, GitGutterKind>();
  for (const chunk of chunks) {
    const hasA = chunk.toA > chunk.fromA;
    const hasB = chunk.toB > chunk.fromB;
    if (!hasB) {
      // Deletion only: mark the line at chunk.fromB.
      const lineNum = doc.lineAt(Math.min(chunk.fromB, doc.length)).number;
      if (!lineKinds.has(lineNum)) lineKinds.set(lineNum, "deleted");
      continue;
    }
    const startLine = doc.lineAt(Math.min(chunk.fromB, doc.length)).number;
    const endPos = Math.max(chunk.fromB, Math.min(chunk.toB - 1, doc.length));
    const endLine = doc.lineAt(endPos).number;
    const kind: GitGutterKind = hasA ? "modified" : "added";
    for (let lineNum = startLine; lineNum <= endLine; lineNum++) {
      lineKinds.set(lineNum, kind);
    }
  }

  const builder = new RangeSetBuilder<GutterMarker>();
  const sortedLines = Array.from(lineKinds.keys()).sort((a, b) => a - b);
  for (const lineNum of sortedLines) {
    const line = doc.line(lineNum);
    const kind = lineKinds.get(lineNum)!;
    builder.add(
      line.from,
      line.from,
      kind === "added" ? ADDED_MARKER : kind === "modified" ? MODIFIED_MARKER : DELETED_MARKER,
    );
  }
  return builder.finish();
}

const gitGutterField = StateField.define<GitGutterState>({
  create() {
    return { headText: null, markers: RangeSet.empty };
  },
  update(value, tr) {
    let headText = value.headText;
    let headChanged = false;
    for (const effect of tr.effects) {
      if (effect.is(setGitGutterHeadEffect)) {
        if (effect.value !== headText) {
          headText = effect.value;
          headChanged = true;
        }
      }
    }
    if (!headChanged && !tr.docChanged) return value;
    return {
      headText,
      markers: buildMarkers(headText, tr.state.doc),
    };
  },
});

const gitGutterTheme = EditorView.baseTheme({
  ".cm-ide-git-gutter": {
    width: "5px",
    minWidth: "5px",
    padding: "0",
  },
  ".cm-ide-git-gutter .cm-gutterElement": {
    padding: "0",
    display: "flex",
    alignItems: "stretch",
    justifyContent: "center",
  },
  ".cm-ide-git-gutter-bar": {
    width: "3px",
    height: "100%",
    borderRadius: "1px",
    cursor: "pointer",
  },
  ".cm-ide-git-gutter-added": {
    backgroundColor: "rgb(34 197 94 / 0.8)",
  },
  ".cm-ide-git-gutter-modified": {
    backgroundColor: "rgb(245 158 11 / 0.85)",
  },
  ".cm-ide-git-gutter-deleted": {
    height: "4px",
    marginTop: "auto",
    backgroundColor: "rgb(244 63 94 / 0.85)",
  },
});

export function updateGitGutterHead(view: EditorView, headText: string | null): void {
  view.dispatch({ effects: setGitGutterHeadEffect.of(headText) });
}

export function ideGitGutterExtension(onHunkClick?: (lineNumber: number) => void): Extension {
  return [
    gitGutterField,
    gutter({
      class: "cm-ide-git-gutter",
      markers: (view) => view.state.field(gitGutterField).markers,
      ...(onHunkClick
        ? {
            domEventHandlers: {
              mousedown(view, line) {
                const markers = view.state.field(gitGutterField).markers;
                let hasMarker = false;
                markers.between(line.from, line.from, () => {
                  hasMarker = true;
                });
                if (!hasMarker) return false;
                const lineNum = view.state.doc.lineAt(line.from).number;
                onHunkClick(lineNum);
                return true;
              },
            },
          }
        : {}),
    }),
    gitGutterTheme,
  ];
}
