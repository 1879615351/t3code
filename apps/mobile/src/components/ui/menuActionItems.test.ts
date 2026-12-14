import { describe, expect, it, vi } from "vite-plus/test";

import {
  findAppBarMenuItem,
  fitAppBarTools,
  menuActionsFromAppBarItems,
  threadToolbarSlots,
} from "./menuActionItems";
import type { AppBarAction, AppBarMenu } from "./AppBar.types";

describe("adaptive thread toolbar", () => {
  const files: AppBarAction = { accessibilityLabel: "Files", icon: "folder", onPress: vi.fn() };
  const agents: AppBarAction = {
    accessibilityLabel: "Agents",
    icon: "person.2",
    onPress: vi.fn(),
    selected: true,
  };
  const git: AppBarMenu = {
    title: "Git",
    icon: "folder",
    items: [{ id: "branches", title: "Branches", onPress: vi.fn() }],
  };
  const terminal: AppBarMenu = {
    title: "Terminal",
    icon: "terminal",
    items: [{ id: "new", title: "New terminal", onPress: vi.fn() }],
  };

  it.each([
    [320, 1, 1],
    [375, 1, 3],
    [375, 1.5, 1],
    [844, 1, 4],
    [1024, 1.6, 4],
  ])("fits %i dp at scale %f without losing nested commands", (width, scale, count) => {
    const slots = threadToolbarSlots(width, 48, scale);
    const tools = fitAppBarTools([files, agents], [git, terminal], slots, "More");
    expect(tools.actions.length + tools.menus.length).toBe(count);
    const items = tools.menus.flatMap((menu) => menu.items);
    expect(findAppBarMenuItem(items, "branches")).toBe(git.items[0]);
    expect(findAppBarMenuItem(items, "new")).toBe(terminal.items[0]);
    if (count === 1) {
      expect(findAppBarMenuItem(items, "action:Agents")?.selected).toBe(true);
      expect(findAppBarMenuItem(items, "action:Files")?.onPress).toBe(files.onPress);
      expect(menuActionsFromAppBarItems(items).at(-1)?.subactions?.[0]?.id).toBe("new");
    }
  });

  it("keeps disabled and destructive actions protected inside the overflow menu", () => {
    const tools = fitAppBarTools(
      [{ ...files, destructive: true, loading: true }],
      [git],
      1,
      "More",
    );
    const items = tools.menus[0]!.items;
    expect(menuActionsFromAppBarItems(items)[0]?.attributes).toMatchObject({
      disabled: true,
      destructive: true,
    });
  });
});
