import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { run } from "./shell.ts";
import { runPromise, test, WEB } from "./t3.ts";

test(
  "IDE source control follows checkout and a new commit on the same branch",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo", { "file.txt": "base\n" });
    const git = (...args: string[]) => runPromise(run("git", args, { cwd: project }));
    const write = (file: string, text: string) =>
      runPromise(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.writeFileString(`${project}/${file}`, text),
        ),
      );
    await git("config", "user.name", "Scenario");
    await git("config", "user.email", "scenario@example.invalid");
    await git("switch", "-c", "topic");
    await write("file.txt", "feature\n");
    await git("commit", "-am", "Feature tip");
    await git("switch", "main");
    const thread = await t3.thread({
      project,
      title: "Git checkout",
      messages: ['See :codex-file-citation{path="file.txt" line_range_start="1"}'],
    });
    await t3.open(thread);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    await screen.getByRole("button", /^Agent See/).tap();
    const link = screen.getByRole("link", /^file\.txt/);
    const editor = browser.locator("[data-ide-workspace] .cm-content");
    await link.tap();
    await expect(editor).toContainText("base");
    // A saved edit must stop masking later on-disk content, even when HEAD didn't move.
    await editor.click();
    await browser.keyboard.press("Control+a");
    await browser.keyboard.type("saved locally");
    await expect
      .poll(async () => (await git("diff", "--", "file.txt")).stdout)
      .toContain("+saved locally");
    await git("restore", "--", "file.txt");
    await link.tap();
    await expect(editor).toContainText("base");
    await expect(editor).not.toContainText("saved locally");
    await screen.getByRole("button", "Source control", { exact: true }).tap();
    const panel = browser.locator('aside[aria-label="IDE side panel"]');
    const button = (name: string) => panel.getByRole("button", name, { exact: true });
    const branch = (name: string) =>
      panel.getByRole("combobox", `Branch: ${name}`, { exact: true });
    await branch("main").tap();
    await screen.getByRole("option", "topic", { exact: true }).tap();
    await expect(branch("topic")).toBeEnabled();
    await expect(editor).toContainText("feature");
    // One row in the file history, one in the repository history.
    await expect(panel.getByText("Feature tip", { exact: true })).toHaveCount(2);
    expect((await git("branch", "--show-current")).stdout.trim()).toBe("topic");
    await git("switch", "main");
    await expect(branch("main")).toBeEnabled();
    await expect(editor).toContainText("base");
    await expect(panel.getByText("Feature tip", { exact: true })).toHaveCount(0);
    await git("commit", "--allow-empty", "-m", "Terminal empty commit");
    await expect(panel).toContainText("Terminal empty commit");
    await write("staged.txt", "index\n");
    await write("unstaged.txt", "worktree\n");
    await git("add", "staged.txt");
    await button("Staged Changes (1)").tap();
    await expect(panel.getByText("staged.txt", { exact: true })).toHaveCount(0);
    await expect(panel.getByText("unstaged.txt", { exact: true })).toBeVisible();
    await button("Changes (1)").tap();
    await expect(panel.getByText("unstaged.txt", { exact: true })).toHaveCount(0);
    await button("Staged Changes (1)").tap();
    await expect(panel.getByText("staged.txt", { exact: true })).toBeVisible();
    const message = panel.getByRole("textbox", "Commit message", { exact: true });
    await message.fill("Commit from IDE");
    await button("Changes").tap();
    await expect(message).not.toBeVisible();
    await button("Changes").tap();
    await expect(message).toHaveValue("Commit from IDE");
    await button("Commit staged (1)").tap();
    await expect(panel).toContainText("Commit from IDE");
    await expect(panel.getByText("staged.txt", { exact: true })).toHaveCount(0);
    await button("Changes (1)").tap();
    await expect(panel.getByText("unstaged.txt", { exact: true })).toBeVisible();
    await write("file.txt", "changed locally\n");
    await button("Refresh").tap();
    await button("Changes (2)").waitFor();
    await git("add", "file.txt");
    await button("Staged Changes (1)").waitFor();
    await git("restore", "--staged", "file.txt");
    await expect(button("Changes (2)")).toBeVisible();
    await app.screenshot("ide-source-control");
  },
);
