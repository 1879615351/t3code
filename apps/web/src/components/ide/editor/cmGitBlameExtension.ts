import { type Extension, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type { ReviewFileBlameResult } from "@t3tools/contracts";

export interface IdeGitBlameLine {
  readonly line: number;
  readonly commitSha: string;
  readonly author: string;
  readonly authoredAt: string;
  readonly summary: string;
}

const setGitBlameStateEffect = StateEffect.define<{
  readonly enabled: boolean;
  readonly blame: ReviewFileBlameResult | null;
}>();

function resolveBlameForLine(
  blame: ReviewFileBlameResult | null,
  lineNumber: number,
): IdeGitBlameLine | null {
  if (!blame || blame.tooLarge || blame.ranges.length === 0) return null;
  for (const range of blame.ranges) {
    if (lineNumber >= range.startLine && lineNumber < range.startLine + range.lineCount) {
      const commit = blame.commits[range.commit];
      if (!commit) return null;
      return {
        line: lineNumber,
        commitSha: commit.sha,
        author: commit.authorName,
        authoredAt: commit.authoredAt,
        summary: commit.subject,
      };
    }
  }
  return null;
}

function formatRelativeDate(iso: string): string {
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMon = Math.floor(diffDay / 30);
  if (diffMon < 12) return `${diffMon}mo ago`;
  return `${Math.floor(diffMon / 12)}y ago`;
}

class InlineBlameWidget extends WidgetType {
  readonly blame: IdeGitBlameLine;
  readonly onClick: (blame: IdeGitBlameLine) => void;

  constructor(blame: IdeGitBlameLine, onClick: (blame: IdeGitBlameLine) => void) {
    super();
    this.blame = blame;
    this.onClick = onClick;
  }

  override eq(other: InlineBlameWidget) {
    return (
      other.blame.commitSha === this.blame.commitSha &&
      other.blame.line === this.blame.line &&
      other.blame.summary === this.blame.summary
    );
  }

  override toDOM() {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-ide-inline-blame";
    const isUncommitted = /^0+$/u.test(this.blame.commitSha);
    if (isUncommitted) {
      btn.textContent = "Not committed yet";
    } else {
      const when = formatRelativeDate(this.blame.authoredAt);
      const summary =
        this.blame.summary.length > 52 ? `${this.blame.summary.slice(0, 51)}…` : this.blame.summary;
      btn.textContent = `${this.blame.author}${when ? `, ${when}` : ""} · ${summary} (${this.blame.commitSha.slice(0, 7)})`;
    }
    btn.title = isUncommitted
      ? "Uncommitted change"
      : `${this.blame.commitSha.slice(0, 7)}: ${this.blame.summary}\nClick to inspect commit`;
    btn.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!isUncommitted) {
        this.onClick(this.blame);
      }
    });
    return btn;
  }

  override ignoreEvent() {
    return true;
  }
}

interface GitBlameFieldState {
  readonly enabled: boolean;
  readonly blame: ReviewFileBlameResult | null;
  readonly decorations: DecorationSet;
}

function buildBlameDecorations(
  enabled: boolean,
  blameResult: ReviewFileBlameResult | null,
  doc: EditorView["state"]["doc"],
  selectionHead: number,
  onClick: (blame: IdeGitBlameLine) => void,
): DecorationSet {
  if (!enabled || !blameResult) return Decoration.none;
  const line = doc.lineAt(Math.max(0, Math.min(selectionHead, doc.length)));
  const blame = resolveBlameForLine(blameResult, line.number);
  if (!blame) return Decoration.none;
  return Decoration.set([
    Decoration.widget({
      widget: new InlineBlameWidget(blame, onClick),
      side: 1,
    }).range(line.to),
  ]);
}

const gitBlameTheme = EditorView.baseTheme({
  ".cm-ide-inline-blame": {
    marginLeft: "2.25rem",
    fontSize: "11px",
    fontFamily: "var(--font-sans, system-ui, sans-serif)",
    color: "var(--muted-foreground)",
    opacity: "0.62",
    background: "transparent",
    border: "none",
    padding: "0 4px",
    borderRadius: "3px",
    cursor: "pointer",
    userSelect: "none",
    verticalAlign: "baseline",
  },
  ".cm-ide-inline-blame:hover": {
    opacity: "1",
    backgroundColor: "var(--accent)",
    color: "var(--foreground)",
  },
});

export function updateGitBlameState(
  view: EditorView,
  enabled: boolean,
  blame: ReviewFileBlameResult | null,
): void {
  view.dispatch({ effects: setGitBlameStateEffect.of({ enabled, blame }) });
}

export function ideGitBlameExtension(onBlameClick: (blame: IdeGitBlameLine) => void): Extension {
  const field = StateField.define<GitBlameFieldState>({
    create() {
      return { enabled: true, blame: null, decorations: Decoration.none };
    },
    update(value, tr) {
      let enabled = value.enabled;
      let blame = value.blame;
      let stateChanged = false;
      for (const effect of tr.effects) {
        if (effect.is(setGitBlameStateEffect)) {
          enabled = effect.value.enabled;
          blame = effect.value.blame;
          stateChanged = true;
        }
      }
      if (!stateChanged && !tr.docChanged && !tr.selection) return value;
      return {
        enabled,
        blame,
        decorations: buildBlameDecorations(
          enabled,
          blame,
          tr.state.doc,
          tr.state.selection.main.head,
          onBlameClick,
        ),
      };
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.decorations),
  });

  return [field, gitBlameTheme];
}
