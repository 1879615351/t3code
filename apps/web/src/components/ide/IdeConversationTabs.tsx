import { useAtomValue } from "@effect/atom-react";
import { scopedProjectKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { type ScopedProjectRef, type ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { MessageSquareText, MessagesSquare, Pin, Plus, SquarePen } from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { observeResize } from "~/lib/observeResize";
import { Button } from "~/components/ui/button";
import { PanelTabCloseButton } from "~/components/ui/panel-tab-close-button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { composerDraftHasUserContent, DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { useLocalStorage, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import {
  type RightPanelSurface,
  useRightPanelStore,
  selectThreadRightPanelState,
} from "~/rightPanelStore";
import { useQuietThreadShells } from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";
import { buildThreadRouteParams } from "~/threadRoutes";

import {
  IdeConversationPicker,
  ConversationRename,
  ConversationDot,
  conversationTitle,
  draftPreview,
  type Conversation,
  type TabActions,
  type ChatSurface,
} from "./IdeConversationPicker";
import {
  conversationCapacity,
  visibleConversations,
  hiddenConversationStatus,
} from "./conversationTabLayout";
const RecentKeys = Schema.Array(Schema.String);
const TabIds = Schema.Array(ThreadId);
const NO_TABS: readonly ThreadId[] = [];
const TabSettings = Schema.Record(
  Schema.String,
  Schema.Struct({
    pinned: Schema.optional(Schema.Boolean),
    name: Schema.optional(Schema.String),
    order: Schema.optional(Schema.Number),
  }),
);
const EMPTY_SETTINGS: typeof TabSettings.Type = {};
type Props = {
  readonly project: ScopedProjectRef;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly active: RightPanelSurface | null;
  readonly surfaces: readonly ChatSurface[];
  readonly onActivate: () => void;
  readonly onSelect: (surface: RightPanelSurface) => void;
  readonly onCloseBackgroundChat: (
    owner: ScopedThreadRef,
    surface: Extract<ChatSurface, { kind: "thread" }>,
  ) => void;
  readonly onClose: (surface: RightPanelSurface) => void;
  readonly onNew: (() => void) | undefined;
  readonly onSideChat: (() => void) | undefined;
  readonly sideChatDisabledReason: string | null;
  readonly split: ThreadId | null;
  readonly secondary: boolean;
  readonly onSplit: (id: ThreadId | null) => void;
  readonly onFocus: (secondary: boolean) => void;
};

function ConversationTab(props: {
  readonly tab: Conversation;
  readonly actions: TabActions;
  readonly active: boolean;
  readonly visible: boolean;
  readonly onMove: (id: string) => void;
}) {
  const gt = useGT();
  const { draftId, surface, status, key, pinned } = props.tab;
  const { actions } = props;
  const [rename, setRename] = useState<string | null>(null);
  const preview = useComposerDraftStore((state) =>
    draftId ? draftPreview(state.draftsByThreadKey[draftId]?.prompt) : undefined,
  );
  const label = conversationTitle(props.tab, preview);
  const Icon = pinned ? Pin : surface ? MessagesSquare : draftId ? SquarePen : MessageSquareText;
  const dragType = "application/x-t3-chat-tab";
  const tooltip = props.tab.parentTitle ? `${props.tab.parentTitle} › ${label}` : label;
  return (
    <div
      className={cn(
        "group/tab flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs [-webkit-app-region:no-drag]",
        props.active
          ? "flex-[1.35] bg-accent font-medium text-foreground"
          : props.visible
            ? "flex-1 bg-muted text-foreground"
            : "flex-1 text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
      draggable={rename === null}
      onDragStart={(e) => {
        e.dataTransfer.setData(dragType, key);
        e.dataTransfer.effectAllowed = "move";
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(dragType)) e.preventDefault();
      }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(dragType);
        if (id) {
          e.preventDefault();
          props.onMove(id);
        }
      }}
      onContextMenu={async (e) => {
        e.preventDefault();
        const choice = await readLocalApi()?.contextMenu.show(
          [
            { id: "pin", label: pinned ? gt`Unpin` : gt`Pin` },
            { id: "rename", label: gt`Rename` },
            ...(actions.split ? [{ id: "split", label: gt`Split right` }] : []),
            ...(actions.close ? [{ id: "close", label: gt`Close` }] : []),
          ],
          { x: e.clientX, y: e.clientY },
          contextMenuSourceOf(e),
        );
        if (choice === "pin") actions.pin();
        if (choice === "rename") setRename(label);
        if (choice === "split") actions.split?.();
        if (choice === "close") actions.close?.();
      }}
      onAuxClick={(e) => {
        if (e.button === 1 && !pinned) actions.close?.();
      }}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
    >
      {actions.close && !pinned ? (
        <PanelTabCloseButton label={gt`Close ${{ title: label }}`} onClick={actions.close}>
          <Icon className="size-3" />
        </PanelTabCloseButton>
      ) : (
        <Icon className="size-3 shrink-0" />
      )}
      {rename !== null ? (
        <ConversationRename
          name={rename}
          onFinish={(value) => {
            if (value !== undefined) actions.rename(value);
            setRename(null);
          }}
        />
      ) : (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              data-conversation-tab={surface ? undefined : props.tab.id}
              data-active-tab={surface ? props.active : undefined}
              aria-pressed={props.active}
              onClick={actions.activate}
              className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1"
            />
          }
          label={tooltip}
          side="bottom"
        >
          <span className="truncate" dir="auto">
            {label}
          </span>
          <ConversationDot status={status} />
        </SharedTooltipTrigger>
      )}
    </div>
  );
}

export function IdeConversationTabs(props: Props) {
  const gt = useGT();
  const { project, threadId } = props;
  const key = `t3code:ide-conversations:${scopedProjectKey(project)}`;
  const [saved, setSaved] = useLocalStorage(key, NO_TABS, TabIds);
  const [settings, setSettings] = useLocalStorage(key + ":settings", EMPTY_SETTINGS, TabSettings);
  const navigate = useNavigate();
  const [slots, setSlots] = useState(1);
  const observeLane = (node: HTMLDivElement | null) => {
    if (!node) return;
    const dock = node.closest<HTMLElement>("[data-ide-chat-dock]") ?? node;
    const measure = () => setSlots(conversationCapacity(dock.offsetWidth, node.clientWidth));
    measure();
    return observeResize([node, dock], measure);
  };
  const shells = useQuietThreadShells();
  const host = scopeThreadRef(project.environmentId, threadId);
  const sides = useAtomValue(environmentThreadShells.sideChatsAtom(host));
  const drafts = useComposerDraftStore((state) => state.draftThreadsByThreadKey);
  // App startup may briefly visit a blank project draft before the saved route.
  // Explicit IDE tabs are retained even while empty, including across a restart.
  const draftKeys = useComposerDraftStore(
    useShallow((state) =>
      Object.keys(state.draftThreadsByThreadKey).filter((id) => {
        const draft = state.draftThreadsByThreadKey[id]!;
        if (
          draft.environmentId !== project.environmentId ||
          draft.projectId !== project.projectId ||
          draft.promotedTo
        )
          return false;
        return (
          draft.threadId === threadId ||
          draft.environmentSelection === "manual" ||
          draft.workspaceExplicit ||
          draft.group !== undefined ||
          settings[draft.threadId]?.pinned ||
          settings[draft.threadId]?.name ||
          composerDraftHasUserContent(state.draftsByThreadKey[id])
        );
      }),
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remember routes opened through the sidebar or a new thread, using the same id across draft promotion
  useEffect(() => {
    writeLocalStorageValue(
      key,
      (ids) => (ids.includes(threadId) ? ids : [...ids, threadId]),
      NO_TABS,
      TabIds,
    );
  }, [key, threadId]);
  const recentKey = key + ":recent";
  const [recent] = useLocalStorage<readonly string[], readonly string[]>(
    recentKey,
    NO_TABS,
    RecentKeys,
  );
  const available = new Map<ThreadId, Conversation>();
  for (const id of draftKeys) {
    const draft = drafts[id]!;
    available.set(draft.threadId, {
      id: draft.threadId,
      key: draft.threadId,
      draftId: DraftId.make(id),
      title: gt`New thread`,
    });
  }
  const byId = new Map<ThreadId, (typeof shells)[number]>();
  const owners = new Set<ThreadId>();
  const status = (shell: (typeof shells)[number] | undefined) =>
    shell?.hasPendingApprovals || shell?.hasPendingUserInput || shell?.pendingSubagentRequest
      ? "pending"
      : shell && threadRuntimeIsActive(shell.runtime)
        ? "running"
        : shell?.latestRun?.status === "failed"
          ? "failed"
          : undefined;
  for (const shell of shells) {
    if (
      shell.environmentId !== project.environmentId ||
      shell.projectId !== project.projectId ||
      shell.archivedAt ||
      shell.deletedAt
    )
      continue;
    byId.set(shell.id, shell);
    if (
      shell.lineage.sideChat &&
      shell.lineage.parentThreadId &&
      shell.lineage.parentThreadId !== threadId
    )
      owners.add(shell.lineage.parentThreadId);
    if (!shell.lineage.sideChat && shell.lineage.relationshipToParent !== "subagent")
      available.set(shell.id, {
        id: shell.id,
        key: shell.id,
        title: shell.title || gt`Conversation`,
        draftId: null,
        status: status(shell),
      });
  }
  if (!available.has(threadId))
    available.set(threadId, { id: threadId, key: threadId, title: props.title, draftId: null });
  const main = [...new Set(saved).add(threadId)].flatMap((id) => available.get(id) ?? []);
  const describe = (tab: Conversation): Conversation => {
    const setting = settings[tab.key];
    return {
      ...tab,
      ...(setting?.name ? { alias: setting.name } : {}),
      pinned: setting?.pinned === true,
    };
  };
  const mainTabs = main.map((tab, index) => describe({ ...tab, position: index + 1 }));
  const tabs = [...mainTabs];
  const addChat = (surface: ChatSurface, parent: Conversation) => {
    const shell =
      surface.kind === "thread"
        ? (byId.get(surface.threadId) ?? sides.find((s) => s.id === surface.threadId))
        : undefined;
    tabs.push(
      describe({
        key: surface.id,
        id: surface.threadId,
        draftId: null,
        surface,
        parentId: parent.id,
        parentTitle: parent.alias || parent.title,
        title:
          surface.kind === "linked-thread"
            ? surface.title || surface.label
            : shell?.title || gt`Side chat`,
        status: status(shell),
      }),
    );
  };
  const current = mainTabs.find((t) => t.id === threadId)!;
  for (const surface of props.surfaces) addChat(surface, current);
  const open = new Set(tabs.map((tab) => tab.key));
  // Closing a parent's IDE tab doesn't close the side conversations it owns.
  const parentIds = [...owners];
  const parents = useRightPanelStore(
    useShallow((state) =>
      parentIds.map(
        (id) =>
          selectThreadRightPanelState(state.byThreadKey, scopeThreadRef(project.environmentId, id))
            .surfaces,
      ),
    ),
  );
  for (const [i, surfaces] of parents.entries()) {
    const parent = available.get(parentIds[i]!);
    if (!parent) continue;
    const owner = describe(parent);
    for (const surface of surfaces) {
      if (surface.kind !== "thread" || open.has(surface.id)) continue;
      const child = byId.get(surface.threadId);
      if (!child?.lineage.sideChat || child.lineage.parentThreadId !== owner.id) continue;
      open.add(surface.id);
      addChat(surface, owner);
    }
  }
  tabs.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (settings[a.key]?.order ?? Infinity) - (settings[b.key]?.order ?? Infinity),
  );
  const primary = props.active?.id ?? threadId;
  const secondary = props.split
    ? tabs.find((tab) => tab.id === props.split && tab.surface?.kind !== "linked-thread")?.key
    : undefined;
  const activeKey = props.secondary && secondary ? secondary : primary;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep recent conversation keys across route changes without reordering the strip
  useEffect(() => {
    writeLocalStorageValue<readonly string[], readonly string[]>(
      recentKey,
      (keys) =>
        keys[0] === activeKey
          ? keys
          : [activeKey, ...keys.filter((k) => k !== activeKey)].slice(0, 64),
      NO_TABS,
      RecentKeys,
    );
  }, [activeKey, recentKey]);
  const visible = visibleConversations(
    tabs,
    slots,
    activeKey,
    activeKey === primary ? secondary : primary,
    (t) => !!t.pinned,
    recent,
  );
  const selectedSide =
    props.active?.kind === "thread" ? tabs.find((t) => t.key === primary) : undefined;
  const canSplit = (t: Conversation) =>
    t.id !== threadId &&
    t.surface?.kind !== "linked-thread" &&
    (!t.parentId || t.parentId === threadId);
  const splitCandidate = selectedSide ?? tabs.find((t) => t.key !== primary && canSplit(t));
  const split = (tab: Conversation) => {
    if (tab === selectedSide) props.onActivate();
    props.onSplit(tab.id);
  };
  const activate = async (tab: Conversation, route = false) => {
    if (!route && tab.key === secondary) {
      props.onFocus(true);
      return;
    }
    if (tab.surface && tab.parentId === threadId) {
      props.onFocus(false);
      props.onSelect(tab.surface);
      return;
    }
    const ref = scopeThreadRef(project.environmentId, tab.parentId ?? tab.id);
    const panel = useRightPanelStore.getState();
    if (tab.surface) {
      panel.activateSurface(ref, tab.surface.id);
    } else if (tab.parentId) {
      panel.openThread(ref, tab.id);
      return;
    } else if (tab.id === threadId) {
      props.onActivate();
      return;
    } else panel.selectIdeParent(ref);
    if (tab.draftId) await navigate({ to: "/draft/$draftId", params: { draftId: tab.draftId } });
    else await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
  const close = async (tab: Conversation) => {
    if (tab.key === secondary) props.onSplit(null);
    if (tab.surface) {
      if (tab.surface.kind === "thread" && tab.parentId && tab.parentId !== threadId) {
        props.onCloseBackgroundChat(
          scopeThreadRef(project.environmentId, tab.parentId),
          tab.surface,
        );
      } else props.onClose(tab.surface);
      return;
    }
    if (tab.id === threadId) {
      const others = tabs.filter((t) => !t.surface);
      const i = others.indexOf(tab);
      const neighbor = others[i + 1] ?? others[i - 1];
      if (!neighbor) return;
      await activate(neighbor, true);
    }
    setSaved((ids) => ids.filter((id) => id !== tab.id));
  };
  const actions = (tab: Conversation): TabActions => {
    const candidate = tab.key === primary || tab.id === threadId ? splitCandidate : tab;
    const update = (patch: (typeof TabSettings.Type)[string]) =>
      setSettings((prev) => ({ ...prev, [tab.key]: { ...prev[tab.key], ...patch } }));
    return {
      activate: () => void activate(tab),
      close: tab.surface || main.length > 1 ? () => void close(tab) : undefined,
      pin: () => update({ pinned: !tab.pinned }),
      rename: (name) => update({ name }),
      split:
        candidate && canSplit(candidate) && candidate.key !== secondary
          ? () => split(candidate)
          : undefined,
    };
  };
  const move = (id: string, tab: Conversation) => {
    const from = tabs.findIndex((t) => t.key === id);
    const to = tabs.indexOf(tab);
    if (from < 0 || from === to || tabs[from]?.pinned !== tab.pinned) return;
    const moved = [...tabs];
    moved.splice(to, 0, ...moved.splice(from, 1));
    setSettings((prev) => ({
      ...prev,
      ...Object.fromEntries(moved.map((t, order) => [t.key, { ...prev[t.key], order }])),
    }));
  };
  const history = () => [
    ...[...available.values()].filter((tab) => !open.has(tab.key)).map(describe),
    ...sides
      .filter((side) => !open.has(`thread:${side.id}`))
      .map((side) =>
        describe({
          key: `thread:${side.id}`,
          id: side.id,
          draftId: null,
          parentId: threadId,
          parentTitle: current.alias || current.title,
          title: side.title || gt`Side chat`,
          status: status(side),
        }),
      ),
  ];
  return (
    <>
      <div
        ref={observeLane}
        className="flex h-full min-w-0 flex-1 items-center gap-1 [-webkit-app-region:no-drag]"
        data-right-panel-tab-list
      >
        {visible.map((tab) => (
          <ConversationTab
            key={tab.key}
            tab={tab}
            actions={actions(tab)}
            active={tab.key === activeKey}
            visible={tab.key === primary || tab.key === secondary}
            onMove={(id) => move(id, tab)}
          />
        ))}
      </div>
      <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
        <IdeConversationPicker
          tabs={tabs}
          history={history}
          activeKey={activeKey}
          actions={actions}
          recent={recent}
          hiddenCount={tabs.length - visible.length}
          attention={hiddenConversationStatus(tabs, visible)}
          showSideChatAction={!props.active && !props.secondary}
          onSideChat={props.onSideChat}
          disabledReason={props.sideChatDisabledReason}
          onCloseSplit={props.split ? () => props.onSplit(null) : undefined}
        />
        {props.onNew ? (
          <SharedTooltipTrigger
            label={gt`New thread`}
            side="bottom"
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                data-new-ide-conversation
                aria-label={gt`New thread`}
                onClick={props.onNew}
              />
            }
          >
            <Plus />
          </SharedTooltipTrigger>
        ) : null}
      </div>
    </>
  );
}
