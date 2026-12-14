/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "Narrow IDE chat keeps the focused title visible and finds hidden conversations",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo", { "demo.txt": "a file" });
    const title =
      "Review SSH connection recovery and verify the exact saved draft after a disconnect";
    const thread = await t3.thread({ project, title, messages: ["start"] });
    await browser.setViewport({ width: 1600, height: 900 });
    await t3.open(thread);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    const create = browser.locator("[data-new-ide-conversation]");
    const tabs = browser.locator("[data-conversation-tab]");
    const active = browser.locator('[data-conversation-tab][aria-pressed="true"]');
    const composer = browser.locator('[data-testid="composer-editor"]');
    const pending = "这是一个要保留的超长中文草稿标题，用于验证多标签收纳和窄窗口下的切换";
    for (const label of ["First review", "Second review", "Draft notes", "Remote tests", pending]) {
      await create.tap();
      await expect(composer).not.toContainText("review");
      await composer.fill(label);
      await expect(active).toContainText(label);
    }
    const toggle = screen.getByRole("button", "Open conversations", { exact: true });
    const entries = browser.locator("[data-pick-conversation]");
    const search = screen.getByPlaceholder("Search conversations");
    await expect(tabs).toHaveCount(2);
    await expect(toggle).toContainText("+4");
    await toggle.tap();
    await expect(entries).toHaveCount(6);
    await expect(entries.filter({ hasText: title })).toBeVisible();
    await browser.evaluate(async () => {
      const popup = document
        .querySelector("[data-ide-conversation-picker]")!
        .closest('[data-slot="popover-popup"]')!;
      await Promise.allSettled(popup.getAnimations().map((animation) => animation.finished));
      return null;
    });
    await app.screenshot("all-conversations");
    await search.fill("Draft notes");
    await screen.getByRole("button", "Conversation actions", { exact: true }).tap();
    await screen.getByRole("menuitem", "Pin", { exact: true }).tap();
    await expect(tabs.first()).toContainText("Draft notes");
    await screen.getByRole("button", "Rename", { exact: true }).tap();
    const rename = screen.getByRole("textbox", "Rename", { exact: true });
    await rename.fill("Pinned notes");
    await rename.press("Enter");
    await expect(tabs.first()).toContainText("Pinned notes");
    await search.fill("connection recovery");
    await expect(entries).toHaveCount(1);
    await search.press("Enter");
    await expect(active).toContainText(title);
    await toggle.tap();
    await search.fill("中文草稿");
    await expect(entries).toHaveCount(1);
    await entries.first().tap();
    await expect(composer).toContainText(pending);
    const handle = browser.locator('[data-ide-chat-dock] > [role="separator"]');
    const resize = async (width: number) => {
      const box = (await handle.boundingBox())!;
      const dock = (await browser.locator("[data-ide-chat-dock]").boundingBox())!;
      await browser.mouse.move(box.x + 2, box.y + 160);
      await browser.mouse.down();
      await browser.mouse.move(box.x + 2 + dock.width - width, box.y + 160);
      await browser.mouse.up();
    };
    await resize(320);
    await expect(tabs).toHaveCount(1);
    await expect(active).toContainText(pending);
    await expect(toggle).toContainText("+5");
    await app.screenshot("narrow-conversations");
    const clipped = await browser.evaluate(() => {
      const dock = document.querySelector("[data-ide-chat-dock]")!.getBoundingClientRect();
      const targets = document.querySelectorAll(
        "[data-ide-chat-dock] :is([data-right-panel-tab-list], [data-ide-conversations-trigger], [data-new-ide-conversation], [data-right-panel-toggle], [data-chat-composer-footer] button)",
      );
      return [...targets].some((el) => {
        const rect = el.getBoundingClientRect();
        return (
          rect.width > 0 &&
          getComputedStyle(el).visibility === "visible" &&
          (rect.left < dock.left - 1 || rect.right > dock.right + 1)
        );
      });
    });
    expect(clipped).toBe(false);
    await resize(720);
    await expect(tabs).toHaveCount(5);
    await expect(active).toContainText(pending);
    await app.screenshot("wide-conversations");
    await browser.evaluate(() =>
      document
        .querySelector('[data-ide-chat-dock] > [role="separator"]')!
        .dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
    );
    await expect(tabs).toHaveCount(2);
    await expect(toggle).toContainText("+4");
    expect(Math.round((await browser.locator("[data-ide-chat-dock]").boundingBox())!.width)).toBe(
      420,
    );
  },
);

test(
  "A narrow chat wraps prose and scrolls wide tables and code locally",
  WEB,
  async ({ t3, screen, browser, app }) => {
    const project = await t3.project("wide-content");
    const long = "LongUnbrokenName".repeat(8);
    const message = [
      long,
      "",
      "```ts",
      "const " + long + " = true;",
      "```",
      "",
      "| FirstColumn | SecondColumn | ThirdColumn | FourthColumn |",
      "| --- | --- | --- | --- |",
      "| abc | def | ghi | tail |",
    ].join("\n");
    const thread = await t3.thread({ project, title: "Wide content", messages: [message] });
    await t3.open(thread);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    const dock = browser.locator("[data-ide-chat-dock]");
    const handle = browser.locator('[data-ide-chat-dock] > [role="separator"]');
    const box = (await handle.boundingBox())!;
    await browser.mouse.move(box.x + 2, box.y + 140);
    await browser.mouse.down();
    await browser.mouse.move(box.x + 130, box.y + 140);
    await browser.mouse.up();
    await screen.getByRole("button", /^Agent LongUnbrokenName/).tap();
    await expect(
      browser.locator("[data-ide-chat-dock] .chat-markdown-table-container"),
    ).toBeVisible();
    await expect(browser.locator("[data-ide-chat-dock] .chat-markdown-codeblock")).toBeVisible();
    await expect(
      browser.locator("[data-ide-chat-dock] .chat-markdown-codeblock pre").first(),
    ).toBeVisible();
    const wrap = screen.getByRole("button", "Disable line wrap", { exact: true });
    if (await wrap.isVisible()) await wrap.tap();
    await expect(
      browser.locator('[data-ide-chat-dock] .chat-markdown-codeblock[data-wrap="false"]'),
    ).toBeVisible();
    await app.screenshot("narrow-message");
    expect(Math.round((await dock.boundingBox())!.width)).toBe(320);
    const fits = await browser.evaluate(() => {
      const dock = document.querySelector("[data-ide-chat-dock]")!;
      const markdown = dock.querySelector(".user-message-markdown")!;
      const table = markdown.querySelector<HTMLElement>(
        '.chat-markdown-table-container [data-slot="scroll-area-viewport"]',
      )!;
      const block = markdown.querySelector<HTMLElement>(".chat-markdown-codeblock")!;
      const code = block.querySelector<HTMLElement>("pre")!;
      const inner = [table, code].every((el) => {
        if (el.scrollWidth <= el.clientWidth + 1) return true;
        el.scrollLeft = 20;
        return el.scrollLeft > 0;
      });
      const bounds = dock.getBoundingClientRect();
      return {
        inner,
        overflow: Math.max(0, markdown.scrollWidth - markdown.clientWidth - 1),
        contained: [markdown, table, block].every((el) => {
          const rect = el.getBoundingClientRect();
          return rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1;
        }),
      };
    });
    expect(fits).toEqual({ inner: true, overflow: 0, contained: true });
  },
);
