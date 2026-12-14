import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "IDE ignores open side chats without losing their normal-mode drafts",
  WEB,
  async ({ t3, browser, screen }) => {
    const project = await t3.project("demo", { "demo.txt": "A selected line\n" });
    const parent = await t3.thread({ project, title: "Main work", messages: ["start"] });
    await browser.setViewport({ width: 1550, height: 950 });
    await t3.open(parent);
    const toggle = screen.getByRole("button", "Toggle IDE mode", { exact: true });
    const main = screen.getByRole("textbox", "Message Main work");
    await main.fill("/side Investigate a separate issue");
    await main.press("Enter");
    const side = browser.locator('[data-side-chat-pane] [data-testid="composer-editor"]');
    await expect(side).toBeVisible();
    await side.fill("saved side draft");
    await toggle.tap();
    await expect(browser.locator("[data-ide-workspace]")).toBeVisible();
    await expect(browser.locator("[data-side-chat-pane]")).toHaveCount(0);
    await expect(main).toBeVisible();
    await main.fill("work in IDE");
    await browser.reload();
    await expect(main).toContainText("work in IDE");
    await expect(browser.locator("[data-side-chat-pane]")).toHaveCount(0);
    await toggle.tap();
    await expect(side).toContainText("saved side draft");
    await expect(main).toContainText("work in IDE");
  },
);

test(
  "IDE offers independent conversations and no side chat actions",
  WEB,
  async ({ t3, browser, screen }) => {
    const project = await t3.project("demo", { "demo.txt": "A selected line\n" });
    const thread = await t3.thread({ project, title: "IDE task", messages: ["start"] });
    await t3.open(thread);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    const picker = screen.getByRole("button", "Open conversations", { exact: true });
    await picker.tap();
    await expect(browser.locator("[data-ide-conversation-picker]")).toBeVisible();
    await expect(screen.getByRole("button", "New side chat", { exact: true })).not.toBeVisible();
    await browser.keyboard.press("Escape");
    await screen.getByRole("treeitem", "demo.txt").tap();
    const editor = browser.locator("[data-ide-workspace] .cm-content");
    await editor.click();
    await browser.keyboard.press("Control+a");
    await browser.evaluate(() => {
      const el = document.querySelector("[data-ide-workspace] .cm-content")!;
      const box = el.getBoundingClientRect();
      return el.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: box.left + 15,
          clientY: box.top + 8,
          button: 2,
        }),
      );
    });
    await expect(screen.getByRole("menuitem", "Ask Agent", { exact: true })).toBeVisible();
    await expect(
      screen.getByRole("menuitem", "Ask in side chat", { exact: true }),
    ).not.toBeVisible();
    await browser.keyboard.press("Escape");
    const command = screen.getByRole("textbox", "Message IDE task");
    await command.fill("/side keep this question");
    await command.press("Enter");
    await expect(
      screen.getByText("Side chats are disabled in IDE mode.", { exact: true }),
    ).toBeVisible();
    await expect(command).toContainText("keep this question");
    await expect(browser.locator("[data-side-chat-pane]")).toHaveCount(0);
    await browser.locator("[data-new-ide-conversation]").tap();
    await expect(browser.locator("[data-conversation-tab]")).toHaveCount(2);
  },
);
