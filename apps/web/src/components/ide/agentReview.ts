import { applyPatch, diffLines, parsePatch, reversePatch } from "diff";
import { toolCallDiff } from "~/lib/toolCallDiff";
import { agentPath, type AgentEdit } from "./agentActivity";

export interface ReviewBlock {
  readonly offset: number;
  readonly line: number;
  readonly added: string;
  readonly removed: string;
}

const MAX_REVIEW_SIZE = 650_000;

function patchName(name: string | undefined, cwd: string) {
  if (!name) return null;
  const raw = name.startsWith('"') ? JSON.parse(name) : name;
  return typeof raw === "string" ? agentPath(raw.replace(/^[ab]\//, ""), cwd) : null;
}

// Check both directions. A context-free deletion cannot identify where the deleted text
// belongs. Never use fuzzy patching, an inferred HEAD base or an unrelated worktree diff.
function undoPatch(text: string, patch: string, path: string, cwd: string) {
  if (patch.length > MAX_REVIEW_SIZE || patch.endsWith("\n\n[truncated]")) return null;
  try {
    const matches = parsePatch(patch).filter((p) => patchName(p.newFileName, cwd) === path);
    const entry = matches[0];
    if (
      matches.length !== 1 ||
      !entry?.hunks.length ||
      patchName(entry.oldFileName, cwd) !== path ||
      entry.hunks.length > 200
    )
      return null;
    const current = "\n" + text.replaceAll("\r\n", "\n").replace(/\n$/, "") + "\n";
    for (const hunk of entry.hunks) {
      const context = hunk.lines
        .filter((l) => l.startsWith("+") || l.startsWith(" "))
        .map((l) => l.slice(1).replace(/\r$/, ""));
      if (!context.length || context.length !== hunk.newLines) return null;
      const needle = "\n" + context.join("\n") + "\n";
      if (current.indexOf(needle) < 0 || current.indexOf(needle) !== current.lastIndexOf(needle))
        return null;
    }
    const before = applyPatch(text, reversePatch(entry), { fuzzFactor: 0 });
    if (before === false || applyPatch(before, entry, { fuzzFactor: 0 }) !== text) return null;
    return before;
  } catch {
    return null;
  }
}

export function undoRecordedEdits(
  text: string,
  edits: readonly AgentEdit[],
  path: string,
  cwd: string,
) {
  if (text.length > MAX_REVIEW_SIZE || !edits.length || edits.length > 80) return null;
  let before = text;
  for (const edit of edits.toReversed()) {
    if (edit.status !== "completed") return null;
    const change = edit.changes?.find((c) => agentPath(c.path, cwd) === path);
    if (
      change &&
      ((change.oldPath && agentPath(change.oldPath, cwd) !== path) ||
        /^(?:add|create|delete|rename|move|remove)$/i.test(change.operation))
    )
      return null;
    if (!change && (edit.changes?.length || agentPath(edit.fileName, cwd) !== path)) return null;
    const diff = toolCallDiff(edit, cwd);
    if (diff.truncated) return null;
    if (
      !edit.diffStr &&
      edit.oldStr !== undefined &&
      edit.newStr !== undefined &&
      (edit.changes?.length ?? 0) <= 1
    ) {
      const pos = before.indexOf(edit.newStr);
      if (!edit.newStr || pos < 0 || before.lastIndexOf(edit.newStr) !== pos) return null;
      before = before.slice(0, pos) + edit.oldStr + before.slice(pos + edit.newStr.length);
    } else {
      const result = diff.patch && undoPatch(before, diff.patch, path, cwd);
      if (result === undefined || result === null || !diff.patch) return null;
      before = result;
    }
    if (before.length > MAX_REVIEW_SIZE) return null;
  }
  return before;
}

export function reviewBlocks(before: string, after: string): ReviewBlock[] {
  if (before === after || Math.max(before.length, after.length) > MAX_REVIEW_SIZE) return [];
  const parts = diffLines(before, after, { maxEditLength: 2000, timeout: 100 });
  if (!parts) return [];
  const blocks: ReviewBlock[] = [];
  let offset = 0;
  let line = 1;
  let added = "",
    removed = "";
  const flush = () => {
    if (!added && !removed) return;
    blocks.push({ offset, line, added, removed });
    offset += added.length;
    line += added.split("\n").length - 1;
    added = "";
    removed = "";
  };
  for (const part of parts) {
    if (part.removed) removed += part.value;
    else if (part.added) added += part.value;
    else {
      flush();
      offset += part.value.length;
      line += part.value.split("\n").length - 1;
    }
  }
  flush();
  return blocks;
}

export function rejectBlocks(text: string, blocks: readonly ReviewBlock[]) {
  let end = text.length,
    next = "";
  for (const block of blocks.toReversed()) {
    if (
      block.offset < 0 ||
      block.offset + block.added.length > end ||
      !text.startsWith(block.added, block.offset)
    )
      return null;
    next = block.removed + text.slice(block.offset + block.added.length, end) + next;
    end = block.offset;
  }
  return text.slice(0, end) + next;
}

// Checkpoints can include changes made outside the agent. They are useful for inspection
// but never authorize a write. Retain the recorded line numbers for the read-only overlay.
export function checkpointBlocks(text: string, patch: string, path: string, cwd: string) {
  const before = undoPatch(text, patch, path, cwd);
  return before !== null ? reviewBlocks(before, text) : [];
}
