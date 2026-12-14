import {
  deriveLatestContextWindowSnapshot,
  keptProviderTurns,
  latestProviderTurnTokenUsage,
} from "@t3tools/client-runtime/state/context-window";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { isHostPath, workspaceRelativeFilePath } from "@t3tools/shared/path";
import * as DateTime from "effect/DateTime";

type Item = ThreadStructure["turnItems"][number];
export type AgentEdit = Extract<OrchestrationV2TurnItem, { type: "file_change" }>;
export type AgentCommand = Extract<OrchestrationV2TurnItem, { type: "command_execution" }>;
export type FollowMode = "off" | "edits" | "all";
export type ActivityTarget =
  | {
      readonly kind: "edit" | "read";
      readonly path: string;
      readonly line: number;
      readonly id: string;
    }
  | { readonly kind: "command"; readonly item: AgentCommand; readonly id: string };

export function agentPath(path: string, cwd: string) {
  if (!path || /[\0\r\n]/.test(path)) return null;
  const relative = isHostPath(path) ? workspaceRelativeFilePath(path, cwd) : path;
  if (!relative || /^(?:~|[a-z]+:|[\\/])/i.test(relative)) return null;
  const parts = relative.split(/[\\/]/);
  if (parts.includes("..") || parts.includes(".git")) return null;
  return parts.filter((p) => p && p !== ".").join("/") || null;
}

export function agentEditPaths(item: AgentEdit, cwd: string) {
  return (item.changes?.length ? item.changes.map((c) => c.path) : [item.fileName]).flatMap(
    (path) => agentPath(path, cwd) ?? [],
  );
}

function readTarget(item: Item, cwd: string): ActivityTarget | null {
  let file: unknown;
  let line: unknown;
  if (
    item.type === "dynamic_tool" &&
    /(?:^|[.:/])(?:read|read_?file|view_?file|open_?file|view)$/i.test(item.toolName ?? "")
  ) {
    if (!item.input || typeof item.input !== "object") return null;
    const input = item.input as Record<string, unknown>;
    file = input.file_path ?? input.path ?? input.filePath ?? input.filename ?? input.absolute_path;
    line = input.offset ?? input.startLine ?? input.start_line ?? input.line;
  } else if (item.type === "command_execution") {
    // Recognize only a single, literal read. Don't interpret shell substitutions or pipelines.
    const match =
      /^(?:cat|head|less|bat|sed\s+-n\s+['"]?(\d+)(?:,\d+)?p['"]?)\s+(?:--\s+)?(?:'([^']+)'|"([^"$`]+)"|([^\s;&|<>$`*?]+))$/.exec(
        item.input.trim(),
      );
    if (match) {
      file = match[2] ?? match[3] ?? match[4];
      line = Number(match[1]);
    }
  }
  const path = typeof file === "string" ? agentPath(file, cwd) : null;
  return path
    ? {
        kind: "read",
        path,
        line: typeof line === "number" && Number.isSafeInteger(line) && line > 0 ? line : 1,
        id: item.id,
      }
    : null;
}

export function followTarget(item: Item, cwd: string): ActivityTarget | null {
  if (
    item.status === "failed" ||
    item.status === "cancelled" ||
    item.status === "interrupted" ||
    item.status === "pending" ||
    item.status === "waiting"
  )
    return null;
  if (item.type === "file_change") {
    const change = item.changes?.find((c) => !["delete", "remove"].includes(c.operation));
    if (item.changes?.length && !change) return null;
    const path = agentPath(change?.path ?? item.fileName, cwd);
    if (!path) return null;
    const diff = item.diffStr?.split("\n");
    const header = diff?.findIndex((s) => s.startsWith("@@ ")) ?? -1;
    const start = Number(/\+(\d+)/.exec(diff?.[header] ?? "")?.[1] ?? 1);
    let offset = 0;
    if (diff && header >= 0) while (diff[header + offset + 1]?.startsWith(" ")) offset++;
    return { kind: "edit", path, line: Math.max(1, start + offset), id: item.id };
  }
  return (
    readTarget(item, cwd) ??
    (item.type === "command_execution" ? { kind: "command", item, id: item.id } : null)
  );
}

const time = (dt: DateTime.Utc) => DateTime.toEpochMillis(dt);
const elapsed = (start: DateTime.Utc | null, end: DateTime.Utc | null) =>
  start && end ? Math.max(0, time(end) - time(start)) : null;
function sum(values: readonly (number | undefined)[]) {
  const known = values.filter((v) => v !== undefined);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

export function agentRunActivity(projection: ThreadStructure | null, cwd: string) {
  const run = projection?.runs.findLast((r) => r.status !== "rolled_back" && r.status !== "queued");
  if (!projection || !run) return null;
  const items = projection.turnItems.filter((i) => i.runId === run.id);
  const active = ["preparing", "starting", "running", "waiting"].includes(run.status);
  const tools = items.filter(
    (i) =>
      i.type === "file_change" ||
      i.type === "command_execution" ||
      i.type === "dynamic_tool" ||
      i.type === "file_search" ||
      i.type === "web_search",
  );
  const commands = items.filter((i) => i.type === "command_execution");
  const checks = commands.filter((i) =>
    /(?:^|[\s/])(?:test|typecheck|check|lint|pytest|vitest|jest|eslint|tsc|ctest|mocha|go test|cargo test|mvn test|gradlew? test)(?:[\s:]|$)/i.test(
      i.input,
    ),
  );
  const files = new Map<string, AgentEdit[]>();
  let last: ActivityTarget | null = null;
  let edit: Extract<ActivityTarget, { kind: "edit" | "read" }> | null = null;
  for (const item of tools) {
    if (item.type === "file_change" && item.status === "completed") {
      for (const path of agentEditPaths(item, cwd)) {
        const existing = files.get(path);
        if (existing) existing.push(item);
        else files.set(path, [item]);
      }
    }
  }
  // Only the latest navigation targets matter. Older patches can each be hundreds of KB.
  for (let i = tools.length - 1; i >= 0 && (!edit || !last); i--) {
    const item = tools[i]!;
    if (last && item.type !== "file_change") continue;
    const target = followTarget(item, cwd);
    if (target && !last) last = target;
    if (target?.kind === "edit" && !edit) edit = target;
  }
  const provider = projection.providerThreads.find(
    (p) => p.id === projection.thread.activeProviderThreadId,
  );
  const turns = keptProviderTurns(projection);
  const attempts = new Set(projection.attempts.filter((a) => a.runId === run.id).map((a) => a.id));
  const runTurns = turns.filter((t) => t.runAttemptId && attempts.has(t.runAttemptId));
  const context = deriveLatestContextWindowSnapshot(
    projection.visibleTurnItems,
    latestProviderTurnTokenUsage(turns, projection, provider),
    provider,
  );
  const first = items.find((i) => i.type === "assistant_message" && i.startedAt);
  const taskList = items.findLast((i) => i.type === "todo_list");
  return {
    run,
    active,
    files,
    last,
    edit,
    checks,
    commands,
    context,
    incomplete: items.some((i) => i.deferredWork),
    failed: tools.filter(
      (i) =>
        i.status === "failed" ||
        (i.type === "command_execution" &&
          (i.outputIndicatesFailure || (i.exitCode != null && i.exitCode !== 0))),
    ),
    pending:
      taskList?.type === "todo_list"
        ? taskList.steps.filter((step) => step.status !== "completed")
        : [],
    compactions: projection.turnItems.filter(
      (i) => i.type === "compaction" && i.status === "completed",
    ).length,
    input: sum(runTurns.map((t) => t.turnTokenUsage?.inputTokens)),
    output: sum(runTurns.map((t) => t.turnTokenUsage?.outputTokens)),
    cached: sum(runTurns.map((t) => t.turnTokenUsage?.cachedInputTokens)),
    duration: elapsed(run.startedAt, run.completedAt),
    firstReply: elapsed(run.startedAt, first?.startedAt ?? null),
    toolTimes: tools
      .map((i) => ({
        id: i.id,
        name:
          i.type === "command_execution"
            ? i.input
            : i.type === "file_change"
              ? i.fileName
              : (i.title ?? (i.type === "dynamic_tool" ? i.toolName : null) ?? i.type),
        ms: elapsed(i.startedAt, i.completedAt),
      }))
      .sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0)),
  };
}
export type AgentActivity = ReturnType<typeof agentRunActivity>;
