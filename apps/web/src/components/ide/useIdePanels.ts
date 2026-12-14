import { useLayoutEffect, useState } from "react";
import type { ThreadId } from "@t3tools/contracts";
import { useIdeWorkspaceStore } from "~/ideWorkspaceStore";
import { observeResize } from "~/lib/observeResize";
import { type RightPanelSurface, useRightPanelStore } from "~/rightPanelStore";

// The project list and thread inspector can both consume space in a wide window.
// Measure their remaining row, without including either pane's preferred width.
export function useIdeLayout(row: HTMLElement | null) {
  const [layout, setLayout] = useState<"phone" | "compact" | "wide">("wide");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribe to the width of the workspace after sibling panels have been laid out
  useLayoutEffect(() => {
    if (!row) return;
    const measure = () => {
      const width = row.clientWidth;
      if (width > 0) setLayout(width < 640 ? "phone" : width < 960 ? "compact" : "wide");
    };
    measure();
    return observeResize(row, measure);
  }, [row]);
  return layout;
}

export function isChatSurface(surface: RightPanelSurface) {
  return surface.kind === "thread" || surface.kind === "linked-thread";
}

// The shared panel has one active tab. IDE mode remembers each destination independently so
// opening a diff doesn't change the composer and selecting a chat doesn't dismiss the diff.
export function useIdePanels(
  scope: string | null,
  surfaces: readonly RightPanelSurface[],
  active: RightPanelSurface | null,
  compact: boolean,
) {
  const compactChat = useIdeWorkspaceStore((state) => compact && state.compactChat);
  const setCompactChat = useIdeWorkspaceStore((state) => state.setCompactChat);
  const remembered = useRightPanelStore((state) =>
    scope ? state.byThreadKey[scope]?.ideChatId : undefined,
  );
  const initialChat = active && isChatSurface(active) ? active.id : (remembered ?? null);
  const revision = useRightPanelStore((state) =>
    scope ? state.userActionRevisionByThreadKey[scope] : undefined,
  );
  const close = useRightPanelStore((state) =>
    scope ? state.closeRevisionByThreadKey[scope] : undefined,
  );
  const [previous, set] = useState({
    scope,
    revision,
    close,
    observed: active?.id,
    chat: initialChat,
    tool: active && !isChatSurface(active) ? active.id : (null as string | null),
    hidden: false,
    selection: null as { readonly pane: "chat" | "tool" } | null,
    split: null as ThreadId | null,
    secondary: false,
  });
  let state = previous;
  const reset = scope !== previous.scope;
  if (
    reset ||
    previous.observed !== active?.id ||
    previous.revision !== revision ||
    previous.close !== close
  ) {
    const selected =
      reset ||
      (previous.close === close &&
        (previous.observed !== active?.id || previous.revision !== revision));
    const chat = selected && active && isChatSurface(active);
    const tool = selected && active && !isChatSurface(active);
    state = {
      scope,
      revision,
      close,
      observed: active?.id,
      chat: chat
        ? active.id
        : reset
          ? initialChat
          : selected && !active && previous.observed === previous.chat
            ? null
            : previous.chat,
      tool: tool
        ? active.id
        : reset || (selected && !active && previous.observed === previous.tool)
          ? null
          : previous.tool,
      hidden: !reset && !chat && previous.hidden,
      selection:
        !compact || reset || !selected || !active
          ? null
          : { pane: chat ? ("chat" as const) : ("tool" as const) },
      split:
        reset || (chat && active.kind === "thread" && active.threadId === previous.split)
          ? null
          : previous.split,
      secondary: !reset && !chat && previous.secondary,
    };
    set(state);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- route explicit shared-panel selections to their pane, without overriding a subsequent manual switch or route change
  useLayoutEffect(() => {
    if (state.selection) setCompactChat(state.selection.pane === "chat");
  }, [state.selection, setCompactChat]);
  const chat = surfaces.find((s) => s.id === state.chat && isChatSurface(s)) ?? null;
  const tool = surfaces.find((s) => s.id === state.tool && !isChatSurface(s)) ?? null;
  return {
    chat,
    tool,
    hidden: compact ? !compactChat : state.hidden,
    split: state.split,
    secondary: state.secondary,
    reveal: () => {
      if (compact) setCompactChat(true);
      else set((s) => ({ ...s, hidden: false }));
    },
    showWorkspace: () => setCompactChat(false),
    toggle: () =>
      compact ? setCompactChat(!compactChat) : set((s) => ({ ...s, hidden: !s.hidden })),
    showParent: () => {
      if (compact) setCompactChat(true);
      set((s) => ({ ...s, hidden: false, chat: null, secondary: false }));
    },
    showEditor: () => {
      if (compactChat) setCompactChat(false);
      set((s) => (s.tool ? { ...s, tool: null } : s));
    },
    splitRight: (split: ThreadId | null) => set((s) => ({ ...s, split, secondary: !!split })),
    focus: (secondary: boolean) =>
      set((s) => (s.secondary === secondary ? s : { ...s, secondary })),
  };
}
