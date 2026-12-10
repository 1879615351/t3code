import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

// The chrome follows the app's tokens, so imported themes recolor it too.
const chrome = {
  "&": {
    height: "100%",
    color: "var(--foreground)",
    backgroundColor: "var(--background)",
    fontSize: "12.5px",
  },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "1.6",
  },
  ".cm-content": { caretColor: "var(--foreground)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "color-mix(in srgb, var(--primary) 24%, transparent)" },
  ".cm-gutters": {
    backgroundColor: "var(--background)",
    color: "color-mix(in srgb, var(--muted-foreground) 70%, transparent)",
    border: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 12px 0 16px" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--foreground) 4%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--muted)",
    border: "1px solid var(--border)",
    color: "var(--muted-foreground)",
  },
  ".cm-panels": { backgroundColor: "var(--popover)", color: "var(--popover-foreground)" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--border)" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--border)" },
  ".cm-panel input, .cm-panel button": { fontSize: "12px" },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, var(--warning) 28%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--warning) 60%, transparent)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, var(--warning) 50%, transparent)",
  },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--primary) 12%, transparent)" },
  "&.cm-focused .cm-matchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--primary) 18%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--primary) 45%, transparent)",
  },
  ".cm-tooltip": {
    border: "1px solid var(--border)",
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    borderRadius: "6px",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--accent)",
    color: "var(--accent-foreground)",
  },
  // Merge views: inserted and deleted text on either side.
  "&.cm-merge-a .cm-changedLine, .cm-deletedChunk": {
    backgroundColor: "color-mix(in srgb, var(--destructive) 10%, transparent)",
  },
  "&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine": {
    backgroundColor: "color-mix(in srgb, var(--success) 12%, transparent)",
  },
  "&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText": {
    background: "color-mix(in srgb, var(--destructive) 28%, transparent)",
  },
  "&.cm-merge-b .cm-changedText": {
    background: "color-mix(in srgb, var(--success) 30%, transparent)",
  },
  ".cm-insertedLine .cm-changedText, .cm-changedLine .cm-changedText": {
    textDecoration: "none",
  },
  ".cm-collapsedLines": {
    color: "var(--muted-foreground)",
    background: "var(--muted)",
    borderTop: "1px solid var(--border)",
    borderBottom: "1px solid var(--border)",
    fontFamily: "var(--font-sans, inherit)",
    fontSize: "11px",
  },
} as const;

const lightHighlight = HighlightStyle.define(
  [
    { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], color: "#cf222e" },
    { tag: [t.string, t.special(t.string), t.character], color: "#0a3069" },
    { tag: [t.regexp, t.escape], color: "#116329" },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "#6e7781" },
    { tag: [t.number, t.bool, t.null, t.atom], color: "#0550ae" },
    {
      tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
      color: "#8250df",
    },
    { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: "#953800" },
    { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: "#24292f" },
    { tag: [t.propertyName, t.attributeName], color: "#0550ae" },
    { tag: [t.meta, t.processingInstruction, t.annotation], color: "#cf222e" },
    { tag: [t.tagName, t.angleBracket], color: "#116329" },
    { tag: t.heading, color: "#0550ae", fontWeight: "600" },
    { tag: t.strong, fontWeight: "600" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.link, color: "#0a3069", textDecoration: "underline" },
    { tag: t.inserted, color: "#116329" },
    { tag: t.deleted, color: "#82071e" },
    { tag: t.invalid, color: "#82071e" },
  ],
  { themeType: "light" },
);

const darkHighlight = HighlightStyle.define(
  [
    { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], color: "#ff7b72" },
    { tag: [t.string, t.special(t.string), t.character], color: "#a5d6ff" },
    { tag: [t.regexp, t.escape], color: "#7ee787" },
    { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "#8b949e" },
    { tag: [t.number, t.bool, t.null, t.atom], color: "#79c0ff" },
    {
      tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
      color: "#d2a8ff",
    },
    { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)], color: "#ffa657" },
    { tag: [t.definition(t.variableName), t.definition(t.propertyName)], color: "#e6edf3" },
    { tag: [t.propertyName, t.attributeName], color: "#79c0ff" },
    { tag: [t.meta, t.processingInstruction, t.annotation], color: "#ff7b72" },
    { tag: [t.tagName, t.angleBracket], color: "#7ee787" },
    { tag: t.heading, color: "#79c0ff", fontWeight: "600" },
    { tag: t.strong, fontWeight: "600" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.link, color: "#a5d6ff", textDecoration: "underline" },
    { tag: t.inserted, color: "#7ee787" },
    { tag: t.deleted, color: "#ffa198" },
    { tag: t.invalid, color: "#ffa198" },
  ],
  { themeType: "dark" },
);

// Both styles stay installed; `themeType` lets the one matching `dark` apply.
const highlighting: Extension = [
  syntaxHighlighting(lightHighlight),
  syntaxHighlighting(darkHighlight),
];
const lightChrome = EditorView.theme(chrome, { dark: false });
const darkChrome = EditorView.theme(chrome, { dark: true });

export function ideEditorTheme(dark: boolean): Extension {
  return [dark ? darkChrome : lightChrome, highlighting];
}
