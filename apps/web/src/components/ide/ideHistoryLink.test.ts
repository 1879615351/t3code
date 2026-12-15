import { Text } from "@codemirror/state";
import { CheckpointRef, CheckpointScopeId, RunId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { replyCodeExcerpt, resolveCitationLine } from "./ideCitation";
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

describe("assistant source line citations", () => {
  const link = "[file.cpp:1](/workspace/file.cpp#L1)";
  const quote = ['first.kind == "input" &&', 'nodes[i].kind == "output"'];
  const block = ["```cpp", ...quote, "```"].join("\r\n");
  const padding = Array<string>(10).fill("/* other code */");

  it("associates a short explanation with the next code block, not another citation or section", () => {
    const excerpt = (between: string) =>
      replyCodeExcerpt(link + between + "\r\n" + block, link.length);
    expect(excerpt("。\r\n\r\n检查类型。")).toEqual(quote);
    expect(excerpt("\n\n## Another example")).toBeUndefined();
    expect(excerpt(" and [other](/src/other.ts:5)")).toBeUndefined();
    expect(excerpt("\n\n```diff\n+new\n```")).toBeUndefined();
    expect(replyCodeExcerpt(link + "\n```cpp\nreturn 1;\n```", link.length)).toBeUndefined();
  });

  it("only relocates a unique matching sequence and preserves a nearby scope's start", () => {
    const source = ['    first.kind == "input" &&', '    graph.nodes[i].kind == "output" &&'];
    const doc = Text.of([...padding, ...source]);
    expect(resolveCitationLine(doc, 1, quote)).toBe(11);
    expect(resolveCitationLine(doc, 9, quote)).toBe(9);
    expect(resolveCitationLine(doc, 11, quote)).toBe(11);
    expect(resolveCitationLine(Text.of([...padding, ...source, ...source]), 1, quote)).toBe(1);
    expect(resolveCitationLine(Text.of([...padding, source[0]!, "something else"]), 1, quote)).toBe(
      1,
    );
  });
});
