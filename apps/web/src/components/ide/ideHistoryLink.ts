import type {
  OrchestrationV2Checkpoint,
  OrchestrationV2CheckpointScope,
  OrchestrationV2Run,
  RunId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { workspaceRelativeFilePath } from "@t3tools/shared/path";

export interface IdeHistoryLink {
  readonly cwd: string;
  readonly path: string;
  readonly ref: string;
  readonly turn?: number;
  readonly lookup: boolean;
}

interface HistoryProjection {
  readonly checkpointScopes: readonly Pick<
    OrchestrationV2CheckpointScope,
    "id" | "kind" | "cwd" | "repositoryPath"
  >[];
  readonly checkpoints: readonly Pick<
    OrchestrationV2Checkpoint,
    "scopeId" | "runId" | "ref" | "status" | "conversationOnly"
  >[];
  readonly runs: readonly Pick<OrchestrationV2Run, "id" | "ordinal" | "completedAt">[];
  readonly thread: { readonly branch: string | null };
}

/** A turn's file tree includes unchanged files. Its diff summaries do not. Select the
 * owning repository before checking readiness: a parent cannot supply a child's file. */
export function resolveIdeHistoryLink(input: {
  readonly projection: HistoryProjection;
  readonly runId: RunId;
  readonly absolutePath: string;
  readonly lookup: boolean;
  readonly cwd: string | undefined;
  readonly rootIsRepository: boolean;
  readonly trackedFolders: readonly {
    readonly path: string;
    readonly discovered?: boolean | undefined;
  }[];
}): IdeHistoryLink | null {
  const { projection, runId, absolutePath, lookup } = input;
  const run = projection.runs.find((entry) => entry.id === runId);
  const owners = [
    ...projection.checkpointScopes.flatMap((scope) =>
      scope.kind === "root_run" || scope.repositoryPath
        ? [{ cwd: scope.cwd, id: scope.id, nested: !!scope.repositoryPath }]
        : [],
    ),
    // A clean repository with no changes can have no persisted scope at all.
    ...input.trackedFolders.flatMap((folder) =>
      folder.discovered ? [{ cwd: folder.path, id: undefined, nested: true }] : [],
    ),
    ...(input.cwd ? [{ cwd: input.cwd, id: undefined, nested: false }] : []),
  ];
  const owner = owners
    .flatMap((entry) => {
      const path = workspaceRelativeFilePath(absolutePath, entry.cwd);
      return path && path !== "." ? [{ ...entry, path }] : [];
    })
    .sort((a, b) => a.path.length - b.path.length)[0];
  if (!owner) return null;
  const { cwd, path } = owner;
  const checkpoint = projection.checkpoints.findLast(
    (entry) => entry.scopeId === owner.id && entry.runId === runId,
  );
  if (checkpoint?.status === "ready" && !checkpoint.conversationOnly) {
    return { cwd, path, ref: checkpoint.ref, ...(run ? { turn: run.ordinal } : {}), lookup };
  }
  if (!run?.completedAt) return null;
  // The branch recorded on a thread never belongs to a tracked child repository.
  const branch = owner.nested ? null : projection.thread.branch;
  if (branch) {
    const ref = branch.startsWith("refs/") ? branch : `refs/heads/${branch}`;
    return { cwd, path, ref, lookup };
  }
  // Use this worktree's reflog rather than a different turn's baseline or the current branch.
  if (
    owner.nested ||
    input.rootIsRepository ||
    projection.checkpoints.some(
      (entry) => entry.scopeId === owner.id && entry.status === "ready" && !entry.conversationOnly,
    )
  ) {
    const seconds = Math.floor(DateTime.toEpochMillis(run.completedAt) / 1000);
    return { cwd, path, ref: `HEAD@{${seconds}}`, lookup };
  }
  return null;
}
