import type { MenuAction } from "@react-native-menu/menu";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "./AppBar.types";

/** Adapts a `MenuAction` tree and its selection handler to `AppBar` menu items. */
export function appBarMenuItemsFromActions(
  actions: ReadonlyArray<MenuAction>,
  onSelect: (id: string) => void,
): AppBarMenuItem[] {
  return actions.map((action, index) => {
    const id = action.id ?? String(index);
    return action.subactions?.length
      ? {
          id,
          title: action.title,
          icon: action.image,
          items: appBarMenuItemsFromActions(action.subactions, onSelect),
        }
      : {
          id,
          title: action.title,
          subtitle: action.subtitle,
          icon: action.image,
          iconColor: action.imageColor,
          selected: action.state === "on",
          disabled: action.attributes?.disabled,
          onPress: () => onSelect(id),
        };
  });
}

/** Adapts `AppBar` menu items to a `Menu`'s actions; `findAppBarMenuItem` resolves a selection. */
export function menuActionsFromAppBarItems(items: ReadonlyArray<AppBarMenuItem>): MenuAction[] {
  return items.flatMap((item): MenuAction[] =>
    "items" in item
      ? item.inline && !item.title
        ? menuActionsFromAppBarItems(item.items)
        : [
            {
              id: item.id,
              title: item.title ?? "",
              image: item.icon,
              displayInline: item.inline,
              subactions: menuActionsFromAppBarItems(item.items),
            },
          ]
      : [
          {
            id: item.id,
            title: item.title,
            subtitle: item.subtitle,
            image: item.icon,
            imageColor: item.iconColor,
            state: item.selected ? "on" : undefined,
            attributes:
              item.disabled || item.destructive
                ? { disabled: item.disabled, destructive: item.destructive }
                : undefined,
          },
        ],
  );
}

export function findAppBarMenuItem(
  items: ReadonlyArray<AppBarMenuItem>,
  id: string,
): Extract<AppBarMenuItem, { readonly onPress: () => void }> | undefined {
  for (const item of items) {
    if ("items" in item) {
      const action = findAppBarMenuItem(item.items, id);
      if (action) return action;
    } else if (item.id === id) {
      return item;
    }
  }
  return undefined;
}

/** Reserve the navigation button and a readable two-line title in the actual detail pane. */
export function threadToolbarSlots(width: number, buttonSize: number, fontScale: number) {
  const titleWidth = 160 * Math.max(1, Math.min(fontScale, 1.6));
  return Math.max(1, Math.floor((width - buttonSize - titleWidth - 20) / buttonSize));
}

export function fitAppBarTools(
  actions: readonly AppBarAction[],
  menus: readonly AppBarMenu[],
  slots: number,
  moreTitle: string,
): { actions: readonly AppBarAction[]; menus: readonly AppBarMenu[] } {
  if (actions.length + menus.length <= slots) return { actions, menus };

  const direct = actions.filter((action) => !action.overflowOnly).slice(0, slots - 1);
  const directMenus = menus.slice(0, Math.max(0, slots - 1 - direct.length));
  const items: AppBarMenuItem[] = [];
  for (const action of actions) {
    if (direct.includes(action)) continue;
    items.push({
      id: "action:" + action.accessibilityLabel,
      title: action.accessibilityLabel,
      icon: typeof action.icon === "string" ? action.icon : action.icon.ios,
      subtitle: action.subtitle,
      disabled: action.disabled || action.loading,
      selected: action.selected,
      destructive: action.destructive,
      onPress: action.onPress,
    });
  }
  for (const menu of menus.slice(directMenus.length)) {
    items.push({
      id: "menu:" + menu.title,
      title: menu.title,
      icon: typeof menu.icon === "string" ? menu.icon : menu.icon.ios,
      items: menu.items,
    });
  }
  return {
    actions: direct,
    menus: [
      ...directMenus,
      { title: moreTitle, icon: "ellipsis", items, separateBackground: false },
    ],
  };
}
