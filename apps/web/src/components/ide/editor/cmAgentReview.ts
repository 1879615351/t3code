import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { ReviewBlock } from "../agentReview";

export interface InlineReview {
  blocks: readonly ReviewBlock[];
  selected: number;
  label: string;
  onSelect: (index: number) => void;
}
class RemovedLines extends WidgetType {
  constructor(
    readonly review: InlineReview,
    readonly index: number,
  ) {
    super();
  }
  override eq(other: RemovedLines) {
    return (
      this.review.blocks[this.index] === other.review.blocks[other.index] &&
      this.index === other.index &&
      this.review.selected === other.review.selected &&
      this.review.label === other.review.label &&
      this.review.onSelect === other.review.onSelect
    );
  }
  override toDOM(view: EditorView) {
    const root = view.dom.ownerDocument.createElement("div");
    root.className = "cm-t3-review";
    const button = root.appendChild(root.ownerDocument.createElement("button"));
    button.type = "button";
    button.textContent = `${this.review.label} · ${this.index + 1}/${this.review.blocks.length}`;
    button.setAttribute("aria-pressed", String(this.index === this.review.selected));
    button.onclick = () => this.review.onSelect(this.index);
    const removed = this.review.blocks[this.index]?.removed;
    if (removed) {
      const row = root.appendChild(root.ownerDocument.createElement("div"));
      row.className = "cm-t3-removed";
      row.textContent = removed.replace(/\r?\n$/, "");
    }
    return root;
  }
}

export const showReview = StateEffect.define<InlineReview | null>();
const field = StateField.define({
  create: () => Decoration.none,
  update(previous, transaction) {
    for (const effect of transaction.effects) {
      if (!effect.is(showReview)) continue;
      const review = effect.value;
      if (!review) return Decoration.none;
      const doc = transaction.newDoc;
      const decorations: Range<Decoration>[] = [];
      review.blocks.forEach((block, index) => {
        const line = doc.line(Math.min(block.line, doc.lines));
        decorations.push(
          Decoration.widget({
            block: true,
            side: -1,
            widget: new RemovedLines(review, index),
          }).range(line.from),
        );
        const count = block.added ? block.added.replace(/\n$/, "").split("\n").length : 0;
        for (let n = block.line; n < block.line + count && n <= doc.lines; n++) {
          decorations.push(Decoration.line({ class: "cm-t3-added" }).range(doc.line(n).from));
        }
      });
      return Decoration.set(decorations, true);
    }
    return transaction.docChanged ? Decoration.none : previous;
  },
  provide: (f) => EditorView.decorations.from(f),
});
export const agentReviewExtension = [
  field,
  EditorView.baseTheme({
    ".cm-t3-added": { backgroundColor: "rgba(40,175,107,.14)", boxShadow: "inset 2px 0 #27aa69" },
    ".cm-t3-removed": {
      backgroundColor: "rgba(218,74,81,.13)",
      boxShadow: "inset 2px 0 #d65861",
      whiteSpace: "pre-wrap",
      overflowWrap: "anywhere",
      paddingLeft: "4px",
      maxHeight: "14em",
      overflow: "auto",
    },
    ".cm-t3-review button": {
      color: "var(--muted-foreground)",
      fontSize: "11px",
      padding: "2px 6px",
      borderRadius: "4px",
      cursor: "pointer",
    },
    ".cm-t3-review button[aria-pressed=true]": {
      color: "var(--foreground)",
      backgroundColor: "var(--accent)",
    },
  }),
];
