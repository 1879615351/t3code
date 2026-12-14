import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "IDE main conversation reveals reasoning summaries and commands after reopening",
  WEB,
  async ({ t3, browser, screen, app }) => {
    const project = await t3.project("demo", {
      "src/math.ts": "export const sum = 1 + 1;\n",
      "package.json": "{}\n",
    });
    const thread = await t3.thread({
      project,
      title: "Main work",
      model: "showcase",
      messages: ["start"],
    });
    await browser.setViewport({ width: 1500, height: 1060 });
    await t3.open(thread);
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    await screen.getByText("This turn is a replay.", { exact: false }).waitFor();
    const primary = browser.locator("[data-ide-chat-dock] [data-chat-column]");
    await expect(primary).toContainText("The user wants a short tour");
    await expect(primary).toContainText("package.json");
    await expect(primary).toContainText("vp test run");
    await expect(primary).toContainText("Thinking and tool calls");
    await expect(browser.locator("[data-ide-workspace]")).toBeVisible();
    await app.screenshot("ide-main-activity");
    await browser.reload();
    await expect(primary).toContainText("The user wants a short tour");
    await expect(primary).toContainText("vp test run");
    await browser.locator("[data-new-ide-conversation]").tap();
    await expect(browser.locator("[data-conversation-tab]")).toHaveCount(2);
    await browser.evaluate(() => {
      const tab = document.querySelector("[data-conversation-tab]")!;
      const box = tab.getBoundingClientRect();
      return tab.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: box.left + 6,
          clientY: box.top + 6,
        }),
      );
    });
    await screen.getByRole("menuitem", "Split right", { exact: true }).tap();
    const split = browser.locator("[data-ide-split]");
    await expect(split).toContainText("The user wants a short tour");
    await expect(split).toContainText("vp test run");
  },
);

test(
  "IDE can reveal work locally when normal chat uses Zen",
  WEB,
  async ({ t3, browser, screen }) => {
    await browser.addInitScript(() => {
      localStorage.setItem(
        "t3code:client-settings:v1",
        JSON.stringify({ toolCallVisibility: "zen" }),
      );
    });
    await t3.project("demo", { "package.json": "{}\n" });
    await browser.setViewport({ width: 1500, height: 1060 });
    await t3.open();
    const toggle = screen.getByRole("button", "Toggle IDE mode", { exact: true });
    await toggle.tap();
    const show = screen.getByRole("button", "Show thinking and tool calls in IDE", { exact: true });
    await show.tap();
    const composer = browser.locator('[data-ide-chat-dock] [data-testid="composer-editor"]');
    await composer.fill("Show me a tour");
    await composer.press("Enter");
    const primary = browser.locator("[data-ide-chat-dock] [data-chat-column]");
    await expect(primary).toContainText("The user wants a short tour");
    await expect(primary).toContainText("package.json");
    await expect(primary).toContainText("This turn is a replay.");
    await expect(primary).toContainText("vp test run");
    await toggle.tap();
    await expect(screen.getByText("This turn is a replay.", { exact: false })).toBeVisible();
    await expect(browser.locator('[data-v2-item-type="command_execution"]')).toHaveCount(0);
  },
);
