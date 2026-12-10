import { type EditorState, Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";

export interface IdeEditorSelection {
  readonly text: string;
  readonly startLine: number;
  readonly endLine: number;
}

export interface IdeSelectionActionsConfig {
  readonly labels: () => {
    readonly ask: string;
    readonly edit: string;
    readonly addToChat: string;
    readonly editPlaceholder: string;
    readonly askShortcut: string;
    readonly editShortcut: string;
  };
  /** Null hides the action, such as Ask when the thread cannot start a side chat. */
  readonly onAsk: ((selection: IdeEditorSelection) => void) | null;
  readonly onEdit: (selection: IdeEditorSelection, instruction: string) => void;
  readonly onAddToChat: (selection: IdeEditorSelection) => void;
}

export function readIdeEditorSelection(state: EditorState): IdeEditorSelection | null {
  const range = state.selection.main;
  if (range.empty) return null;
  const startLine = state.doc.lineAt(range.from).number;
  // A selection ending at a line start does not include that line.
  const endLine = state.doc.lineAt(range.to === range.from ? range.to : range.to - 1).number;
  return { text: state.sliceDoc(range.from, range.to), startLine, endLine };
}

const setEditing = StateEffect.define<boolean>();

const editingField = StateField.define<boolean>({
  create: () => false,
  update(editing, transaction) {
    for (const effect of transaction.effects) if (effect.is(setEditing)) return effect.value;
    return transaction.selection ? false : editing;
  },
});

function button(label: string, shortcut: string | null, run: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.className =
    "flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs text-popover-foreground hover:bg-accent";
  element.append(label);
  if (shortcut) {
    const hint = document.createElement("kbd");
    hint.className = "font-sans text-[10px] text-muted-foreground";
    hint.textContent = shortcut;
    element.append(hint);
  }
  // Keep the editor focused, so the selection the action reads stays put.
  element.addEventListener("mousedown", (event) => event.preventDefault());
  element.addEventListener("click", run);
  return element;
}

function actionBar(view: EditorView, config: IdeSelectionActionsConfig): HTMLElement {
  const labels = config.labels();
  const dom = document.createElement("div");
  dom.className =
    "flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 font-sans shadow-md";
  const selection = () => readIdeEditorSelection(view.state);
  if (view.state.field(editingField)) {
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = labels.editPlaceholder;
    input.className =
      "h-6 w-72 rounded-md bg-transparent px-2 text-xs text-popover-foreground outline-none placeholder:text-muted-foreground";
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        view.dispatch({ effects: setEditing.of(false) });
        view.focus();
      } else if (event.key === "Enter") {
        event.preventDefault();
        const current = selection();
        const instruction = input.value.trim();
        if (current && instruction) {
          view.dispatch({ effects: setEditing.of(false) });
          config.onEdit(current, instruction);
        }
      }
    });
    dom.append(input);
    queueMicrotask(() => input.focus());
    return dom;
  }
  const { onAsk } = config;
  if (onAsk) {
    dom.append(
      button(labels.ask, labels.askShortcut, () => {
        const current = selection();
        if (current) onAsk(current);
      }),
    );
  }
  dom.append(
    button(labels.edit, labels.editShortcut, () => view.dispatch({ effects: setEditing.of(true) })),
    button(labels.addToChat, null, () => {
      const current = selection();
      if (current) config.onAddToChat(current);
    }),
  );
  return dom;
}

/** A bar above a selection that sends it to a side chat or the composer. */
export function ideSelectionActions(config: IdeSelectionActionsConfig): Extension {
  type Shown = { readonly tooltip: Tooltip; readonly editing: boolean };
  const shownFor = (state: EditorState, previous: Shown | null): Shown | null => {
    const range = state.selection.main;
    if (range.empty) return null;
    const editing = state.field(editingField);
    // Reuse the bar while only the selection's far end moves, so dragging does not rebuild it.
    if (previous?.tooltip.pos === range.from && previous.editing === editing) return previous;
    return {
      editing,
      tooltip: {
        pos: range.from,
        above: true,
        arrow: false,
        create: (view) => ({ dom: actionBar(view, config), offset: { x: 0, y: 4 } }),
      },
    };
  };
  const shownField = StateField.define<Shown | null>({
    create: (state) => shownFor(state, null),
    update: (shown, transaction) =>
      transaction.docChanged ||
      transaction.selection ||
      transaction.effects.some((effect) => effect.is(setEditing))
        ? shownFor(transaction.state, shown)
        : shown,
    provide: (field) =>
      showTooltip.compute([field], (state) => state.field(field)?.tooltip ?? null),
  });
  const run = (action: (selection: IdeEditorSelection) => void) => (view: EditorView) => {
    const selection = readIdeEditorSelection(view.state);
    if (!selection) return false;
    action(selection);
    return true;
  };
  const { onAsk } = config;
  return [
    editingField,
    shownField,
    Prec.high(
      keymap.of([
        ...(onAsk ? [{ key: "Mod-l", run: run(onAsk) }] : []),
        {
          key: "Mod-i",
          run: (view) => {
            if (view.state.selection.main.empty) return false;
            view.dispatch({ effects: setEditing.of(true) });
            return true;
          },
        },
      ]),
    ),
  ];
}
