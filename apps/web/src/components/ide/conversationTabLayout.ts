/** Measure the tab lane after window controls and actions take their space. */
export function conversationCapacity(dockWidth: number, laneWidth: number) {
  // The first tab gets extra room for its title. Each other tab needs a readable
  // label, icon, status and padding, with a 4px gap between tabs.
  const preferred =
    dockWidth < 360 ? 1 : dockWidth < 480 ? 2 : 3 + Math.floor((dockWidth - 480) / 112);
  return Math.min(preferred, Math.max(1, Math.floor((laneWidth - 20) / 100)));
}

export function visibleConversations<T extends { readonly key: string }>(
  tabs: readonly T[],
  capacity: number,
  active: string,
  otherPane: string | undefined,
  pinned: (tab: T) => boolean,
  recent: readonly string[],
) {
  if (tabs.length <= capacity) return tabs;
  const open = new Set(tabs.map((t) => t.key));
  const chosen = new Set<string>();
  const add = (key: string | undefined) => {
    if (key && open.has(key) && chosen.size < capacity) chosen.add(key);
  };
  add(active);
  add(otherPane);
  for (const tab of tabs) if (pinned(tab)) add(tab.key);
  for (const key of recent) add(key);
  for (const tab of tabs) add(tab.key);
  // Priority controls membership, never the order the user arranged by dragging.
  return tabs.filter((t) => chosen.has(t.key));
}

export type ConversationStatus = "pending" | "running" | "failed";
export function hiddenConversationStatus<
  T extends { readonly status?: ConversationStatus | undefined },
>(tabs: readonly T[], visible: readonly T[]): ConversationStatus | undefined {
  if (tabs.length === visible.length) return;
  const shown = new Set(visible);
  const states = new Set(tabs.filter((t) => !shown.has(t)).map((t) => t.status));
  return (["pending", "failed", "running"] as const).find((state) => states.has(state));
}
