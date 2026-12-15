import type { Text } from "@codemirror/state";

export type IdeLineTarget = number | { readonly line: number; readonly excerpt: readonly string[] };

/** Read only the first adjacent code fence, on click. Do not attach a later
 * example from another section or a different file link to this citation. */
export function replyCodeExcerpt(text: string, end: number): readonly string[] | undefined {
  const lines = text.slice(end, end + 2048).split(/\r?\n/);
  let prefixLength = 0;
  for (let i = 0; i < Math.min(lines.length, 7); i++) {
    const line = lines[i]!.trim();
    const fence = /^(```|~~~)([\w.+#-]*)$/.exec(line);
    if (fence) {
      if (/^(?:diff|patch|text|plaintext|console|output|log)$/i.test(fence[2]!)) return;
      const excerpt: string[] = [];
      for (const source of lines.slice(i + 1, -1)) {
        const part = source.trim();
        if (!part || part.startsWith(fence[1]!) || part === "..." || part.length > 256) break;
        excerpt.push(part);
        if (excerpt.length === 4) break;
      }
      if (excerpt.length < 2 || excerpt[0]!.length < 12 || excerpt[1]!.length < 8) return;
      return excerpt;
    }
    prefixLength += line.length;
    if (prefixLength > 320 || /^(?:#|>|\||[-*+]\s)|\]\(|```|~~~/.test(line)) return;
  }
  return undefined;
}

function matchesContinuation(line: string, quoted: string) {
  if (line === quoted) return true;
  // Explanations often omit a receiver or the last boolean connector.
  const source = line.replace(/\s*(?:&&|\|\|)$/, "");
  return source === quoted || source.endsWith(`.${quoted}`) || line.endsWith(`.${quoted}`);
}

/** The first line must match verbatim apart from indentation. Check the rest
 * in order and keep the supplied position if the snippet isn't unique. */
export function resolveCitationLine(
  doc: Text,
  requested: number,
  excerpt: readonly string[],
): number {
  const first = excerpt[0];
  if (!first || excerpt.length < 2) return requested;
  let match: number | undefined;
  let line = 0;
  for (const source of doc.iterLines()) {
    line++;
    if (source.trim() !== first || line + excerpt.length - 1 > doc.lines) continue;
    if (line >= requested - excerpt.length + 1 && line <= requested + 3) return requested;
    if (
      !excerpt.every(
        (part, index) =>
          index === 0 || matchesContinuation(doc.line(line + index).text.trim(), part),
      )
    )
      continue;
    if (match !== undefined) return requested;
    match = line;
  }
  return match ?? requested;
}
