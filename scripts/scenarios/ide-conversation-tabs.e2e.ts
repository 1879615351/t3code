import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "IDE keeps independent conversations and their drafts in project tabs",
  WEB,
  async ({ t3, browser, screen, app }) => {
    const project = await t3.project("demo", { "demo.txt": "source file\n" });
    const first = await t3.thread({ project, title: "First topic", messages: ["start"] });
    await t3.open(first);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    await screen.getByRole("treeitem", "demo.txt").tap();
    const add = browser.locator("[data-new-ide-conversation]");
    const tabs = browser.locator("[data-conversation-tab]");
    const active = browser.locator('[data-conversation-tab][aria-pressed="true"]');
    const editor = browser.locator('[data-chat-column] [data-testid="composer-editor"]');
    const picker = screen.getByRole("button", "Open conversations", { exact: true });
    const list = browser.locator("[data-ide-conversation-picker]");
    const open = async (title: string) => {
      await picker.tap();
      await browser.locator("[data-pick-conversation]").filter({ hasText: title }).tap();
      await expect(list).not.toBeVisible();
    };
    const context = (index: number) =>
      browser.evaluate((i) => {
        const item = document.querySelectorAll("[data-conversation-tab]")[i]!;
        const box = item.getBoundingClientRect();
        return item.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            button: 2,
            clientX: box.x + 5,
            clientY: box.y + 5,
          }),
        );
      }, index);
    // A remounted CodeMirror can restore the same text from cache after a
    // visible flash. Track the original live editor through draft navigation.
    const file = browser.locator("[data-ide-workspace] .cm-content");
    await expect(file).toContainText("source file");
    await browser.evaluate(() => {
      document
        .querySelector("[data-ide-workspace] .cm-content")!
        .setAttribute("data-original-editor", "");
      return null;
    });
    const originalEditor = browser.locator("[data-ide-workspace] [data-original-editor]");
    await editor.fill("pending on first");
    await add.tap();
    await expect(tabs).toHaveCount(2);
    await expect(originalEditor).toBeVisible();
    await add.tap();
    await expect(tabs).toHaveCount(2);
    await expect(picker).toContainText("+1");
    await editor.fill("third question");
    await expect(active).toContainText("third question");
    await tabs.first().tap();
    await editor.fill("second question");
    await expect(active).toContainText("second question");
    await expect(originalEditor).toContainText("source file");
    await app.screenshot("three-ide-tabs");

    const split = browser.locator("[data-ide-split]");
    await open("First topic");
    await open("second question");
    await context(0);
    await screen.getByRole("menuitem", "Split right", { exact: true }).tap();
    await expect(split).toBeVisible();
    const secondary = browser.locator('[data-ide-split] [data-testid="composer-editor"]');
    await expect(secondary).toContainText("pending on first");
    await secondary.click();
    await originalEditor.click();
    await browser.keyboard.press("Control+a");
    await browser.keyboard.press("Control+l");
    await expect(secondary).toContainText("source file");
    await expect(editor.first()).not.toContainText("source file");
    await app.screenshot("ide-two-chats");
    await picker.tap();
    await screen.getByRole("button", "Close split", { exact: true }).tap();
    await expect(split).not.toBeVisible();
    await open("First topic");
    await expect(editor).toContainText("pending on first");
    await open("third question");
    await expect(editor).toContainText("third question");
    await open("second question");
    await expect(editor).toContainText("second question");
    await screen.getByRole("button", "Close second question", { exact: true }).tap();
    await expect(tabs).toHaveCount(2);
    await expect(editor).toContainText("third question");
    await editor.press("Enter");
    const messages = browser.locator("[data-message-role=user]");
    await expect(messages.filter({ hasText: "third question" })).toBeVisible();
    await expect(originalEditor).toBeVisible();
    await expect(tabs).toHaveCount(2);

    await open("First topic");
    await expect(editor).toContainText("pending on first");
    await expect(messages.filter({ hasText: "third question" })).toHaveCount(0);
    await tabs.nth(1).tap();
    await expect(messages.filter({ hasText: "third question" })).toBeVisible();
    await expect(editor).not.toContainText("pending on first");
    await t3.open(first);
    await expect(tabs).toHaveCount(2);
    await expect(editor).toContainText("pending on first");

    await context(1);
    await screen.getByRole("menuitem", "Rename", { exact: true }).tap();
    const name = screen.getByRole("textbox", "Rename", { exact: true });
    await name.fill("Review notes");
    await name.press("Enter");
    await expect(tabs.nth(1)).toContainText("Review notes");
    await context(1);
    await screen.getByRole("menuitem", "Pin", { exact: true }).tap();
    await expect(tabs.first()).toContainText("Review notes");
    await context(0);
    await screen.getByRole("menuitem", "Unpin", { exact: true }).tap();
    await expect(tabs.first()).toContainText("First topic");
    await browser.evaluate(() => {
      const [source, destination] = document.querySelectorAll("[data-conversation-tab]");
      const dataTransfer = new DataTransfer();
      for (const [target, type] of [
        [source, "dragstart"],
        [destination, "dragover"],
        [destination, "drop"],
      ] as const) {
        target!.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }),
        );
      }
      return null;
    });
    await expect(tabs.first()).toContainText("Review notes");
    await expect(editor).toContainText("pending on first");
  },
);
