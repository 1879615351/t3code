import { useAtomValue } from "@effect/atom-react";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  AuthFilesystemWriteScope,
  type EnvironmentId,
  ProjectReadFileError,
  type ProjectReadFileResult,
  type ReviewFileAtRefResult,
} from "@t3tools/contracts";
import { isHostPath } from "@t3tools/shared/path";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react";

import {
  getProjectFileQueryAtom,
  optimisticFileAtom,
  getUnsavedProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { reviewEnvironment } from "~/state/review";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { useEnvironmentScope } from "~/state/session";

export interface IdeFileState {
  readonly diskRevision: string | null;
  /** Do not consume a citation's line number against the previous checkout's text. */
  readonly refreshing: boolean;
  /** Null while loading, and for a file that is missing or binary. */
  readonly contents: string | null;
  readonly missing: boolean;
  readonly binary: boolean;
  readonly truncated: boolean;
  /** Edits save back to the file. */
  readonly writable: boolean;
  readonly error: string | null;
  readonly isPending: boolean;
}

const NO_FILE = Atom.make(AsyncResult.initial<ProjectReadFileResult, never>(false));
const NO_REVISION = Atom.make(AsyncResult.initial<ReviewFileAtRefResult, never>(false));
const NO_OPTIMISTIC_PATH = "";
const isReadFileError = Schema.is(ProjectReadFileError);

export function refreshIdeFile(environmentId: EnvironmentId, cwd: string, relativePath: string) {
  if (getUnsavedProjectFileQueryData(environmentId, cwd, relativePath)) return;
  appAtomRegistry.refresh(getProjectFileQueryAtom(environmentId, cwd, relativePath));
}

function failureOf(result: AsyncResult.AsyncResult<unknown, unknown>): unknown {
  return result._tag === "Failure" ? Cause.squash(result.cause) : null;
}

/**
 * A workspace or host file as an editor tab shows it. Unsaved edits win over the disk, and a new
 * workspace revision (an agent's turn) re-reads it.
 */
export function useIdeFile(
  environmentId: EnvironmentId,
  cwd: string,
  path: string | null,
  workspaceRevision: string | null,
): IdeFileState {
  const resolve = useMessages();
  const access = useFilesystemReadAccess(environmentId, resolve);
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const query =
    path !== null && access.canReadFiles
      ? getProjectFileQueryAtom(environmentId, cwd, path)
      : NO_FILE;
  const result = useAtomValue(
    revisionedQuery(query, path === null ? undefined : workspaceRevision),
  );
  const optimistic = useAtomValue(
    optimisticFileAtom(environmentId, cwd, path ?? NO_OPTIMISTIC_PATH),
  );
  const read = AsyncResult.getOrElse(result, () => null);
  const failure = failureOf(result);
  const readError = isReadFileError(failure) ? failure : null;
  const binary = readError?.failure === "binary_file";
  const data = path === null ? null : (optimistic?.data ?? read);
  const missing = data?.exists === false;
  return {
    refreshing: !optimistic && result.waiting,
    diskRevision: !optimistic && !result.waiting && !failure ? (read?.revision ?? null) : null,
    contents: data === null || missing || binary ? null : data.contents,
    missing,
    binary,
    truncated: data?.truncated === true,
    writable:
      path !== null &&
      !isHostPath(path) &&
      canWrite &&
      data !== null &&
      !missing &&
      data.truncated !== true &&
      data.readOnly !== true,
    error: !access.canReadFiles
      ? access.isPending
        ? null
        : access.error
      : failure === null || binary
        ? null
        : (thrownErrorMessage(failure, resolve) ?? String(failure)),
    isPending: path !== null && (access.isPending || (data === null && result.waiting)),
  };
}

export interface IdeRevisionState {
  readonly relativePath: string | null;
  readonly ref: string | null;
  readonly refreshing: boolean;
  readonly contents: string | null;
  readonly missing: boolean;
  readonly binary: boolean;
  readonly truncated: boolean;
  readonly error: string | null;
  readonly isPending: boolean;
}

/** A file's text at a commit. A HEAD read follows the workspace revision, since commits move it. */
export function useIdeFileAtRef(
  environmentId: EnvironmentId,
  cwd: string,
  path: string | null,
  ref: string | null,
  workspaceRevision: string | null,
  matchPathSuffix = false,
): IdeRevisionState {
  const resolve = useMessages();
  const query =
    path !== null && ref !== null
      ? reviewEnvironment.fileAtRef({
          environmentId,
          input: { cwd, relativePath: path, ref, ...(matchPathSuffix ? { matchPathSuffix } : {}) },
        })
      : null;
  const result = useAtomValue(
    query === null
      ? NO_REVISION
      : revisionedQuery(query, ref === "HEAD" ? workspaceRevision : undefined),
  );
  const data = AsyncResult.getOrElse(result, () => null);
  const failure = failureOf(result);
  return {
    relativePath: data?.relativePath ?? null,
    ref: data?.ref ?? null,
    refreshing: result.waiting,
    contents: data !== null && data.exists && !data.binary ? data.contents : null,
    missing: data !== null && !data.exists,
    binary: data?.binary === true,
    truncated: data?.truncated === true,
    error: failure === null ? null : (thrownErrorMessage(failure, resolve) ?? String(failure)),
    isPending: query !== null && data === null && result.waiting,
  };
}
