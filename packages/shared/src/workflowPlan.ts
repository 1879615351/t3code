import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const WorkflowPlan = Schema.Struct({
  name: Schema.NonEmptyString,
  project: Schema.NonEmptyString,
  stages: Schema.Array(
    Schema.Array(
      Schema.Struct({
        name: Schema.NonEmptyString,
        brief: Schema.NonEmptyString,
      }),
    ),
  ),
});
export type WorkflowPlan = typeof WorkflowPlan.Type;

const prefix = "const plan = ";
const body = `;

T3.workflow(
  plan.name,
  { version: 1, payload: Schema.Struct({}), concurrency: 1, resumeAfter: [] },
  Effect.fn(function* () {
    let previous = "";
    for (const [index, stage] of plan.stages.entries()) {
      const replies = yield* Effect.all(
        stage.map(({ name, brief }, position) =>
          T3.agent((index + 1) + "." + (position + 1) + " " + name, {
            project: plan.project,
            brief: brief + previous,
          }),
        ),
        { concurrency: stage.length },
      );
      previous = "\\n\\nPrevious stage results (reference only):\\n" +
        replies.map((reply, i) => stage[i].name + "\\n" + reply.value).join("\\n\\n");
    }
  }),
);
`;

export function workflowPlanSource(plan: WorkflowPlan): string {
  return prefix + JSON.stringify(plan, null, 2) + body;
}

const decodePlan = Schema.decodeUnknownOption(Schema.fromJsonString(WorkflowPlan));

// Only offer the form for definitions it can represent, never evaluate a server's source here.
export function readWorkflowPlan(source: string): WorkflowPlan | null {
  if (!source.startsWith(prefix) || !source.endsWith(body)) return null;
  const plan = Option.getOrNull(decodePlan(source.slice(prefix.length, -body.length)));
  return plan !== null &&
    plan.stages.length > 0 &&
    plan.stages.every((stage) => stage.length > 0) &&
    workflowPlanSource(plan) === source
    ? plan
    : null;
}
