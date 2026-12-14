import { EnvironmentId } from "@t3tools/contracts";
import { readWorkflowPlan, workflowPlanSource } from "@t3tools/shared/workflowPlan";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import WorkflowPlanDialog from "./WorkflowPlanDialog";

const environmentId = EnvironmentId.make("laptop");
const saved = {
  name: "Review",
  project: "app",
  stages: [[{ name: "Check", brief: "Inspect the changes." }]],
};
const permitted = Atom.make(true);
const save = vi.fn();
const start = vi.fn();

vi.mock("../../state/entities", () => ({
  useProjects: () => [{ id: "app", title: "Application", environmentId }],
}));
vi.mock("../../state/environments", () => ({
  useEnvironment: () => ({
    label: "Laptop",
    connection: { phase: "connected" },
    serverConfig: { settings: { workflowsEnabled: true } },
  }),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    workflowDefinition: () => null,
    saveWorkflowDefinition: { permissionAtom: () => permitted, command: () => save },
    startWorkflowRun: { permissionAtom: () => permitted, command: () => start },
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (value: { command: () => unknown }) => value.command(),
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    error: null,
    data: {
      files: [
        {
          name: "original.ts",
          source: workflowPlanSource(saved),
          workflows: ["Review@1"],
          problems: [],
        },
      ],
    },
  }),
}));

it("edits a new copy without replacing the saved workflow and never starts a rejected definition", async () => {
  save
    .mockReset()
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { changed: false, problems: [{ message: "Rejected" }] },
    })
    .mockResolvedValue({ _tag: "Success", value: { changed: true, problems: [] } });
  start.mockReset().mockResolvedValue({ _tag: "Success", value: { runId: "copy-run" } });
  const onStarted = vi.fn();
  await using _screen = await render(
    <WorkflowPlanDialog
      environmentId={environmentId}
      initial={saved}
      onSaved={vi.fn()}
      onClose={vi.fn()}
      onStarted={onStarted}
    />,
  );
  await expect.element(page.getByRole("button", { name: "Run now" })).toBeEnabled();
  await page.getByRole("button", { name: "Add parallel agent" }).click();
  await userEvent.fill(page.getByRole("textbox", { name: "Agent name 1.2" }), "Tests");
  await userEvent.fill(
    page.getByRole("textbox", { name: "Instructions for agent 1.2" }),
    "Test it.",
  );
  const run = page.getByRole("button", { name: "Save and run" });
  await expect.element(run).toBeDisabled();
  await userEvent.fill(page.getByRole("textbox", { name: "Workflow name" }), "Copy");
  await run.click();
  await expect.element(page.getByRole("alert")).toHaveTextContent("Rejected");
  expect(start).not.toHaveBeenCalled();
  await run.click();
  await vi.waitFor(() => expect(onStarted).toHaveBeenCalledWith("copy-run"));
  const request = save.mock.calls[1]![0];
  expect(request.input.name).not.toEqual("original.ts");
  expect(readWorkflowPlan(request.input.source)).toEqual({
    name: "Copy",
    project: "app",
    stages: [[...saved.stages[0]!, { name: "Tests", brief: "Test it." }]],
  });
  expect(start).toHaveBeenCalledWith({
    environmentId,
    input: { workflow: "Copy", version: 1, idempotencyKey: expect.any(String), payload: {} },
  });
});
