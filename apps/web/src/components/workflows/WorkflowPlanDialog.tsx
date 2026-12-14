import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { workflowPlanSource, type WorkflowPlan } from "@t3tools/shared/workflowPlan";
import { T, useGT } from "gt-react";
import { ArrowDownIcon, GitForkIcon, PlayIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { randomUUID } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";

type Agent = WorkflowPlan["stages"][number][number];
const agentRow = (agent: Agent = { name: "", brief: "" }) => ({ id: randomUUID(), ...agent });
const stageRow = (agents?: ReadonlyArray<Agent>) => ({
  id: randomUUID(),
  agents: agents?.map(agentRow) ?? [agentRow()],
});

export default function WorkflowPlanDialog({
  environmentId,
  initial,
  onClose,
  onSaved,
  onStarted,
}: {
  readonly environmentId: EnvironmentId;
  readonly initial: WorkflowPlan | null;
  readonly onClose: () => void;
  readonly onSaved: () => void;
  readonly onStarted: (runId: string) => void;
}) {
  const gt = useGT();
  const environment = useEnvironment(environmentId);
  const definitions = useEnvironmentQuery(
    serverEnvironment.workflowDefinition({ environmentId, input: {} }),
  );
  const canSave = useAtomValue(
    serverEnvironment.saveWorkflowDefinition.permissionAtom(environmentId),
  );
  const canStart = useAtomValue(serverEnvironment.startWorkflowRun.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.saveWorkflowDefinition);
  const start = useAtomCommand(serverEnvironment.startWorkflowRun);
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const [title, setTitle] = useState(initial?.name ?? "");
  const [project, setProject] = useState(
    initial?.project ?? (projects.length === 1 ? projects[0]!.id : ""),
  );
  const [stages, setStages] = useState(() =>
    initial ? initial.stages.map(stageRow) : [stageRow(), stageRow()],
  );
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [idempotencyKey] = useState(randomUUID);
  const selected = projects.find((item) => item.id === project);
  const name = title.trim();
  const files = definitions.data?.files ?? [];
  const existing = files.find((file) =>
    file.workflows.some((tag) => tag.replace(/@\d+$/, "") === name),
  );
  const plan: WorkflowPlan = {
    name,
    project,
    stages: stages.map((stage) => stage.agents.map(({ name, brief }) => ({ name, brief }))),
  };
  const saved =
    existing !== undefined &&
    existing.problems.length === 0 &&
    existing.source === workflowPlanSource(plan);
  const conflict = existing !== undefined && !saved;
  const connected =
    environment?.connection.phase === "connected" &&
    environment.serverConfig?.settings.workflowsEnabled;
  const valid =
    connected &&
    !busy &&
    selected !== undefined &&
    name !== "" &&
    definitions.data !== null &&
    !definitions.error &&
    !conflict &&
    plan.stages.every((stage) => stage.every((agent) => agent.name.trim() && agent.brief.trim()));
  const writable = canSave && !definitions.data?.single;
  const replaceStage = (at: number, agents: ReturnType<typeof agentRow>[]) => {
    setStages(
      stages
        .map((stage, i) => (i === at ? { ...stage, agents } : stage))
        .filter((stage) => stage.agents.length > 0),
    );
  };
  const fillReviewTemplate = async () => {
    if (
      (name || plan.stages.some((stage) => stage.some((agent) => agent.name || agent.brief))) &&
      !(await requestConfirmDialog(
        gt`Replace the workflow name and steps with the review template?`,
      ))
    )
      return;
    setTitle(gt`Parallel code review`);
    setStages([
      stageRow([
        {
          name: gt`Check behavior`,
          brief:
            "Review the latest commit for behavior changes and possible regressions. Cite file paths and lines. Do not edit files.",
        },
        {
          name: gt`Check test coverage`,
          brief:
            "Review the latest commit for missing tests and untested edge cases. Do not edit files.",
        },
      ]),
      stageRow([
        {
          name: gt`Summarize findings`,
          brief:
            "Combine the two reviews. Prioritize actionable findings and suggest tests. Do not edit files.",
        },
      ]),
    ]);
    setFailure(null);
  };
  const submit = async (run: boolean) => {
    if (!valid || pending.current || (!saved && !writable) || (run && !canStart)) return;
    pending.current = true;
    setBusy(true);
    setFailure(null);
    if (!saved) {
      // A copy gets its own file so runs in progress keep their original steps.
      const file = "agents-" + randomUUID() + ".ts";
      const result = await save({
        environmentId,
        input: { name: file, source: workflowPlanSource(plan) },
      });
      if (result._tag === "Failure" || !result.value.changed || result.value.problems.length > 0) {
        setFailure(
          result._tag === "Failure"
            ? isAtomCommandInterrupted(result)
              ? null
              : String(squashAtomCommandFailure(result))
            : result.value.problems.map((problem) => problem.message).join("\n") ||
                gt`Could not save`,
        );
        pending.current = false;
        setBusy(false);
        return;
      }
    }
    if (!run) return onSaved();
    const result = await start({
      environmentId,
      input: { workflow: name, version: 1, payload: {}, idempotencyKey },
    });
    if (result._tag === "Success") return onStarted(result.value.runId);
    pending.current = false;
    setBusy(false);
    if (!isAtomCommandInterrupted(result))
      setFailure(
        gt`The workflow is saved. Could not start it. ${{ reason: String(squashAtomCommandFailure(result)) }}`,
      );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{initial ? gt`Run or reuse workflow` : gt`New workflow`}</DialogTitle>
          <DialogDescription>
            <T>
              Agents in one stage run in parallel in the project checkout. The next stage waits for
              all their replies. If a step fails, open the paused run under All runs to resume it.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={busy || !writable} className="min-w-0 space-y-4">
            {!initial ? (
              <Button size="xs" variant="outline" onClick={() => void fillReviewTemplate()}>
                <GitForkIcon />
                <T>Use parallel review template</T>
              </Button>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="workflow-name">
                  <T>Workflow name</T>
                </Label>
                <Input
                  id="workflow-name"
                  size="sm"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  aria-invalid={conflict}
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="workflow-project">
                  <T>Project</T>
                </Label>
                <Select
                  value={project}
                  disabled={busy || !writable}
                  onValueChange={(value) => setProject(value ?? "")}
                >
                  <SelectTrigger id="workflow-project" size="sm">
                    <SelectValue>{selected?.title ?? gt`Select a project`}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {projects.map((item) => (
                      <SelectItem key={item.id} value={item.id} label={item.title}>
                        <span className="min-w-0 truncate">{item.title}</span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>
            {projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>Add a project to this environment first.</T>
              </p>
            ) : null}
            {initial && writable ? (
              <p className="text-xs text-muted-foreground">
                <T>To reuse this workflow, edit the steps and give the copy a new name.</T>
              </p>
            ) : null}
            {stages.map(({ id, agents }, index) => (
              <section key={id} className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-medium">
                    {index > 0 ? (
                      <ArrowDownIcon className="size-3.5 text-muted-foreground" />
                    ) : null}
                    {gt`Stage ${{ number: index + 1 }}`}
                  </h3>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => replaceStage(index, [...agents, agentRow()])}
                  >
                    <GitForkIcon />
                    <T>Add parallel agent</T>
                  </Button>
                </div>
                {agents.map((agent, position) => {
                  const label = `${index + 1}.${position + 1}`;
                  const update = (next: typeof agent) =>
                    replaceStage(
                      index,
                      agents.map((item, i) => (i === position ? next : item)),
                    );
                  return (
                    <div key={agent.id} className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs tabular-nums text-muted-foreground">{label}</span>
                        <Input
                          size="sm"
                          aria-label={gt`Agent name ${{ label }}`}
                          placeholder={gt`Agent name`}
                          value={agent.name}
                          onChange={(event) => update({ ...agent, name: event.target.value })}
                        />
                        <Button
                          variant="ghost-destructive"
                          size="icon-xs"
                          disabled={stages.length === 1 && agents.length === 1}
                          aria-label={gt`Remove agent ${{ label }}`}
                          onClick={() =>
                            replaceStage(
                              index,
                              agents.filter((_, i) => position !== i),
                            )
                          }
                        >
                          <Trash2Icon />
                        </Button>
                      </div>
                      <Textarea
                        rows={2}
                        size="sm"
                        value={agent.brief}
                        aria-label={gt`Instructions for agent ${{ label }}`}
                        placeholder={gt`What should this agent do?`}
                        onChange={(event) => update({ ...agent, brief: event.target.value })}
                      />
                    </div>
                  );
                })}
              </section>
            ))}
            <Button size="sm" variant="outline" onClick={() => setStages([...stages, stageRow()])}>
              <PlusIcon />
              <T>Add next stage</T>
            </Button>
          </fieldset>
          <p className="text-xs text-muted-foreground">{gt`Uses the project's default model and permissions on ${{ environment: environment?.label ?? environmentId }}. Saved workflows are available under Definitions.`}</p>
        </DialogPanel>
        <DialogFooter>
          {!connected || definitions.error || failure || conflict || (!writable && !saved) ? (
            <p
              role="alert"
              className="w-full text-sm break-words whitespace-pre-wrap text-destructive-foreground"
            >
              {!connected
                ? gt`Reconnect this environment before saving.`
                : (definitions.error ??
                  failure ??
                  (conflict
                    ? gt`Choose a different name to save a new workflow.`
                    : gt`This server does not allow new workflow files.`))}
            </p>
          ) : null}
          <DialogClose render={<Button variant="ghost" size="sm" disabled={busy} />}>
            <T>Cancel</T>
          </DialogClose>
          {!saved && writable ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!valid}
              onClick={() => void submit(false)}
            >
              <T>Save as template</T>
            </Button>
          ) : null}
          {canStart ? (
            <Button
              size="sm"
              disabled={!valid || (!saved && !writable)}
              onClick={() => void submit(true)}
            >
              <PlayIcon />
              {saved ? gt`Run now` : gt`Save and run`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
