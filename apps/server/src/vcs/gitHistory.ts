import type { ReviewBlameCommit, ReviewBlameRange, ReviewHistoryCommit } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/** One commit per `\x1e` record, fields split by `\x1f`; `-z --name-only` appends `\0\n<path>\0`. */
export const GIT_HISTORY_FORMAT = "%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%D%x1f%s";
export const GIT_HISTORY_BODY_FORMAT = `${GIT_HISTORY_FORMAT}%x1f%b`;

const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HISTORY_BODY_LIMIT = 4_096;
const ZERO_SHA = /^0+$/;

function capBody(body: string): string {
  const trimmed = body.replace(/\s+$/, "");
  return trimmed.length > HISTORY_BODY_LIMIT ? trimmed.slice(0, HISTORY_BODY_LIMIT) : trimmed;
}

/**
 * Parses `git log -z` output written with {@link GIT_HISTORY_FORMAT}. A truncated read drops its
 * last record, which may be cut mid-field.
 */
export function parseGitHistoryLog(
  stdout: string,
  options: { readonly includeBody: boolean; readonly truncated: boolean },
): ReviewHistoryCommit[] {
  const records = stdout.split("\x1e").slice(1);
  if (options.truncated) records.pop();
  const commits: ReviewHistoryCommit[] = [];
  for (const record of records) {
    const headerEnd = record.indexOf("\0");
    const header = headerEnd < 0 ? record : record.slice(0, headerEnd);
    const fields = header.split("\x1f");
    const [sha, parents, authorName, authorEmail, authoredAt, decorations, subject] = fields;
    if (
      sha === undefined ||
      !COMMIT_SHA.test(sha) ||
      authorName === undefined ||
      authorEmail === undefined ||
      authoredAt === undefined ||
      subject === undefined
    ) {
      continue;
    }
    const path =
      headerEnd < 0
        ? undefined
        : record
            .slice(headerEnd + 1)
            .split("\0")
            .map((entry) => entry.replace(/^\n/, ""))
            .find((entry) => entry.length > 0);
    commits.push({
      sha,
      parents: (parents ?? "").split(" ").filter((parent) => COMMIT_SHA.test(parent)),
      subject,
      ...(options.includeBody ? { body: capBody(fields.slice(7).join("\x1f")) } : {}),
      authorName,
      authorEmail,
      authoredAt,
      refs: parseGitDecorations(decorations ?? ""),
      ...(path === undefined ? {} : { path }),
    });
  }
  return commits;
}

/** `%D` names: `HEAD -> main, tag: v1, origin/main` lists `main`, `tag: v1`, `origin/main`. */
export function parseGitDecorations(decorations: string): string[] {
  return decorations
    .split(", ")
    .map((entry) => entry.trim())
    .flatMap((entry) => {
      if (entry.length === 0 || entry === "HEAD") return [];
      return entry.startsWith("HEAD -> ") ? [entry.slice("HEAD -> ".length)] : [entry];
    });
}

interface BlameCommitDraft {
  authorName: string;
  authorEmail: string;
  authorTime: number | null;
  subject: string;
  previousSha?: string;
  previousPath?: string;
}

/**
 * Parses `git blame --incremental`: a `<sha> <orig> <final> <count>` line opens each range,
 * the commit's headers follow only its first range, and `filename` closes every range.
 */
export function parseGitBlameIncremental(stdout: string): {
  readonly commits: ReviewBlameCommit[];
  readonly ranges: ReviewBlameRange[];
} {
  const drafts = new Map<string, BlameCommitDraft>();
  const order: string[] = [];
  const ranges: Array<{ sha: string; startLine: number; lineCount: number }> = [];
  let current: { sha: string; draft: BlameCommitDraft } | null = null;
  for (const line of stdout.split("\n")) {
    if (line.length === 0) continue;
    const range = /^([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+) (\d+)$/.exec(line);
    if (range) {
      const [, sha, finalLine, lineCount] = range;
      let draft = drafts.get(sha!);
      if (draft === undefined) {
        draft = { authorName: "", authorEmail: "", authorTime: null, subject: "" };
        drafts.set(sha!, draft);
        order.push(sha!);
      }
      current = { sha: sha!, draft };
      ranges.push({ sha: sha!, startLine: Number(finalLine), lineCount: Number(lineCount) });
      continue;
    }
    if (current === null) continue;
    const space = line.indexOf(" ");
    const key = space < 0 ? line : line.slice(0, space);
    const value = space < 0 ? "" : line.slice(space + 1);
    switch (key) {
      case "author":
        current.draft.authorName = value;
        break;
      case "author-mail":
        current.draft.authorEmail = value.replace(/^<|>$/g, "");
        break;
      case "author-time": {
        const seconds = Number(value);
        current.draft.authorTime = Number.isFinite(seconds) ? seconds : null;
        break;
      }
      case "summary":
        current.draft.subject = value;
        break;
      case "previous": {
        const separator = value.indexOf(" ");
        if (separator > 0) {
          current.draft.previousSha = value.slice(0, separator);
          current.draft.previousPath = value.slice(separator + 1);
        }
        break;
      }
      case "filename":
        current = null;
        break;
    }
  }
  const indexBySha = new Map(order.map((sha, index) => [sha, index]));
  const commits = order.map((sha): ReviewBlameCommit => {
    const draft = drafts.get(sha)!;
    return {
      sha,
      authorName: draft.authorName,
      authorEmail: draft.authorEmail,
      authoredAt:
        draft.authorTime === null || ZERO_SHA.test(sha)
          ? ""
          : DateTime.formatIso(DateTime.makeUnsafe(draft.authorTime * 1000)),
      subject: draft.subject,
      ...(draft.previousSha === undefined ? {} : { previousSha: draft.previousSha }),
      ...(draft.previousPath === undefined ? {} : { previousPath: draft.previousPath }),
    };
  });
  return {
    commits,
    ranges: ranges
      .map((range) => ({
        startLine: range.startLine,
        lineCount: range.lineCount,
        commit: indexBySha.get(range.sha)!,
      }))
      .sort((left, right) => left.startLine - right.startLine),
  };
}

/** A cwd-relative path git may read: no absolute paths and nothing climbing out of the cwd. */
export function isContainedRelativePath(relativePath: string): boolean {
  if (relativePath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(relativePath)) return false;
  return !relativePath.split(/[\\/]/).some((segment) => segment === "..");
}
