import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "IDE follows an agent edit and can review it without touching unrelated lines",
  WEB,
  async ({ t3, app, browser, screen }) => {
    // Replay emits a recorded tool result. Stage its postimage as an actual provider would.
    const before = "export function sum(a: number, b: number) {\n  return a + b;\n}\n";
    const after =
      before +
      "\nexport function clamp(value: number, min: number, max: number) {\n  return Math.min(Math.max(value, min), max);\n}\n";
    await t3.project("demo", { "src/math.ts": after + "// local work\n", "package.json": "{}\n" });
    await t3.open();
    await screen.getByRole("button", "Toggle IDE mode", { exact: true }).tap();
    const activity = screen.getByRole("button", "Agent activity", { exact: true });
    await activity.tap();
    await expect(screen.getByRole("button", "Edits only", { exact: true })).toBeVisible();
    await browser.keyboard.press("Escape");
    const composer = browser.locator('[data-testid="composer-editor"]');
    await composer.fill("Show the change");
    await composer.press("Enter");
    await screen.getByText("This turn is a replay.", { exact: false }).waitFor();
    const file = browser.locator("[data-ide-workspace] .cm-content");
    await expect(file).toContainText("function clamp");
    await activity.tap();
    await expect(browser.locator("[data-ide-agent-summary]")).toContainText("src/math.ts");
    await app.screenshot("agent-run-summary");
    await browser.keyboard.press("Escape");
    await expect(browser.locator("[data-ide-agent-summary]")).not.toBeVisible();
    await expect(browser.locator("[data-ide-review]")).toBeVisible();
    await app.screenshot("inline-review");
    await screen.getByRole("button", "Explain", { exact: true }).tap();
    await expect(composer).toContainText("src/math.ts");
    await screen.getByRole("button", "Reject", { exact: true }).tap();
    await expect(file).not.toContainText("function clamp");
    await expect(file).toContainText("// local work");
    await expect(file).toContainText("function sum");
  },
);
