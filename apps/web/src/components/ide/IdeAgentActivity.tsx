import type { ScopedThreadRef } from "@t3tools/contracts";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import {
  ActivityIcon,
  ChevronRight,
  CrosshairIcon,
  PauseIcon,
  PlayIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Popover, PopoverTrigger, PopoverPopup } from "~/components/ui/popover";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useQuietThreadProjection, useThreadCheckpointSummaries } from "~/state/entities";
import { useTurnItemDetail } from "~/state/queries";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { cn } from "~/lib/utils";
import {
  agentRunActivity,
  type FollowMode,
  type AgentCommand,
  type ActivityTarget,
  agentPath,
} from "./agentActivity";

const FollowModes = Schema.Literals(["off", "edits", "all"]);
function duration(ms: number | null) {
  return ms === null ? "–" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}
function count(n: number | null | undefined) {
  return n == null ? "–" : n.toLocaleString();
}

export function useIdeAgentActivity(options: {
  thread: ScopedThreadRef | null;
  cwd: string;
  worktreePath: string | null;
  openFile: (path: string, line?: number) => void;
  canFollow: boolean;
}) {
  const { thread, cwd, worktreePath, canFollow } = options;
  const projection = useQuietThreadProjection(thread)?.projection ?? null;
  const sameWorkspace =
    projection !== null && (projection.thread.worktreePath ?? null) === worktreePath;
  const activity = agentRunActivity(sameWorkspace ? projection : null, cwd);
  const checkpoints = useThreadCheckpointSummaries(thread);
  const checkpoint = activity
    ? checkpoints.findLast((c) => c.runId === activity.run.id && c.status === "ready")
    : undefined;
  const [mode, setMode] = useLocalStorage<FollowMode, FollowMode>(
    "t3code:ide-agent-follow",
    "edits",
    FollowModes,
  );
  const [pausedRun, setPausedRun] = useState<string | null>(null);
  const [commandId, setCommandId] = useState<string | null>(null);
  const command = activity?.commands.find((c) => c.id === commandId);
  const paused = !!activity && pausedRun === activity.run.id;
  const pause = useStableCallback(() => {
    if (activity?.active && mode !== "off") setPausedRun(activity.run.id);
  });
  const show = useStableCallback((target: ActivityTarget) => {
    if (target.kind === "command") {
      setCommandId(target.id);
      return;
    }
    setCommandId(null);
    options.openFile(target.path, target.line);
  });
  const target = mode === "edits" ? activity?.edit : mode === "all" ? activity?.last : null;
  const runId = activity?.run.id;
  const tracking = activity?.active === true;
  const scope = JSON.stringify([thread?.environmentId, thread?.threadId, cwd]);
  const observed = useRef<{ scope: string; event: string | null; active: boolean } | null>(null);
  const editItem = activity?.edit ? activity.files.get(activity.edit.path)?.at(-1) : undefined;
  const refresh = useStableCallback((path: string) => {
    if (!thread) return;
    appAtomRegistry.refresh(
      projectEnvironment.readFile({
        environmentId: thread.environmentId,
        input: { cwd, relativePath: path, allowMissing: true },
      }),
    );
  });
  const currentEvent = target
    ? JSON.stringify([
        runId,
        target.id,
        target.kind,
        target.kind !== "command" ? target.line : null,
        editItem?.id,
      ])
    : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigate the editor once per new tool operation, never replay a settled run on route entry
  useEffect(() => {
    const previous = observed.current;
    observed.current = { scope, event: currentEvent, active: tracking };
    if (!target || (previous?.scope === scope && previous.event === currentEvent)) return;
    if (!tracking && !(previous?.scope === scope && previous.active)) return;
    if (target.kind === "edit") refresh(target.path);
    if (!canFollow || paused || document.hidden) return;
    show(target);
  }, [observed, currentEvent, scope, tracking, target, canFollow, paused, show, refresh]);
  const setFollow = (value: FollowMode) => {
    setMode(value);
    setPausedRun(null);
    if (value !== "all") setCommandId(null);
    const next = value === "all" ? activity?.last : value === "edits" ? activity?.edit : null;
    if (next && tracking && canFollow) show(next);
  };
  const paths = new Set(activity?.files.keys());
  for (const file of checkpoint?.files ?? []) {
    const path = agentPath(file.path, cwd);
    if (path) paths.add(path);
  }
  return {
    activity,
    mode,
    paused,
    pause,
    setFollow,
    checkpoint,
    paths,
    command,
    thread,
    sameWorkspace,
    openFile: (path: string) => {
      pause();
      setCommandId(null);
      options.openFile(path);
    },
    openCommand: (item: AgentCommand) => {
      pause();
      setCommandId(item.id);
    },
    closeCommand: () => {
      setCommandId(null);
      pause();
    },
  };
}
type Agent = ReturnType<typeof useIdeAgentActivity>;

export function IdeAgentActivity({ agent }: { agent: Agent }) {
  const { activity, paused, mode, paths } = agent;
  const [open, setOpen] = useState(false);
  const gt = useGT();
  const context = activity?.context;
  const used = context?.usedTokens;
  const max = context?.maxTokens;
  const active = activity?.active;
  const status = !activity
    ? gt`No activity yet`
    : active
      ? activity.run.status === "waiting"
        ? gt`Waiting`
        : gt`Running`
      : activity.run.status === "completed"
        ? gt`Completed`
        : activity.run.status === "failed"
          ? gt`Failed`
          : gt`Stopped`;
  const checkIds = new Set(activity?.checks.map((c) => c.id));
  const failedIds = new Set(activity?.failed.map((i) => i.id));
  const options = [
    ["off", gt`Off`],
    ["edits", gt`Edits only`],
    ["all", gt`All activity`],
  ] as const;
  return (
    <div
      className="flex shrink-0 items-center gap-0.5 px-0.5 [-webkit-app-region:no-drag]"
      data-ide-agent-controls
    >
      {active && mode !== "off" ? (
        <button
          type="button"
          aria-label={paused ? gt`Resume following` : gt`Pause following`}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => (paused ? agent.setFollow(mode) : agent.pause())}
        >
          {paused ? <PlayIcon className="size-3.5" /> : <PauseIcon className="size-3.5" />}
        </button>
      ) : null}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={gt`Agent activity`}
              className="relative flex items-center gap-1 rounded p-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
            />
          }
        >
          {active && mode !== "off" && !paused ? (
            <CrosshairIcon className="size-3.5 text-info" />
          ) : (
            <ActivityIcon className="size-3.5" />
          )}
          {activity?.failed.length ? (
            <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-warning" />
          ) : null}
          {paths.size > 0 ? <span className="text-3xs tabular-nums">{paths.size}</span> : null}
        </PopoverTrigger>
        <PopoverPopup
          align="end"
          side="bottom"
          className="max-h-[75vh] w-80 max-w-[90vw] overflow-y-auto"
          data-ide-agent-summary
        >
          <div className="text-xs">
            <div className="flex items-center justify-between gap-2">
              <strong>
                <T>Agent activity</T>
              </strong>
              <span className="text-muted-foreground">{status}</span>
            </div>
            <div className="mt-3 mb-1.5 text-muted-foreground">
              <T>Follow agent</T>
            </div>
            <div className="flex rounded-lg bg-muted p-0.5">
              {options.map(([id, label]) => (
                <button
                  type="button"
                  key={id}
                  aria-pressed={mode === id}
                  className={cn(
                    "min-w-0 flex-1 rounded-md px-1 py-1 hover:text-foreground",
                    mode === id ? "bg-background font-medium shadow-xs" : "text-muted-foreground",
                  )}
                  onClick={() => agent.setFollow(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-1.5 text-3xs text-muted-foreground">
              {paused
                ? gt`Following paused while you edit.`
                : gt`Manual navigation pauses following for this run.`}
            </div>
            {activity ? (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-2 gap-2 rounded-md border border-border p-2 tabular-nums">
                  <span className="text-muted-foreground">
                    <T>Run time</T>
                  </span>
                  <span className="text-right">{duration(activity.duration)}</span>
                  <span className="text-muted-foreground">
                    <T>First response</T>
                  </span>
                  <span className="text-right">{duration(activity.firstReply)}</span>
                  <span className="text-muted-foreground">
                    <T>Input / output tokens</T>
                  </span>
                  <span className="text-right">
                    {count(activity.input)} / {count(activity.output)}
                  </span>
                  <span className="text-muted-foreground">
                    <T>Cached input</T>
                  </span>
                  <span className="text-right">{count(activity.cached)}</span>
                </div>
                <section>
                  <div className="flex items-center justify-between">
                    <span>
                      <T>Context window</T>
                    </span>
                    <span className="tabular-nums">
                      {count(used)} / {count(max)}
                    </span>
                  </div>
                  {used != null && max ? (
                    <progress
                      className="mt-1 h-1.5 w-full accent-primary"
                      value={Math.min(used, max)}
                      max={max}
                    />
                  ) : null}
                  <div className="flex justify-between text-3xs text-muted-foreground">
                    <span>
                      <T>
                        <Var>{count(context?.remainingTokens)}</Var> tokens left
                      </T>
                    </span>
                    <span>
                      <T>Compactions</T> · {activity.compactions}
                    </span>
                  </div>
                </section>
                {paths.size ? (
                  <section className="border-t border-border pt-2">
                    <strong>
                      <T>Changed files</T> · {paths.size}
                    </strong>
                    {[...paths].map((path) => (
                      <button
                        key={path}
                        className="mt-1 flex w-full items-center gap-2 rounded py-1 text-left hover:bg-accent"
                        type="button"
                        onClick={() => {
                          agent.openFile(path);
                          setOpen(false);
                        }}
                      >
                        <span dir="auto" className="min-w-0 flex-1 truncate font-mono text-3xs">
                          {path}
                        </span>
                        <ChevronRight className="size-3" />
                      </button>
                    ))}
                  </section>
                ) : null}
                <section className="border-t border-border pt-2">
                  <strong>
                    <T>Checks</T> · {activity.checks.length}
                  </strong>
                  {activity.checks.length === 0 ? (
                    <p className="mt-1 text-muted-foreground">
                      <T>No test commands recorded.</T>
                    </p>
                  ) : null}
                  {activity.commands
                    .filter((c) => checkIds.has(c.id) || failedIds.has(c.id))
                    .map((c) => (
                      <button
                        type="button"
                        key={c.id}
                        onClick={() => {
                          agent.openCommand(c);
                          setOpen(false);
                        }}
                        className="flex w-full items-center gap-2 rounded py-1 hover:bg-accent"
                      >
                        <span className="min-w-0 flex-1 truncate text-left font-mono text-3xs">
                          {c.input}
                        </span>
                        <span
                          className={cn(
                            failedIds.has(c.id)
                              ? "text-destructive-foreground"
                              : "text-muted-foreground",
                          )}
                        >
                          {c.exitCode != null
                            ? gt`Exit ${{ code: c.exitCode }}`
                            : c.status === "completed"
                              ? gt`Completed`
                              : c.status === "failed"
                                ? gt`Failed`
                                : c.status === "running"
                                  ? gt`Running`
                                  : gt`Stopped`}
                        </span>
                      </button>
                    ))}
                </section>
                {activity.pending.length || activity.failed.length ? (
                  <div className="rounded-md bg-muted p-2">
                    <p>
                      <T>Failed tools</T> · {activity.failed.length}
                    </p>
                    {activity.failed
                      .filter((i) => i.type !== "command_execution")
                      .map((item) => (
                        <p className="mt-1 truncate" key={item.id}>
                          {item.type === "file_change" ? item.fileName : (item.title ?? item.type)}
                        </p>
                      ))}
                    {activity.pending.map((s) => (
                      <p className="mt-1" key={s.id}>
                        • {s.text}
                      </p>
                    ))}
                  </div>
                ) : null}
                <details>
                  <summary className="cursor-pointer font-medium">
                    <T>Tool duration</T> · {activity.toolTimes.length}
                  </summary>
                  {activity.toolTimes.map((i) => (
                    <div key={i.id} className="mt-1 flex gap-2 text-3xs text-muted-foreground">
                      <span className="min-w-0 flex-1 truncate">{i.name}</span>
                      <span className="tabular-nums">{duration(i.ms)}</span>
                    </div>
                  ))}
                </details>
                <div className="text-3xs text-muted-foreground">
                  {activity.incomplete
                    ? gt`Some activity is outside the loaded history.`
                    : gt`Based on reported events. Missing values are shown as a dash.`}
                </div>
              </div>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}

export function IdeCommandOutput({ agent, item }: { agent: Agent; item: AgentCommand }) {
  const gt = useGT();
  const { data } = useTurnItemDetail(
    agent.thread && item.outputOmitted
      ? {
          environmentId: agent.thread.environmentId,
          threadId: item.threadId,
          itemId: item.id,
          revision: turnItemDetailRevision(item),
        }
      : null,
  );
  const command = data?.item?.type === "command_execution" ? data.item : item;
  return (
    <div className="flex h-[30%] min-h-24 flex-col border-t border-border" data-ide-agent-output>
      <div className="flex items-center gap-2 border-b border-border/50 px-2 py-1 text-xs">
        <span className="min-w-0 flex-1 truncate font-mono">{command.input}</span>
        {command.exitCode != null ? (
          <span>
            <T>
              Exit <Var>{command.exitCode}</Var>
            </T>
          </span>
        ) : null}
        <button
          type="button"
          aria-label={gt`Close`}
          className="rounded p-1 hover:bg-accent"
          onClick={agent.closeCommand}
        >
          <XIcon className="size-3" />
        </button>
      </div>
      <pre className="min-h-0 flex-1 overflow-auto px-3 py-2 text-3xs whitespace-pre-wrap select-text">
        {command.output || (command.status === "running" ? gt`Running` : gt`No output`)}
      </pre>
    </div>
  );
}
