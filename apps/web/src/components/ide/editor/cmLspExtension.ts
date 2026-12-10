import { autocompletion, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { type Diagnostic, lintGutter, setDiagnostics } from "@codemirror/lint";
import { type Extension, StateEffect, StateField, type Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  hoverTooltip,
  keymap,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import type {
  LspCompletionResult,
  LspDiagnostic,
  LspHoverResult,
  LspInlayHint,
  LspPosition,
  LspRange,
  LspSignatureHelpResult,
  LspTextEdit,
} from "@t3tools/contracts";

export function lspPositionAt(doc: Text, offset: number): LspPosition {
  const clamped = Math.max(0, Math.min(offset, doc.length));
  const line = doc.lineAt(clamped);
  return {
    line: line.number - 1,
    character: clamped - line.from,
  };
}

export function lspRangeToOffsets(
  doc: Text,
  range: LspRange,
): { readonly from: number; readonly to: number } {
  const startLineNum = Math.max(1, Math.min(range.start.line + 1, doc.lines));
  const endLineNum = Math.max(startLineNum, Math.min(range.end.line + 1, doc.lines));
  const startLine = doc.line(startLineNum);
  const endLine = doc.line(endLineNum);
  const from = Math.min(startLine.to, startLine.from + Math.max(0, range.start.character));
  const rawTo = Math.min(endLine.to, endLine.from + Math.max(0, range.end.character));
  const to = Math.max(from, rawTo);
  return { from, to };
}

function mapSeverity(severity: LspDiagnostic["severity"]): Diagnostic["severity"] {
  switch (severity) {
    case "error":
      return "error";
    case "warning":
      return "warning";
    case "info":
      return "info";
    case "hint":
      return "hint";
  }
}

class InlayHintWidget extends WidgetType {
  constructor(
    private readonly label: string,
    private readonly kind: "type" | "parameter" | undefined,
  ) {
    super();
  }

  override eq(other: InlayHintWidget): boolean {
    return this.label === other.label && this.kind === other.kind;
  }

  override toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className =
      "pointer-events-none mx-0.5 select-none rounded bg-muted/60 px-1 py-0 font-mono text-3xs text-muted-foreground/80";
    span.textContent = this.label;
    return span;
  }
}

const setInlayHintsEffect = StateEffect.define<ReadonlyArray<LspInlayHint>>();

const inlayHintsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = tr.docChanged ? value.map(tr.changes) : value;
    for (const effect of tr.effects) {
      if (effect.is(setInlayHintsEffect)) {
        const doc = tr.state.doc;
        const widgets = effect.value
          .map((hint) => {
            const lineNum = Math.max(1, Math.min(hint.position.line + 1, doc.lines));
            const line = doc.line(lineNum);
            const pos = Math.min(line.to, line.from + Math.max(0, hint.position.character));
            return Decoration.widget({
              widget: new InlayHintWidget(hint.label, hint.kind),
              side: hint.kind === "parameter" ? -1 : 1,
            }).range(pos);
          })
          .toSorted((a, b) => a.from - b.from);
        next = Decoration.set(widgets, true);
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function updateLspInlayHints(view: EditorView, hints: ReadonlyArray<LspInlayHint>): void {
  view.dispatch({ effects: setInlayHintsEffect.of(hints) });
}

export function applyLspDiagnostics(
  view: EditorView,
  diagnostics: ReadonlyArray<LspDiagnostic>,
): void {
  const doc = view.state.doc;
  const mapped: Diagnostic[] = diagnostics.map((diag) => {
    const { from, to } = lspRangeToOffsets(doc, diag.range);
    const source = [diag.source, diag.code].filter(Boolean).join(" ");
    return {
      from,
      to: to > from ? to : Math.min(doc.length, from + 1),
      severity: mapSeverity(diag.severity),
      ...(source ? { source } : {}),
      message: diag.message,
    };
  });
  view.dispatch(setDiagnostics(view.state, mapped));
}

export function applyLspTextEdits(view: EditorView, edits: ReadonlyArray<LspTextEdit>): boolean {
  if (edits.length === 0) return false;
  const doc = view.state.doc;
  const changes = edits
    .map((edit) => {
      const { from, to } = lspRangeToOffsets(doc, edit.range);
      return { from, to, insert: edit.newText };
    })
    .toSorted((a, b) => b.from - a.from || b.to - a.to);
  view.dispatch({ changes });
  return true;
}

export function applyLspTextEditsToString(
  source: string,
  edits: ReadonlyArray<LspTextEdit>,
): string {
  if (edits.length === 0) return source;
  const lineStarts: number[] = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  const offsetFor = (pos: LspPosition): number => {
    const lineIdx = Math.max(0, Math.min(pos.line, lineStarts.length - 1));
    const lineStart = lineStarts[lineIdx] ?? 0;
    const nextStart =
      lineIdx + 1 < lineStarts.length
        ? (lineStarts[lineIdx + 1] ?? source.length) - 1
        : source.length;
    return Math.min(nextStart, lineStart + Math.max(0, pos.character));
  };
  const sorted = edits
    .map((edit) => {
      const from = offsetFor(edit.range.start);
      const to = Math.max(from, offsetFor(edit.range.end));
      return { from, to, insert: edit.newText };
    })
    .toSorted((a, b) => b.from - a.from || b.to - a.to);
  let out = source;
  for (const edit of sorted) {
    out = out.slice(0, edit.from) + edit.insert + out.slice(edit.to);
  }
  return out;
}

export interface IdeLspExtensionOptions {
  readonly enabled: () => boolean;
  readonly onSyncDocument: (
    action: "open" | "change" | "close",
    version: number,
    text?: string,
  ) => void;
  readonly onHover: (position: LspPosition) => Promise<LspHoverResult | null>;
  readonly onDefinition: (position: LspPosition) => Promise<void>;
  readonly onReferences: (position: LspPosition) => Promise<void>;
  readonly onCompletion?: (position: LspPosition) => Promise<LspCompletionResult | null>;
  readonly onSignatureHelp?: (position: LspPosition) => Promise<LspSignatureHelpResult | null>;
  readonly onFormatDocument?: (view: EditorView) => Promise<void>;
  readonly onCodeActions?: (view: EditorView, range: LspRange) => Promise<void>;
  readonly onRename?: (view: EditorView, position: LspPosition) => void;
  readonly onContextMenu?: (
    view: EditorView,
    position: LspPosition,
    clientX: number,
    clientY: number,
  ) => void;
}

const CHANGE_DEBOUNCE_MS = 150;

export function ideLspExtension(options: IdeLspExtensionOptions): Extension {
  const syncPlugin = ViewPlugin.fromClass(
    class {
      private version = 1;
      private opened = false;
      private timer: ReturnType<typeof setTimeout> | null = null;

      constructor(view: EditorView) {
        if (options.enabled()) {
          this.opened = true;
          options.onSyncDocument("open", this.version, view.state.doc.toString());
        }
      }

      update(update: ViewUpdate) {
        if (!options.enabled()) return;
        if (!this.opened) {
          this.opened = true;
          options.onSyncDocument("open", this.version, update.state.doc.toString());
          return;
        }
        if (!update.docChanged) return;
        if (this.timer !== null) clearTimeout(this.timer);
        const docText = update.state.doc.toString();
        this.version += 1;
        const version = this.version;
        this.timer = setTimeout(() => {
          this.timer = null;
          options.onSyncDocument("change", version, docText);
        }, CHANGE_DEBOUNCE_MS);
      }

      destroy() {
        if (this.timer !== null) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        if (this.opened) {
          this.opened = false;
          options.onSyncDocument("close", this.version);
        }
      }
    },
  );

  function renderHoverMarkdown(container: HTMLElement, markdown: string): void {
    const fenceRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/gu;
    let lastIndex = 0;

    const appendProse = (text: string) => {
      for (const block of text.split(/\n{2,}/u)) {
        const trimmed = block.trim();
        if (!trimmed) continue;
        if (/^-{3,}$/u.test(trimmed)) {
          const hr = document.createElement("hr");
          hr.className = "my-1.5 border-border/60";
          container.appendChild(hr);
          continue;
        }
        const p = document.createElement("p");
        p.className = "my-1 whitespace-pre-wrap break-words text-xs leading-relaxed";
        const parts = trimmed.split(/(`[^`]+`)/gu);
        for (const part of parts) {
          if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
            const code = document.createElement("code");
            code.className = "rounded bg-muted px-1 py-0.5 font-mono text-3xs";
            code.textContent = part.slice(1, -1);
            p.appendChild(code);
          } else {
            p.appendChild(document.createTextNode(part));
          }
        }
        container.appendChild(p);
      }
    };

    let match: RegExpExecArray | null = fenceRegex.exec(markdown);
    while (match !== null) {
      if (match.index > lastIndex) {
        appendProse(markdown.slice(lastIndex, match.index));
      }
      const pre = document.createElement("pre");
      pre.className =
        "my-1 overflow-x-auto rounded bg-muted/70 px-2 py-1.5 font-mono text-3xs leading-relaxed text-foreground";
      pre.textContent = (match[2] ?? "").replace(/\n$/u, "");
      container.appendChild(pre);
      lastIndex = match.index + match[0].length;
      match = fenceRegex.exec(markdown);
    }
    if (lastIndex < markdown.length) {
      appendProse(markdown.slice(lastIndex));
    }
  }

  const hover = hoverTooltip(
    async (view, pos) => {
      if (!options.enabled()) return null;
      const position = lspPositionAt(view.state.doc, pos);
      const result = await options.onHover(position);
      const contents = result?.contents?.trim();
      if (!contents) return null;
      const range = result?.range
        ? lspRangeToOffsets(view.state.doc, result.range)
        : { from: pos, to: pos };
      return {
        pos: range.from,
        end: range.to,
        above: true,
        create() {
          const dom = document.createElement("div");
          dom.className =
            "max-w-xl max-h-64 overflow-auto rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md";
          renderHoverMarkdown(dom, contents);
          return { dom };
        },
      };
    },
    { hoverTime: 300 },
  );

  const setSignatureTooltip = StateEffect.define<Tooltip | null>();
  const signatureTooltipField = StateField.define<Tooltip | null>({
    create: () => null,
    update(value, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setSignatureTooltip)) return effect.value;
      }
      if (tr.docChanged || tr.selection) {
        if (!value) return null;
        return { ...value, pos: tr.state.selection.main.head };
      }
      return value;
    },
    provide: (field) => showTooltip.from(field),
  });

  const triggerSignatureHelp = (view: EditorView) => {
    if (!options.enabled() || !options.onSignatureHelp) return;
    const head = view.state.selection.main.head;
    const pos = lspPositionAt(view.state.doc, head);
    void options.onSignatureHelp(pos).then((result) => {
      if (!result?.label) {
        view.dispatch({ effects: setSignatureTooltip.of(null) });
        return;
      }
      const sigLabel = result.label;
      const activeParam =
        result.activeParameter !== undefined
          ? result.parameters[result.activeParameter]
          : undefined;
      const tooltip: Tooltip = {
        pos: view.state.selection.main.head,
        above: true,
        create() {
          const dom = document.createElement("div");
          dom.className =
            "max-w-xl rounded-md border border-border bg-popover px-2.5 py-1 font-mono text-3xs text-popover-foreground shadow-md";
          if (activeParam?.label) {
            const idx = sigLabel.indexOf(activeParam.label);
            if (idx >= 0) {
              dom.appendChild(document.createTextNode(sigLabel.slice(0, idx)));
              const strong = document.createElement("span");
              strong.className = "font-semibold text-primary underline";
              strong.textContent = activeParam.label;
              dom.appendChild(strong);
              dom.appendChild(
                document.createTextNode(sigLabel.slice(idx + activeParam.label.length)),
              );
              return { dom };
            }
          }
          dom.textContent = sigLabel;
          return { dom };
        },
      };
      view.dispatch({ effects: setSignatureTooltip.of(tooltip) });
    });
  };

  const signatureTriggerPlugin = options.onSignatureHelp
    ? EditorView.updateListener.of((update) => {
        if (!update.docChanged) return;
        let inserted = "";
        update.changes.iterChanges((_fromA, _toA, _fromB, _toB, text) => {
          inserted += text.toString();
        });
        if (inserted === "(" || inserted === ",") {
          triggerSignatureHelp(update.view);
        } else if (inserted === ")" || inserted.includes("\n")) {
          update.view.dispatch({ effects: setSignatureTooltip.of(null) });
        }
      })
    : [];

  const keys = keymap.of([
    {
      key: "F12",
      preventDefault: true,
      run: (view) => {
        if (!options.enabled()) return false;
        const pos = lspPositionAt(view.state.doc, view.state.selection.main.head);
        void options.onDefinition(pos);
        return true;
      },
    },
    {
      key: "Shift-F12",
      preventDefault: true,
      run: (view) => {
        if (!options.enabled()) return false;
        const pos = lspPositionAt(view.state.doc, view.state.selection.main.head);
        void options.onReferences(pos);
        return true;
      },
    },
    {
      key: "F2",
      preventDefault: true,
      run: (view) => {
        if (!options.enabled() || !options.onRename) return false;
        const pos = lspPositionAt(view.state.doc, view.state.selection.main.head);
        options.onRename(view, pos);
        return true;
      },
    },
    {
      key: "Shift-Alt-f",
      preventDefault: true,
      run: (view) => {
        if (!options.enabled() || !options.onFormatDocument) return false;
        void options.onFormatDocument(view);
        return true;
      },
    },
    {
      key: "Mod-.",
      preventDefault: true,
      run: (view) => {
        if (!options.enabled() || !options.onCodeActions) return false;
        const sel = view.state.selection.main;
        const range: LspRange = {
          start: lspPositionAt(view.state.doc, sel.from),
          end: lspPositionAt(view.state.doc, sel.to),
        };
        void options.onCodeActions(view, range);
        return true;
      },
    },
    {
      key: "Shift-Mod-Space",
      preventDefault: true,
      run: (view) => {
        if (!options.enabled() || !options.onSignatureHelp) return false;
        triggerSignatureHelp(view);
        return true;
      },
    },
    {
      key: "Escape",
      run: (view) => {
        if (!view.state.field(signatureTooltipField, false)) return false;
        view.dispatch({ effects: setSignatureTooltip.of(null) });
        return true;
      },
    },
  ]);

  const clickNav = EditorView.domEventHandlers({
    mousedown(event, view) {
      if (!options.enabled()) return false;
      if (!(event.metaKey || event.ctrlKey) || event.button !== 0) return false;
      const offset = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (offset === null) return false;
      event.preventDefault();
      const pos = lspPositionAt(view.state.doc, offset);
      void options.onDefinition(pos);
      return true;
    },
    contextmenu(event, view) {
      if (!options.onContextMenu) return false;
      const offset = view.posAtCoords({ x: event.clientX, y: event.clientY });
      const head = offset ?? view.state.selection.main.head;
      const pos = lspPositionAt(view.state.doc, head);
      event.preventDefault();
      options.onContextMenu(view, pos, event.clientX, event.clientY);
      return true;
    },
  });

  const completionExt = options.onCompletion
    ? autocompletion({
        override: [
          async (context: CompletionContext) => {
            if (!options.enabled()) return null;
            const word = context.matchBefore(/[\w$]+/u);
            if (!word && !context.explicit) return null;
            const position = lspPositionAt(context.state.doc, context.pos);
            const result = await options.onCompletion?.(position);
            if (!result || result.items.length === 0) return null;
            const mapped: Completion[] = result.items.map((item) => ({
              label: item.label,
              ...(item.kind ? { type: item.kind } : {}),
              ...(item.detail ? { detail: item.detail } : {}),
              ...(item.documentation ? { info: item.documentation } : {}),
              ...(item.insertText ? { apply: item.insertText } : {}),
            }));
            return {
              from: word ? word.from : context.pos,
              options: mapped,
              validFor: /^[\w$]*$/u,
            };
          },
        ],
      })
    : [];

  return [
    lintGutter(),
    inlayHintsField,
    syncPlugin,
    hover,
    signatureTooltipField,
    signatureTriggerPlugin,
    keys,
    clickNav,
    completionExt,
  ];
}
