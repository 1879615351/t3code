import * as Schema from "effect/Schema";
import { GitRefName, NonBlankString, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { GitCommandError } from "./git.ts";
import { VcsError } from "./vcs.ts";

// An object id or HEAD, never an option-looking ref, since it is passed to git as a revision.
const ReviewMergeBase = Schema.String.check(
  Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64}|HEAD)$/),
);

export const ReviewDiffChangeType = Schema.Literals([
  "change",
  "rename-pure",
  "rename-changed",
  "new",
  "deleted",
]);
export type ReviewDiffChangeType = typeof ReviewDiffChangeType.Type;

export const ReviewDiffPreviewInput = Schema.Struct({
  cwd: NonBlankString,
  baseRef: Schema.optional(GitRefName),
  // A branch-range file read reuses its preview's merge base instead of resolving it again.
  mergeBase: Schema.optionalKey(ReviewMergeBase),
  commitSha: Schema.optional(TrimmedNonEmptyString),
  ignoreWhitespace: Schema.optionalKey(Schema.Boolean),
  sourceKind: Schema.optionalKey(Schema.Literals(["working-tree", "branch-range"])),
  trackedOnly: Schema.optionalKey(Schema.Boolean),
  /** From a trackedOnly result, so the complete read adds only the untracked files. */
  completionToken: Schema.optionalKey(Schema.String),
  /** Opt into delta completion responses instead of resending tracked files. */
  completionDelta: Schema.optionalKey(Schema.Boolean),
  /** Attach per-file content fingerprints so patch caches survive unchanged refreshes. */
  includeFileFingerprints: Schema.optionalKey(Schema.Boolean),
  metadataOnly: Schema.optionalKey(Schema.Boolean),
  file: Schema.optionalKey(
    Schema.Struct({
      path: Schema.NonEmptyString,
      previousPath: Schema.NullOr(Schema.NonEmptyString),
      sourceKind: Schema.Literals(["working-tree", "branch-range", "commit"]),
      // The preview's change type; the server still confirms a tracked path before relying on it.
      changeType: Schema.optionalKey(ReviewDiffChangeType),
    }),
  ),
});
export type ReviewDiffPreviewInput = typeof ReviewDiffPreviewInput.Type;

export const ReviewBranchCommitsInput = Schema.Struct({
  cwd: NonBlankString,
  baseRef: Schema.optional(GitRefName),
});
export type ReviewBranchCommitsInput = typeof ReviewBranchCommitsInput.Type;

export const ReviewBranchCommitsResult = Schema.Struct({
  commits: Schema.Array(
    Schema.Struct({
      sha: Schema.String,
      subject: Schema.String,
      committedAt: Schema.String,
    }),
  ),
  truncated: Schema.Boolean,
});
export type ReviewBranchCommitsResult = typeof ReviewBranchCommitsResult.Type;

export const ReviewDiffPreviewSourceKind = Schema.Literals([
  "working-tree",
  "branch-range",
  "commit",
]);
export type ReviewDiffPreviewSourceKind = typeof ReviewDiffPreviewSourceKind.Type;

export const ReviewDiffFileStat = Schema.Struct({
  path: Schema.String,
  previousPath: Schema.NullOr(Schema.String),
  // Older servers omit it.
  changeType: Schema.optionalKey(ReviewDiffChangeType),
  additions: Schema.Number,
  deletions: Schema.Number,
  // Content identity for patch cache invalidation; present only when requested.
  fingerprint: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ReviewDiffFileStat = typeof ReviewDiffFileStat.Type;

export const ReviewDiffPreviewSource = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: ReviewDiffPreviewSourceKind,
  title: TrimmedNonEmptyString,
  commitSubject: Schema.optionalKey(TrimmedNonEmptyString),
  baseRef: Schema.NullOr(GitRefName),
  headRef: Schema.NullOr(GitRefName),
  // Branch-range only; older servers omit it.
  mergeBase: Schema.optionalKey(ReviewMergeBase),
  diff: Schema.String,
  diffHash: TrimmedNonEmptyString,
  truncated: Schema.Boolean,
  patchesDeferred: Schema.optionalKey(Schema.Boolean),
  files: Schema.optionalKey(Schema.Array(ReviewDiffFileStat)),
});
export type ReviewDiffPreviewSource = typeof ReviewDiffPreviewSource.Type;

export const ReviewDiffFileContentsInput = Schema.Struct({
  cwd: NonBlankString,
  sourceKind: ReviewDiffPreviewSourceKind,
  changeType: ReviewDiffChangeType,
  baseRef: Schema.NullOr(GitRefName),
  headRef: Schema.NullOr(GitRefName),
  oldPath: Schema.NonEmptyString,
  newPath: Schema.NonEmptyString,
});
export type ReviewDiffFileContentsInput = typeof ReviewDiffFileContentsInput.Type;

export const ReviewDiffFileContentsResult = Schema.Struct({
  oldContents: Schema.String,
  newContents: Schema.String,
});
export type ReviewDiffFileContentsResult = typeof ReviewDiffFileContentsResult.Type;

export const ReviewDiffPreviewResult = Schema.Struct({
  cwd: NonBlankString,
  generatedAt: Schema.DateTimeUtc,
  sources: Schema.Array(ReviewDiffPreviewSource),
  incomplete: Schema.optionalKey(Schema.Boolean),
  completionToken: Schema.optionalKey(Schema.String),
  completionMode: Schema.optionalKey(Schema.Literals(["unchanged", "append-files"])),
});
export type ReviewDiffPreviewResult = typeof ReviewDiffPreviewResult.Type;

export const ReviewDiffPreviewError = Schema.Union([VcsError, GitCommandError]);
export type ReviewDiffPreviewError = typeof ReviewDiffPreviewError.Type;

// Passed to git as one revision: never option-looking, never a range or a `rev:path` read.
export const ReviewRevision = TrimmedNonEmptyString.check(
  Schema.isMaxLength(256),
  Schema.isPattern(/^(?!-)(?!.*\.\.)[^\s:\\]+$/),
);
export type ReviewRevision = typeof ReviewRevision.Type;

const ReviewFilePath = Schema.NonEmptyString.check(Schema.isMaxLength(4096));

export const ReviewCommitHistoryInput = Schema.Struct({
  cwd: NonBlankString,
  /** Where history starts; HEAD when omitted. */
  ref: Schema.optionalKey(ReviewRevision),
  /** A workspace-relative file to follow through renames. */
  path: Schema.optionalKey(ReviewFilePath),
  /** Matches commit messages. */
  query: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  author: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  /** Commits to skip: a previous page's `nextCursor`. */
  cursor: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  /** Adds each commit's message body, capped per commit. */
  includeBody: Schema.optionalKey(Schema.Boolean),
});
export type ReviewCommitHistoryInput = typeof ReviewCommitHistoryInput.Type;

export const ReviewHistoryCommit = Schema.Struct({
  sha: Schema.String,
  parents: Schema.Array(Schema.String),
  subject: Schema.String,
  body: Schema.optionalKey(Schema.String),
  authorName: Schema.String,
  authorEmail: Schema.String,
  authoredAt: Schema.String,
  /** Branches and tags at the commit, as `git log --decorate` names them. */
  refs: Schema.Array(Schema.String),
  /** The followed file's path in this commit. */
  path: Schema.optionalKey(Schema.String),
});
export type ReviewHistoryCommit = typeof ReviewHistoryCommit.Type;

export const ReviewCommitHistoryResult = Schema.Struct({
  commits: Schema.Array(ReviewHistoryCommit),
  nextCursor: Schema.NullOr(Schema.Int),
});
export type ReviewCommitHistoryResult = typeof ReviewCommitHistoryResult.Type;

export const ReviewFileAtRefInput = Schema.Struct({
  cwd: NonBlankString,
  relativePath: ReviewFilePath,
  ref: ReviewRevision,
  /** Resolve an abbreviated chat link only when the revision contains one matching path. */
  matchPathSuffix: Schema.optionalKey(Schema.Boolean),
});
export type ReviewFileAtRefInput = typeof ReviewFileAtRefInput.Type;

export const ReviewFileAtRefResult = Schema.Struct({
  relativePath: Schema.String,
  ref: Schema.String,
  contents: Schema.String,
  exists: Schema.Boolean,
  binary: Schema.Boolean,
  truncated: Schema.Boolean,
});
export type ReviewFileAtRefResult = typeof ReviewFileAtRefResult.Type;

export const ReviewFileBlameInput = Schema.Struct({
  cwd: NonBlankString,
  relativePath: ReviewFilePath,
  /** Blames this revision; the working tree when omitted. */
  ref: Schema.optionalKey(ReviewRevision),
});
export type ReviewFileBlameInput = typeof ReviewFileBlameInput.Type;

export const ReviewBlameCommit = Schema.Struct({
  /** All zeros for lines not committed yet. */
  sha: Schema.String,
  authorName: Schema.String,
  authorEmail: Schema.String,
  authoredAt: Schema.String,
  subject: Schema.String,
  /** The commit and path this one changed, for blaming further back. */
  previousSha: Schema.optionalKey(Schema.String),
  previousPath: Schema.optionalKey(Schema.String),
});
export type ReviewBlameCommit = typeof ReviewBlameCommit.Type;

export const ReviewBlameRange = Schema.Struct({
  startLine: Schema.Int,
  lineCount: Schema.Int,
  /** Index into `commits`. */
  commit: Schema.Int,
});
export type ReviewBlameRange = typeof ReviewBlameRange.Type;

export const ReviewFileBlameResult = Schema.Struct({
  relativePath: Schema.String,
  commits: Schema.Array(ReviewBlameCommit),
  ranges: Schema.Array(ReviewBlameRange),
  /** The file is over the blame limit; ranges is empty. */
  tooLarge: Schema.Boolean,
});
export type ReviewFileBlameResult = typeof ReviewFileBlameResult.Type;
