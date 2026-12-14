/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB } from "./t3.ts";

test(
  "An offline draft stays unsent until its author confirms after reconnect",
  WEB,
  async ({ t3, browser, screen, app }) => {
    const project = await t3.project("draft-recovery");
    const thread = await t3.thread({ project, title: "Connection test", messages: ["Start"] });
    await browser.addInitScript(() => {
      const sockets = new Set<WebSocket>();
      let disconnected = false;
      Object.defineProperty(navigator, "onLine", { get: () => !disconnected, configurable: true });
      const Socket = window.WebSocket;
      window.WebSocket = class extends Socket {
        constructor(...args: ConstructorParameters<typeof WebSocket>) {
          super(...args);
          if (!new URL(this.url).pathname.includes("/ws")) return;
          sockets.add(this);
          this.addEventListener("close", () => sockets.delete(this));
          if (disconnected) this.close();
        }
      };
      window.addEventListener("pause-test-connection", () => {
        disconnected = true;
        window.dispatchEvent(new Event("offline"));
        for (const socket of sockets) socket.close();
      });
      window.addEventListener("resume-test-connection", () => {
        disconnected = false;
        window.dispatchEvent(new Event("online"));
      });
    });
    await t3.open(thread);
    await screen.getByText("first fixture turn complete", { exact: false }).waitFor();
    const composer = browser.locator('[data-testid="composer-editor"]');
    const draft = "Message written while offline";
    await browser.evaluate(() => window.dispatchEvent(new Event("pause-test-connection")));
    await composer.fill(draft);
    await expect(browser.locator("[data-offline-draft]")).toContainText("Offline");
    await browser.evaluate(() => window.dispatchEvent(new Event("resume-test-connection")));
    const submit = screen.getByRole("button", "Send saved draft", { exact: true });
    await expect(submit).toBeEnabled();
    const sent = browser.locator("[data-message-role=user]").filter({ hasText: draft });
    await expect(sent).toHaveCount(0);
    await expect(composer).toContainText(draft);
    await app.screenshot("draft-after-reconnect");
    await submit.tap();
    await expect(sent).toHaveCount(1);
    await expect(submit).not.toBeVisible();
  },
);
