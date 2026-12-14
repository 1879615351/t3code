import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "IDE can switch between editor and conversations on a phone and restore both on desktop",
  WEB,
  async ({ t3, screen, browser, app }) => {
    const project = await t3.project("demo", { "main.txt": "file contents\n" });
    const thread = await t3.thread({ project, title: "Main work", messages: ["start"] });
    await browser.setViewport({ width: 375, height: 812 });
    await t3.open(thread);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    const editor = browser.locator("[data-ide-workspace] .cm-content");
    const chat = browser.locator("[data-ide-chat-dock]");
    await expect(browser.locator('[data-ide-layout="phone"]')).toBeVisible();
    await expect(screen.getByRole("treeitem", "main.txt")).toBeVisible();
    await app.screenshot("phone-explorer");
    await screen.getByRole("treeitem", "main.txt").tap();
    await expect(editor).toContainText("file contents");
    await expect(editor).toBeVisible();
    await expect(chat).not.toBeVisible();
    await app.screenshot("phone-editor");
    await browser.locator("[data-ide-chat-toggle]").tap();
    await expect(chat).toBeVisible();
    await expect(editor).not.toBeVisible();
    await browser.locator("[data-new-ide-conversation]").tap();
    const composer = browser.locator('[data-chat-column] [data-testid="composer-editor"]');
    await composer.fill("draft that must survive rotation");
    await app.screenshot("phone-chat");
    await browser.setViewport({ width: 844, height: 390 });
    await expect(composer).toContainText("draft that must survive rotation");
    await browser.locator("[data-ide-editor-toggle]").tap();
    await expect(editor).toBeVisible();
    await app.screenshot("landscape-editor");
    await browser.setViewport({ width: 320, height: 640 });
    await screen.getByRole("button", "Source control", { exact: true }).tap();
    await expect(editor).not.toBeVisible();
    await app.screenshot("phone-git");
    await screen.getByRole("button", "Source control", { exact: true }).tap();
    await expect(editor).toBeVisible();
    await browser.setViewport({ width: 1600, height: 900 });
    await expect(browser.locator('[data-ide-layout="wide"]')).toBeVisible();
    await expect(editor).toBeVisible();
    await expect(composer).toContainText("draft that must survive rotation");
    await app.screenshot("wide-editor-and-chat");
  },
);
