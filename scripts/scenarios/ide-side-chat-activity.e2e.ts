import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "IDE shows side chat activity and keeps the parent draft separate",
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
    const main = screen.getByRole("textbox", "Message Main work");
    await main.fill("parent only");
    const picker = screen.getByRole("button", "Open conversations", { exact: true });
    const start = screen.getByRole("button", "New side chat", { exact: true });
    await picker.tap();
    await start.tap();
    const side = browser.locator("[data-side-chat-pane]");
    const editor = browser.locator('[data-side-chat-pane] [data-testid="composer-editor"]');
    await expect(editor).toBeVisible();
    await picker.tap();
    await expect(start).not.toBeVisible();
    await browser.keyboard.press("Escape");
    await editor.fill("Give me a short tour");
    await editor.press("Enter");
    await expect(side).toContainText("This turn is a replay.");
    await app.screenshot("side-chat-activity");
    await expect(side).toContainText("The user wants a short tour");
    await expect(side).toContainText("package.json");
    await side.getByRole("button", "Back to main chat", { exact: true }).tap();
    await expect(main).toContainText("parent only");
    await expect(side).not.toBeVisible();
  },
);
