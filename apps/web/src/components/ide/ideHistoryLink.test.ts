import { CheckpointRef, CheckpointScopeId, RunId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { resolveIdeHistoryLink } from "./ideHistoryLink";

const runId = RunId.make("first");
const root = { kind: "root_run", cwd: "/work", id: CheckpointScopeId.make("root") } as const;
const repo = {
  kind: "manual",
  cwd: "/work/lib",
  repositoryPath: "/work/lib",
  id: CheckpointScopeId.make("lib"),
} as const;
const ready = {
  scopeId: root.id,
  status: "ready",
  runId,
  ref: CheckpointRef.make("refs/t3/first"),
} as const;
const input = {
  runId,
  absolutePath: "/work/lib/src/index.ts",
  lookup: false,
  cwd: "/work",
  rootIsRepository: true,
  trackedFolders: [],
};
const projection = {
  thread: { branch: "release" },
  runs: [{ id: runId, ordinal: 1, completedAt: DateTime.makeUnsafe("2024-01-02T00:00:00Z") }],
  checkpointScopes: [root, repo],
  checkpoints: [ready],
};

describe("assistant file history", () => {
  it("uses the cited turn in the deepest repository even when the workspace has no snapshot", () => {
    const link = resolveIdeHistoryLink({
      ...input,
      projection: {
        ...projection,
        checkpoints: [
          { ...ready, status: "missing" },
          { ...ready, scopeId: repo.id, ref: CheckpointRef.make("refs/t3/lib") },
          { ...ready, scopeId: repo.id, runId: RunId.make("second") },
        ],
      },
    });
    expect(link).toMatchObject({
      cwd: repo.cwd,
      path: "src/index.ts",
      ref: "refs/t3/lib",
      turn: 1,
    });
  });

  it("does not borrow a parent's branch, snapshot or a later baseline for a skipped repository", () => {
    expect(
      resolveIdeHistoryLink({
        ...input,
        projection: {
          ...projection,
          checkpoints: [ready, { ...ready, scopeId: repo.id, runId: null }],
        },
      }),
    ).toMatchObject({ cwd: repo.cwd, ref: "HEAD@{1704153600}" });
    expect(
      resolveIdeHistoryLink({
        ...input,
        trackedFolders: [{ path: repo.cwd, discovered: true }],
        projection: { ...projection, checkpointScopes: [root] },
      }),
    ).toMatchObject({ cwd: repo.cwd, ref: "HEAD@{1704153600}" });
  });

  it("uses the recorded branch for legacy runs without snapshots and ignores unrelated host paths", () => {
    const legacy = { ...projection, checkpoints: [], checkpointScopes: [] };
    expect(resolveIdeHistoryLink({ ...input, projection: legacy })).toMatchObject({
      ref: "refs/heads/release",
    });
    expect(
      resolveIdeHistoryLink({ ...input, projection: legacy, absolutePath: "/work-other/index.ts" }),
    ).toBeNull();
    expect(
      resolveIdeHistoryLink({ ...input, projection: legacy, absolutePath: "/work/../outside.ts" }),
    ).toBeNull();
  });

  it("keeps live links for an active turn and non-repository projects", () => {
    expect(
      resolveIdeHistoryLink({
        ...input,
        projection: { ...projection, runs: [{ id: runId, ordinal: 1, completedAt: null }] },
      }),
    ).toBeNull();
    expect(
      resolveIdeHistoryLink({
        ...input,
        rootIsRepository: false,
        projection: {
          ...projection,
          checkpointScopes: [root],
          checkpoints: [],
          thread: { branch: null },
        },
      }),
    ).toBeNull();
  });
});
