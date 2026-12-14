import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "IDE keeps editor tools and diagnostics independent of a selected side chat",
  WEB,
  async ({ t3, screen, browser, app }) => {
    const project = await t3.project("demo", {
      "main.txt": "file contents\n",
      "build.log": "build output\n",
    });
    const parent = await t3.thread({ project, title: "Main work", messages: ["start"] });
    await t3.open(parent);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    await screen.getByRole("treeitem", "main.txt").tap();
    await screen.getByRole("button", "Open conversations", { exact: true }).tap();
    await screen.getByRole("button", "New side chat", { exact: true }).tap();
    const chat = browser.locator('[data-side-chat-pane] [data-testid="composer-editor"]');
    await chat.fill("keep this draft");
    await screen.getByRole("button", "Open editors", { exact: true }).tap();
    await screen.getByRole("menuitem", /^Diff/).tap();
    const tool = browser.locator("[data-ide-tool]");
    await expect(tool).toBeVisible();
    await expect(chat).toContainText("keep this draft");
    await browser.locator("[data-conversation-tab]").tap();
    await expect(tool).toBeVisible();
    await browser
      .locator("[data-right-panel-tab-list]:has([data-conversation-tab]) [data-active-tab=false]")
      .first()
      .tap();
    await expect(chat).toContainText("keep this draft");
    await screen.getByRole("treeitem", "main.txt").tap();
    await expect(tool).not.toBeVisible();
    await expect(browser.locator("[data-ide-workspace] .cm-content")).toContainText(
      "file contents",
    );
    await screen.getByRole("button", "Problems", { exact: true }).tap();
    await expect(browser.locator("[data-ide-output]")).toBeVisible();
    await expect(screen.getByRole("treeitem", "main.txt")).toBeVisible();
    await screen.getByRole("button", "Problems", { exact: true }).tap();
    await screen.getByRole("treeitem", "build.log").tap();
    await expect(browser.locator("[data-ide-output]")).toContainText("build output");
    await expect(chat).toContainText("keep this draft");
    await expect(browser.locator("[data-ide-workspace] .cm-content").first()).toContainText(
      "file contents",
    );
    await app.screenshot("ide-output-and-side-chat");
    await browser.locator('[data-ide-output] button[aria-label="Close"]').tap();
    await expect(browser.locator("[data-ide-output]")).not.toBeVisible();
    await expect(browser.locator("[data-ide-workspace] .cm-content")).toContainText(
      "file contents",
    );
  },
);
