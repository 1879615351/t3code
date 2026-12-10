import * as Schema from "effect/Schema";

import { NonBlankString, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const RemoteWorkspaceRegisterTargetInput = Schema.Struct({
  targetId: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  httpBaseUrl: TrimmedNonEmptyString,
  bearerToken: TrimmedNonEmptyString,
  cwd: NonBlankString,
});
export type RemoteWorkspaceRegisterTargetInput = typeof RemoteWorkspaceRegisterTargetInput.Type;

export const RemoteWorkspaceRegisterTargetResult = Schema.Struct({
  targetId: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  cwd: NonBlankString,
});
export type RemoteWorkspaceRegisterTargetResult = typeof RemoteWorkspaceRegisterTargetResult.Type;

export const RemoteWorkspaceExecResult = Schema.Struct({
  exitCode: Schema.Int,
  stdout: Schema.String,
  stderr: Schema.String,
  truncated: Schema.Boolean,
});
export type RemoteWorkspaceExecResult = typeof RemoteWorkspaceExecResult.Type;

export const RemoteWorkspaceReadFileResult = Schema.Struct({
  path: Schema.String,
  contents: Schema.String,
  totalLines: NonNegativeInt,
  truncated: Schema.Boolean,
});
export type RemoteWorkspaceReadFileResult = typeof RemoteWorkspaceReadFileResult.Type;

export const RemoteWorkspaceWriteFileResult = Schema.Struct({
  path: Schema.String,
  bytesWritten: NonNegativeInt,
});
export type RemoteWorkspaceWriteFileResult = typeof RemoteWorkspaceWriteFileResult.Type;

export const RemoteWorkspaceEditFileResult = Schema.Struct({
  path: Schema.String,
  replacements: NonNegativeInt,
  bytesWritten: NonNegativeInt,
});
export type RemoteWorkspaceEditFileResult = typeof RemoteWorkspaceEditFileResult.Type;

export const RemoteWorkspaceSearchCodeResult = Schema.Struct({
  matches: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      line: NonNegativeInt,
      column: NonNegativeInt,
      preview: Schema.String,
    }),
  ),
  truncated: Schema.Boolean,
});
export type RemoteWorkspaceSearchCodeResult = typeof RemoteWorkspaceSearchCodeResult.Type;

export const RemoteWorkspaceListFilesResult = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      kind: Schema.Literals(["file", "directory"]),
    }),
  ),
  truncated: Schema.Boolean,
});
export type RemoteWorkspaceListFilesResult = typeof RemoteWorkspaceListFilesResult.Type;

export const RemoteWorkspaceCodeIntelResult = Schema.Struct({
  summary: Schema.String,
  data: Schema.Unknown,
});
export type RemoteWorkspaceCodeIntelResult = typeof RemoteWorkspaceCodeIntelResult.Type;

export class RemoteWorkspaceError extends Schema.TaggedError<RemoteWorkspaceError>()(
  "RemoteWorkspaceError",
  {
    operation: TrimmedNonEmptyString,
    reason: TrimmedNonEmptyString,
  },
) {
  override get message(): string {
    return `${this.operation}: ${this.reason}`;
  }
}
