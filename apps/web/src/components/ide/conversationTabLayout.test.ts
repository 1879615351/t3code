import { describe, expect, it } from "vite-plus/test";
import {
  conversationCapacity,
  hiddenConversationStatus,
  visibleConversations,
  type ConversationStatus,
} from "./conversationTabLayout";

describe("IDE conversation overflow", () => {
  const tab = (key: string, status?: ConversationStatus) => ({ key, status });
  const tabs = [
    tab("pin"),
    tab("old", "failed"),
    tab("main", "running"),
    tab("side", "pending"),
    tab("new"),
  ];
  const choose = (count: number, split?: string) =>
    visibleConversations(tabs, count, "new", split, (t) => t.key === "pin", [
      "new",
      "closed",
      "side",
      "main",
    ]);
  it("keeps the focused pane, then the split, pinned and recent tabs in their arranged order", () => {
    expect(choose(1, "main").map((t) => t.key)).toEqual(["new"]);
    expect(choose(2, "main").map((t) => t.key)).toEqual(["main", "new"]);
    expect(choose(3, "main").map((t) => t.key)).toEqual(["pin", "main", "new"]);
    expect(choose(3).map((t) => t.key)).toEqual(["pin", "side", "new"]);
    expect(choose(5)).toBe(tabs);
  });
  it("counts available space after native window controls and the chat actions", () => {
    expect([320, 360, 420, 480, 600, 720].map((w) => conversationCapacity(w, w - 130))).toEqual([
      1, 2, 2, 3, 4, 5,
    ]);
    expect(conversationCapacity(420, 170)).toBe(1);
  });
  it("surfaces hidden requests before failures and progress, ignoring visible states", () => {
    expect(hiddenConversationStatus(tabs, choose(2))).toBe("pending");
    expect(hiddenConversationStatus(tabs, choose(3))).toBe("failed");
    expect(
      hiddenConversationStatus(
        tabs,
        tabs.filter((t) => t.key !== "main"),
      ),
    ).toBe("running");
    expect(hiddenConversationStatus(tabs, tabs)).toBeUndefined();
  });
});
