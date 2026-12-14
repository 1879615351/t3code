import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "IDE shares the parent and side chat tabs with the right panel",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo", { "demo.txt": "A selected line\n" });
    const parent = await t3.thread({ project, title: "Main work", messages: ["start"] });
    await t3.open(parent);
    const main = screen.getByRole("textbox", "Message Main work");
    const toggle = screen.getByRole("button", "Toggle IDE mode", { exact: true });
    const hide = screen.getByRole("button", "Toggle right panel", { exact: true });
    const side = browser.locator("[data-side-chat-pane]");
    const sideEditor = browser.locator('[data-side-chat-pane] [data-testid="composer-editor"]');
    const conversation = browser.locator("[data-conversation-tab]");
    await main.fill("unsent parent draft");
    await toggle.tap();
    await screen.getByRole("treeitem", "demo.txt").tap();
    await expect(main).toContainText("unsent parent draft");
    await hide.tap();
    await expect(main).not.toBeVisible();
    await browser.keyboard.press("Control+Alt+b");
    await expect(main).toContainText("unsent parent draft");
    await expect(main).toBeVisible();
    await screen.getByRole("button", "Open conversations", { exact: true }).tap();
    await screen.getByRole("button", "New side chat", { exact: true }).tap();
    await expect(sideEditor).toBeVisible();
    await expect(main).not.toBeVisible();
    await expect(browser.locator("[data-ide-workspace]")).toBeVisible();
    await sideEditor.fill("separate draft");
    const editor = browser.locator("[data-ide-workspace] .cm-content");
    await editor.click();
    await browser.keyboard.press("Control+a");
    await browser.keyboard.press("Control+l");
    await expect(sideEditor).toContainText("A selected line");
    await expect(sideEditor).toContainText("separate draft");
    await expect(browser.locator("[data-right-panel-tab-list] [data-active-tab]")).toHaveCount(1);
    await app.screenshot("side-ide");
    await conversation.tap();
    await expect(main).toContainText("unsent parent draft");
    await expect(side).not.toBeVisible();

    const sideTab = browser.locator("[data-right-panel-tab-list] [data-active-tab]");
    await sideTab.tap();
    await expect(sideEditor).toContainText("separate draft");
    await hide.tap();
    await expect(side).not.toBeVisible();
    await expect(main).not.toBeVisible();

    await hide.tap();
    await expect(sideEditor).toContainText("separate draft");
    await toggle.tap();
    await expect(main).toContainText("unsent parent draft");
    await expect(sideEditor).toContainText("separate draft");

    await toggle.tap();
    await side.getByRole("button", "Close side chat", { exact: true }).tap();
    await expect(main).toContainText("unsent parent draft");
    await editor.click();
    await browser.keyboard.press("Control+a");
    await browser.keyboard.press("Control+l");
    await expect(main).toContainText("A selected line");
    await expect(side).not.toBeVisible();
    await editor.click();
    await browser.keyboard.press("Control+a");
    await browser.evaluate(() => {
      const el = document.querySelector("[data-ide-workspace] .cm-content")!;
      const box = el.getBoundingClientRect();
      return el.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: box.left + 20,
          clientY: box.top + 8,
          button: 2,
        }),
      );
    });
    await screen.getByRole("menuitem", "Ask in side chat", { exact: true }).tap();
    await expect(sideEditor).toContainText("A selected line");
    await expect(browser.locator("[data-right-panel-tab-list] [data-active-tab]")).toHaveCount(1);
    await expect(sideEditor).not.toContainText("unsent parent draft");
    await expect(browser.locator("[data-side-chat-pane] [data-message-role=user]")).toHaveCount(0);
    await sideEditor.fill("Review a hidden side chat");
    await browser.locator("[data-new-ide-conversation]").tap();
    await expect(browser.locator("[data-ide-conversations-trigger]")).toContainText("+1");
    await screen.getByRole("button", "Open conversations", { exact: true }).tap();
    await expect(browser.locator("[data-pick-conversation]")).toHaveCount(3);
    await browser
      .locator("[data-pick-conversation]")
      .filter({ hasText: "Side chat · Main work" })
      .tap();
    await expect(sideEditor).toContainText("Review a hidden side chat");
    // A tool can own the shared panel while the selected chat stays visible in the IDE.
    await screen.getByRole("button", "Open editors", { exact: true }).tap();
    await screen.getByRole("menuitem", /^Diff/).tap();
    await expect(browser.locator("[data-ide-tool]")).toBeVisible();
    await sideEditor.fill("Draft before closing the window");
    await browser.reload();
    await expect(sideEditor).toContainText("Draft before closing the window");
    await side.getByRole("button", "Close side chat", { exact: true }).tap();
    await expect(side).not.toBeVisible();
    await browser.reload();
    await expect(main).toContainText("unsent parent draft");
    await expect(side).toHaveCount(0);
    await expect(browser.locator("[data-ide-conversations-trigger]")).toHaveAttribute(
      "data-hidden-count",
      "0",
    );
  },
);

test(
  "A side chat retains its transcript and draft after the parent tab closes",
  WEB,
  async ({ t3, browser, screen }) => {
    const project = await t3.project("demo");
    const parent = await t3.thread({ project, title: "Parent task", messages: ["start"] });
    await t3.open(parent);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    const picker = screen.getByRole("button", "Open conversations", { exact: true });
    await picker.tap();
    await screen.getByRole("button", "New side chat", { exact: true }).tap();
    const side = browser.locator("[data-side-chat-pane]");
    const editor = browser.locator('[data-side-chat-pane] [data-testid="composer-editor"]');
    const message = "Investigate remote checkout";
    const sent = browser
      .locator("[data-side-chat-pane] [data-user-message-bubble]")
      .filter({ hasText: message });
    await editor.fill(message);
    await editor.press("Enter");
    await expect(sent).toHaveCount(1);
    await editor.fill("Follow up without sending");
    await browser.locator("[data-new-ide-conversation]").tap();
    await browser.locator('[data-testid="composer-editor"]').fill("Other topic");
    await picker.tap();
    const owner = browser
      .locator("[data-ide-conversation-row]")
      .filter({ hasText: /^Parent task$/ });
    await owner.getByRole("button", "Conversation actions", { exact: true }).tap();
    await screen.getByRole("menuitem", "Close", { exact: true }).tap();
    await expect(owner).toHaveCount(0);
    await browser.reload();
    await picker.tap();
    await browser
      .locator("[data-pick-conversation]")
      .filter({ hasText: "Side chat · Parent task" })
      .tap();
    await expect(sent).toHaveCount(1);
    await expect(editor).toContainText("Follow up without sending");
    await side.getByRole("button", "Close side chat", { exact: true }).tap();
    await expect(side).not.toBeVisible();
    await browser.reload();
    await picker.tap();
    await expect(
      browser.locator("[data-pick-conversation]").filter({ hasText: "Side chat · Parent task" }),
    ).toHaveCount(0);
    await screen.getByRole("button", "History", { exact: true }).tap();
    await browser
      .locator("[data-pick-conversation]")
      .filter({ hasText: "Side chat · Parent task" })
      .tap();
    await expect(sent).toHaveCount(1);
  },
);
