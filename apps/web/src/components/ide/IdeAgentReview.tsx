import { EditorView } from "@codemirror/view";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import { T, useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  MessageSquareIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getUnsavedProjectFileQueryData } from "~/components/files/projectFilesQueryState";
import { toastManager } from "~/components/ui/toast";
import { useStableCallback } from "~/hooks/useStableCallback";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { useCheckpointDiff, useTurnItemDetail } from "~/state/queries";
import type { IdeTabContext } from "./IdeTabContent";
import type { IdeFileState } from "./useIdeFile";
import {
  checkpointBlocks,
  rejectBlocks,
  reviewBlocks,
  undoRecordedEdits,
  type ReviewBlock,
} from "./agentReview";
import { showReview } from "./editor/cmAgentReview";

interface ReviewProps {
  context: IdeTabContext;
  path: string;
  view: EditorView;
  file: IdeFileState;
}

export function IdeAgentReview(props: ReviewProps) {
  const { agent, agentThread, checkpoint } = props.context;
  if (!agent || !agentThread || props.file.truncated || props.file.contents === null) return null;
  const edits = agent.files.get(props.path);
  if (!edits && !checkpoint?.files.some((f) => f.path === props.path)) return null;
  const id = JSON.stringify([
    props.context.workspaceKey,
    agentThread.threadId,
    agent.run.id,
    props.path,
    edits?.at(-1)?.id,
  ]);
  return <ReviewSession key={id} {...props} id={id} />;
}

// Only decisions and empty review markers survive tab changes. No source text is persisted.
const reviewed = new Map<string, readonly number[]>();
// A partially reverted file no longer matches the full tool diff. Retain its remaining blocks
// in memory across tab switches, but only reuse them on an exact match of the file contents.
const partial = new Map<string, AppliedReview>();
function remember(id: string, indexes: readonly number[]) {
  reviewed.delete(id);
  reviewed.set(id, indexes);
  if (reviewed.size > 300) reviewed.delete(reviewed.keys().next().value!);
}
interface AppliedReview {
  contents: string;
  blocks: readonly ReviewBlock[];
}
const control =
  "flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 hover:bg-accent disabled:pointer-events-none disabled:opacity-40";

function ReviewSession({ context, path, view, file, id }: ReviewProps & { id: string }) {
  const gt = useGT();
  const { cwd, environmentId, checkpoint, agentThread, agent } = context;
  const edits = agent?.files.get(path);
  const last = edits?.at(-1);
  const detail = useTurnItemDetail(
    last && !last.diffStr && last.oldStr === undefined
      ? {
          environmentId,
          threadId: last.threadId,
          itemId: last.id,
          revision: turnItemDetailRevision(last),
        }
      : null,
  );
  const full = detail.data?.item;
  const recorded =
    edits && full?.type === "file_change" && full.id === last?.id
      ? [...edits.slice(0, -1), full]
      : edits;
  const text = file.contents ?? "";
  const before =
    recorded && file.diskRevision ? undoRecordedEdits(text, recorded, path, cwd) : null;
  const [applied, setApplied] = useState<AppliedReview | null>(() => partial.get(id) ?? null);
  const verified = applied?.contents === text ? applied : null;
  const [done, setDone] = useState<readonly number[]>(() => reviewed.get(id) ?? []);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const fromCheckpoint = before === null && !verified;
  const preview = useCheckpointDiff(
    {
      environmentId,
      threadId: agentThread?.threadId ?? null,
      fromTurnCount: checkpoint ? Math.max(0, checkpoint.checkpointTurnCount - 1) : null,
      toTurnCount: checkpoint?.checkpointTurnCount ?? null,
      ignoreWhitespace: false,
      cacheScope: checkpoint ? `turn:${checkpoint.runId}` : null,
    },
    {
      enabled: !!checkpoint && fromCheckpoint && !busy && !!file.diskRevision && !done.includes(-1),
    },
  );
  const blocks =
    verified?.blocks ??
    (before !== null
      ? reviewBlocks(before, text)
      : preview.data?.diff
        ? checkpointBlocks(text, preview.data.diff, path, cwd)
        : []);
  const remaining = done.includes(-1) ? [] : blocks.filter((_, i) => !done.includes(i));
  const current = Math.min(selected, remaining.length - 1);
  const block = remaining[current];
  const reveal = useStableCallback((index: number) => {
    const next = remaining[index];
    if (!next) return;
    setSelected(index);
    const pos = view.state.doc.line(Math.min(next.line, view.state.doc.lines)).from;
    view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  });
  const label = fromCheckpoint ? gt`Checkpoint` : gt`Agent edit`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronize recorded changes with the CodeMirror view and clear them when it changes owner
  useEffect(() => {
    if (!remaining.length || view.state.doc.toString() !== text.replaceAll("\r\n", "\n")) return;
    view.dispatch({
      effects: showReview.of({ blocks: remaining, selected: current, label, onSelect: reveal }),
    });
    return () => {
      if (view.dom.isConnected) view.dispatch({ effects: showReview.of(null) });
    };
  }, [view, remaining, current, label, reveal, text]);
  if (!block) return null;
  const accept = (all: boolean) => {
    const next = all || remaining.length === 1 ? [-1] : [...done, blocks.indexOf(block)];
    if (next.includes(-1)) partial.delete(id);
    remember(id, next);
    setDone(next);
  };
  const canReject =
    !fromCheckpoint && file.writable && !!file.diskRevision && !agent?.active && !busy;
  const reject = async (all: boolean) => {
    if (!canReject || !file.diskRevision || lock.current) return;
    const removing = all ? remaining : [block];
    const next = rejectBlocks(text, removing);
    const query = projectEnvironment.readFile({
      environmentId,
      input: { cwd, relativePath: path, allowMissing: true },
    });
    const latest = appAtomRegistry.get(query);
    const matchesRevision =
      latest._tag === "Success" && !latest.waiting && latest.value.revision === file.diskRevision;
    const warn = () => {
      appAtomRegistry.refresh(query);
      toastManager.add({
        type: "error",
        title: gt`Could not revert this edit`,
        description: gt`The file may have changed. Review the current contents before trying again.`,
      });
    };
    if (
      next === null ||
      getUnsavedProjectFileQueryData(environmentId, cwd, path) ||
      !matchesRevision ||
      view.state.doc.toString() !== text.replaceAll("\r\n", "\n")
    ) {
      warn();
      return;
    }
    lock.current = true;
    setBusy(true);
    const result = await runAtomCommand(appAtomRegistry, projectEnvironment.writeFile, {
      environmentId,
      input: { cwd, relativePath: path, contents: next, expectedRevision: file.diskRevision },
    });
    lock.current = false;
    setBusy(false);
    if (result._tag !== "Success") {
      warn();
      return;
    }
    const rest = remaining
      .filter((b) => !removing.includes(b))
      .map((b) => {
        const earlier = removing.filter((r) => r.offset < b.offset);
        return {
          ...b,
          offset: b.offset + earlier.reduce((n, r) => n + r.removed.length - r.added.length, 0),
          line:
            b.line +
            earlier.reduce(
              (n, r) => n + r.removed.split("\n").length - r.added.split("\n").length,
              0,
            ),
        };
      });
    const remainingPlan = { contents: next, blocks: rest };
    partial.delete(id);
    if (rest.length) partial.set(id, remainingPlan);
    if (partial.size > 8) partial.delete(partial.keys().next().value!);
    setApplied(remainingPlan);
    const updated = rest.length ? [] : [-1];
    setDone(updated);
    remember(id, updated);
    setSelected(0);
    appAtomRegistry.refresh(query);
  };
  const ask = (explain: boolean) => {
    const lines = (value: string, prefix: string) =>
      value
        ? value
            .replace(/\r?\n$/, "")
            .split("\n")
            .map((line) => prefix + line)
        : [];
    const patch = [...lines(block.removed, "-"), ...lines(block.added, "+")].join("\n");
    const request = explain ? gt`Explain this change and any risks.` : gt`Revise this change.`;
    context.onChatAction(
      `${request}\n[${path}:${block.line}](${path}:${block.line})\n@@ ${block.line} @@\n${patch}\n`,
    );
  };
  return (
    <div
      data-ide-review
      className="flex min-h-8 shrink-0 flex-wrap items-center gap-0.5 border-b border-border/60 bg-muted/25 px-1.5 py-1 text-3xs"
    >
      <span className="px-1 font-medium tabular-nums">
        {label} · {current + 1}/{remaining.length}
      </span>
      <button
        className={control}
        type="button"
        aria-label={gt`Previous change`}
        onClick={() => reveal((current - 1 + remaining.length) % remaining.length)}
      >
        <ChevronUpIcon className="size-3.5" />
      </button>
      <button
        className={control}
        type="button"
        aria-label={gt`Next change`}
        onClick={() => reveal((current + 1) % remaining.length)}
      >
        <ChevronDownIcon className="size-3.5" />
      </button>
      <button className={control} type="button" disabled={busy} onClick={() => accept(false)}>
        <CheckIcon className="size-3 text-success" />
        <T>Accept</T>
      </button>
      <button
        className={control}
        type="button"
        disabled={!canReject}
        aria-description={
          canReject
            ? gt`Undo this agent edit`
            : gt`Reverting requires a completed agent edit and a matching saved file.`
        }
        onClick={() => void reject(false)}
      >
        <Undo2Icon className="size-3" />
        <T>Reject</T>
      </button>
      {remaining.length > 1 ? (
        <>
          <button type="button" disabled={busy} className={control} onClick={() => accept(true)}>
            <T>Accept all</T>
          </button>
          <button
            type="button"
            className={control}
            disabled={!canReject}
            onClick={() => {
              if (window.confirm(gt`Revert all remaining agent edits in this file?`))
                void reject(true);
            }}
          >
            <T>Reject all</T>
          </button>
        </>
      ) : null}
      <button className={control} type="button" onClick={() => ask(false)}>
        <MessageSquareIcon className="size-3" />
        <T>Refine</T>
      </button>
      <button className={control} type="button" onClick={() => ask(true)}>
        <T>Explain</T>
      </button>
      <button
        className={control + " ml-auto"}
        type="button"
        aria-label={gt`Dismiss review`}
        disabled={busy}
        onClick={() => accept(true)}
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}
