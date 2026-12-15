// @effect-diagnostics nodeBuiltinImport:off -- Seed a local recording for the dev Replay agent.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { run } from "./shell.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

const answers = [
  [
    "Inspect [code.txt](src/code.txt#L3) and [removed.txt](removed.txt#L2).",
    "",
    "对应 [src/engine.cpp:631](<workspace>/src/engine.cpp#L631)。",
    "",
    "检查连续的节点。",
    "",
    "```cpp",
    'first.kind == "input" &&',
    'nodes[i + 1].kind == "filter" &&',
    'nodes[i + 2].kind == "output"',
    "```",
  ].join("\n"),
  "On main see [code.txt](<workspace>/src/code.txt:1).",
];

const textUpdate = (sessionUpdate: string, text: string) => ({
  type: "emit_inbound",
  frame: {
    kind: "notification",
    method: "session/update",
    params: {
      sessionId: "<session-id>",
      update: { sessionUpdate, content: { type: "text", text } },
    },
  },
});

const transcript = answers
  .flatMap((answer) => [
    { type: "expect_outbound", frame: { kind: "request", method: "session/prompt" } },
    textUpdate("agent_message_chunk", answer),
    {
      type: "emit_inbound",
      frame: { kind: "response", method: "session/prompt", result: { stopReason: "end_turn" } },
    },
  ])
  .map((entry) => JSON.stringify(entry))
  .join("\n");

test(
  "IDE opens an old assistant link at the turn snapshot after a checkout",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const replayAgent = await NodeFSP.readFile(
      new URL("../../apps/server/scripts/dev-replay-agent.ts", import.meta.url),
      "utf8",
    );
    const project = await t3.project("demo", {
      "src/code.txt": "other branch\nsecond\nwrong line\n",
      "src/engine.cpp": [
        ...Array<string>(630).fill("// padding"),
        "const auto oldLocation = 631;",
        ...Array<string>(69).fill("// padding"),
        '    first.kind == "input" &&',
        '    graph.nodes[i + 1].kind == "filter" &&',
        '    graph.nodes[i + 2].kind == "output" &&',
      ].join("\n"),
      "replay/dev-replay-agent.ts": replayAgent,
      "replay/dev-replay/showcase_transcript.ndjson": transcript,
    });
    const git = (...args: string[]) => runPromise(run("git", args, { cwd: project }));
    await git("switch", "-c", "topic");
    await NodeFSP.writeFile(NodePath.join(project, "src/code.txt"), "topic\nsecond\ntopic line\n");
    await NodeFSP.writeFile(
      NodePath.join(project, "src/removed.txt"),
      "only on topic\nremoved line\n",
    );
    await git("add", "src");
    await git(
      "-c",
      "user.name=Scenario",
      "-c",
      "user.email=scenario@example.invalid",
      "commit",
      "-m",
      "Topic",
    );
    await NodeFSP.writeFile(
      NodePath.join(project, "src/code.txt"),
      "unsaved in Git\nsecond\nanswer line\n",
    );
    const instanceId = ProviderInstanceId.make("scenario-history-agent");
    await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        yield* client["server.updateSettings"]({
          patch: {},
          providerInstanceMutation: {
            operation: "upsert",
            instanceId,
            instance: {
              driver: ProviderDriverKind.make("acpRegistry"),
              displayName: "History link fixture",
              enabled: true,
              config: {
                source: "local",
                commandPath: process.execPath,
                commandArgs: [NodePath.join(project, "replay/dev-replay-agent.ts")],
              },
            },
          },
        });
      }).pipe(Effect.scoped),
    );
    const { cli } = makeState(T3_HOME);
    const started = await runPromise(
      cli([
        "thread",
        "start",
        project,
        "Which lines should I inspect?",
        "--title",
        "Historical links",
        "--provider",
        instanceId,
        "--model",
        "default",
        "--wait",
        "--json",
      ]),
    );
    const { threadId } = JSON.parse(started.stdout) as { threadId: string };
    // A completed CLI turn can return before its post-turn checkpoint has been captured.
    await expect
      .poll(async () => (await git("for-each-ref", "--format=%(refname)", "refs/t3/")).stdout)
      .toContain("/ordinal/1");
    // Reopen the saved conversation on a different branch, with a local edit to protect.
    await git("restore", "--", "src/code.txt");
    await git("switch", "main");
    await runPromise(cli(["thread", "send", threadId, "What about main?", "--wait", "--json"]));
    await expect
      .poll(async () => (await git("for-each-ref", "--format=%(refname)", "refs/t3/")).stdout)
      .toContain("/ordinal/2");
    await NodeFSP.writeFile(NodePath.join(project, "src/code.txt"), "keep this local edit\n");
    await t3.open({ threadId });
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    await screen.getByRole("button", "Source control", { exact: true }).waitFor();
    const editor = browser.locator("[data-ide-workspace] .cm-content");
    const first = screen.getByRole("link", /^code\.txt.*L3/);
    await first.tap();
    await expect(editor).toContainText("answer line");
    await expect(screen.getByText("Ln 3, Col 1", { exact: true })).toBeVisible();
    await app.screenshot("historical-code");
    await browser.keyboard.type("do not insert");
    await expect(editor).not.toContainText("do not insert");
    await screen.getByRole("button", "Open current file", { exact: true }).tap();
    await expect(editor).toContainText("keep this local edit");
    await screen.getByRole("link", /^removed\.txt/).tap();
    await expect(editor).toContainText("removed line");
    await expect(screen.getByText("Ln 2, Col 1", { exact: true })).toBeVisible();
    await screen.getByRole("link", /^code\.txt.*L1/).tap();
    await expect(editor).toContainText("other branch");
    await first.tap();
    await expect(editor).toContainText("answer line");
    await expect(screen.getByText("Ln 3, Col 1", { exact: true })).toBeVisible();
    const wrong = screen.getByRole("link", /^engine\.cpp.*L631/);
    await wrong.tap();
    await expect(screen.getByText("Ln 701, Col 1", { exact: true })).toBeVisible();
    await expect(editor).toContainText('first.kind == "input"');
    await app.screenshot("matched-source");
    await screen.getByRole("button", "Go to line 631", { exact: true }).tap();
    await expect(screen.getByText("Ln 631, Col 1", { exact: true })).toBeVisible();
    await expect(editor).toContainText("const auto oldLocation = 631;");
    expect((await git("branch", "--show-current")).stdout.trim()).toBe("main");
    expect(await NodeFSP.readFile(NodePath.join(project, "src/code.txt"), "utf8")).toBe(
      "keep this local edit\n",
    );
  },
);
