import type { ThreadId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  Check,
  ChevronDown,
  Columns2,
  History,
  List,
  MessageSquareText,
  MessagesSquare,
  MoreHorizontal,
  Pin,
  Pencil,
  SquarePen,
} from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuTrigger, MenuItem, MenuPopup } from "~/components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import type { RightPanelSurface } from "~/rightPanelStore";
import type { ConversationStatus } from "./conversationTabLayout";

export type ChatSurface = Extract<RightPanelSurface, { kind: "thread" | "linked-thread" }>;
export interface Conversation {
  readonly key: string;
  readonly id: ThreadId;
  readonly title: string;
  readonly draftId: DraftId | null;
  readonly surface?: ChatSurface;
  readonly parentId?: ThreadId;
  readonly parentTitle?: string;
  readonly status?: ConversationStatus | undefined;
  readonly position?: number;
  readonly pinned?: boolean;
  readonly alias?: string;
}
export interface TabActions {
  activate: () => void;
  close: (() => void) | undefined;
  split: (() => void) | undefined;
  pin: () => void;
  rename: (name: string) => void;
}

export function conversationTitle(tab: Conversation, preview: string | undefined) {
  if (tab.alias) return tab.alias;
  if (!tab.draftId) return tab.title;
  return preview || (tab.position ? `${tab.position} · ${tab.title}` : tab.title);
}

export function draftPreview(prompt: string | undefined) {
  return prompt?.trim().slice(0, 240).split("\n", 1)[0];
}

export function ConversationRename({
  name,
  onFinish,
}: {
  name: string;
  onFinish: (value?: string) => void;
}) {
  const gt = useGT();
  const cancelled = useRef(false);
  return (
    <input
      type="text"
      aria-label={gt`Rename`}
      defaultValue={name}
      className="h-6 min-w-0 flex-1 rounded-sm bg-background px-1 text-xs ring-1 ring-ring outline-none"
      ref={(el) => {
        if (el) el.select();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" || event.key === "Enter") {
          event.preventDefault();
          cancelled.current = event.key === "Escape";
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => onFinish(cancelled.current ? undefined : event.currentTarget.value.trim())}
    />
  );
}

export function ConversationDot({ status }: { status: ConversationStatus | undefined }) {
  const gt = useGT();
  if (!status) return null;
  return (
    <span
      role="status"
      aria-label={
        status === "pending" ? gt`Needs input` : status === "failed" ? gt`Failed` : gt`Running`
      }
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        status === "pending" ? "bg-warning" : status === "failed" ? "bg-destructive" : "bg-info",
      )}
    />
  );
}

interface PickerProps {
  readonly tabs: readonly Conversation[];
  readonly history: () => readonly Conversation[];
  readonly hiddenCount: number;
  readonly attention: ConversationStatus | undefined;
  readonly activeKey: string;
  readonly recent: readonly string[];
  readonly actions: (tab: Conversation) => TabActions;
  readonly showSideChatAction: boolean;
  readonly onSideChat: (() => void) | undefined;
  readonly disabledReason: string | null;
  readonly onCloseSplit: (() => void) | undefined;
}

function ConversationList({
  inputRef,
  ...props
}: PickerProps & { dismiss: () => void; inputRef: RefObject<HTMLInputElement | null> }) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const [history, setHistory] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const tabs = history ? props.history() : props.tabs;
  const previews = useComposerDraftStore(
    useShallow((store) =>
      tabs.map((tab) =>
        tab.draftId ? draftPreview(store.draftsByThreadKey[tab.draftId]?.prompt) : undefined,
      ),
    ),
  );
  const query = search.trim().toLocaleLowerCase();
  const ranks = new Map(props.recent.map((key, i) => [key, i]));
  const matches = tabs
    .map((tab, index) => ({ tab, label: conversationTitle(tab, previews[index]) }))
    .filter(
      ({ tab, label }) =>
        !query ||
        [label, tab.title, tab.parentTitle].some((s) => s?.toLocaleLowerCase().includes(query)),
    );
  if (!history)
    matches.sort(
      (a, b) =>
        Number(!!b.tab.pinned) - Number(!!a.tab.pinned) ||
        (ranks.get(a.tab.key) ?? Infinity) - (ranks.get(b.tab.key) ?? Infinity),
    );
  const choose = (tab: Conversation) => {
    props.dismiss();
    props.actions(tab).activate();
  };
  const list = useRef<HTMLDivElement>(null);
  return (
    <div
      className="flex max-h-[min(70dvh,32rem)] min-h-0 flex-col gap-2 text-xs"
      data-ide-conversation-picker
    >
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 font-medium">
          {history ? gt`History` : gt`Open conversations`} · {tabs.length}
        </span>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          aria-pressed={history}
          onClick={() => {
            setHistory(!history);
            setSearch("");
            setRenaming(null);
          }}
        >
          {history ? <List /> : <History />}
          {history ? gt`Open conversations` : gt`History`}
        </Button>
      </div>
      <Input
        ref={inputRef}
        type="search"
        nativeInput
        size="sm"
        aria-label={gt`Search conversations`}
        placeholder={gt`Search conversations`}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && matches[0]) {
            e.preventDefault();
            choose(matches[0].tab);
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            list.current?.querySelector<HTMLButtonElement>("[data-pick-conversation]")?.focus();
          }
        }}
      />
      <div
        ref={list}
        className="min-h-0 overflow-y-auto overscroll-contain"
        key={history ? "history" : "open"}
      >
        {!matches.length ? (
          <div className="p-3 text-center text-muted-foreground">
            <T>No conversations found</T>
          </div>
        ) : null}
        {matches.map(({ tab, label }) => {
          const actions = props.actions(tab);
          const Icon = tab.pinned
            ? Pin
            : tab.surface
              ? MessagesSquare
              : tab.draftId
                ? SquarePen
                : MessageSquareText;
          const active = props.activeKey === tab.key;
          return (
            <div
              key={tab.key}
              className={cn(
                "flex items-center gap-1 rounded-md px-1 hover:bg-accent/60 focus-within:bg-accent/60",
                active && "bg-muted",
              )}
              data-ide-conversation-row
            >
              {renaming === tab.key ? (
                <div className="flex min-w-0 flex-1 px-1 py-2">
                  <ConversationRename
                    name={label}
                    onFinish={(value) => {
                      if (value !== undefined) actions.rename(value);
                      setRenaming(null);
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  data-pick-conversation
                  aria-pressed={active}
                  className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 rounded-sm px-1 py-2 text-left"
                  onClick={() => choose(tab)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                    e.preventDefault();
                    const row = e.currentTarget.closest("[data-ide-conversation-row]");
                    const neighbor =
                      e.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling;
                    neighbor?.querySelector<HTMLButtonElement>("[data-pick-conversation]")?.focus();
                    if (!neighbor && e.key === "ArrowUp")
                      list.current?.parentElement?.querySelector("input")?.focus();
                  }}
                >
                  <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className={cn("block", active && "font-medium")} dir="auto">
                      {label}
                    </span>
                    {tab.parentTitle ? (
                      <span className="mt-0.5 block text-3xs text-muted-foreground">
                        {gt`Side chat`} · {tab.parentTitle}
                      </span>
                    ) : null}
                    {tab.status ? (
                      <span className="mt-0.5 flex items-center gap-1 text-3xs text-muted-foreground">
                        <ConversationDot status={tab.status} />
                        {tab.status === "pending"
                          ? gt`Needs input`
                          : tab.status === "failed"
                            ? gt`Failed`
                            : gt`Running`}
                      </span>
                    ) : null}
                  </span>
                  {active ? <Check className="mt-0.5 size-3.5 shrink-0" /> : null}
                </button>
              )}
              {!history && renaming !== tab.key ? (
                <>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Rename`}
                    onClick={() => setRenaming(tab.key)}
                  >
                    <Pencil />
                  </Button>
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={gt`Conversation actions`}
                        />
                      }
                    >
                      <MoreHorizontal />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem onClick={actions.pin}>{tab.pinned ? gt`Unpin` : gt`Pin`}</MenuItem>
                      {actions.split ? (
                        <MenuItem
                          onClick={() => {
                            props.dismiss();
                            actions.split?.();
                          }}
                        >
                          <T>Split right</T>
                        </MenuItem>
                      ) : null}
                      {actions.close ? (
                        <MenuItem onClick={actions.close}>
                          <T>Close</T>
                        </MenuItem>
                      ) : null}
                    </MenuPopup>
                  </Menu>
                </>
              ) : null}
            </div>
          );
        })}
      </div>
      {props.showSideChatAction || props.onCloseSplit ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-t border-border pt-2">
          {props.showSideChatAction ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={!props.onSideChat}
              aria-description={props.disabledReason ?? undefined}
              onClick={() => {
                props.dismiss();
                props.onSideChat?.();
              }}
            >
              <MessagesSquare />
              <T>New side chat</T>
            </Button>
          ) : null}
          {props.onCloseSplit ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                props.dismiss();
                props.onCloseSplit?.();
              }}
            >
              <Columns2 />
              <T>Close split</T>
            </Button>
          ) : null}
          {props.showSideChatAction && !props.onSideChat && props.disabledReason ? (
            <span className="w-full px-1 text-3xs text-muted-foreground">
              {props.disabledReason}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function IdeConversationPicker(props: PickerProps) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const label = gt`Open conversations`;
  const hidden = props.hiddenCount;
  const hint =
    props.attention === "pending"
      ? gt`Needs input`
      : props.attention === "failed"
        ? gt`Failed`
        : props.attention === "running"
          ? gt`Running`
          : null;
  const description = hint ? `${label} · ${hint}` : label;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <SharedTooltipTrigger
        label={description}
        side="bottom"
        render={<span className="inline-flex" />}
      >
        <PopoverTrigger
          render={
            <button
              type="button"
              aria-label={label}
              aria-description={hidden ? gt`${{ count: hidden }} more conversations` : undefined}
              data-ide-conversations-trigger
              data-hidden-count={hidden}
              className={cn(
                "relative flex h-6 cursor-pointer items-center justify-center gap-0.5 rounded-md text-xs tabular-nums text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-accent",
                hidden ? "bg-muted px-1.5" : "w-6",
              )}
            />
          }
        >
          {hidden ? `+${hidden}` : null}
          <ChevronDown className="size-3.5" />
          {props.attention ? (
            <span className="absolute -top-0.5 -right-0.5 flex rounded-full ring-2 ring-background">
              <ConversationDot status={props.attention} />
            </span>
          ) : null}
        </PopoverTrigger>
      </SharedTooltipTrigger>
      <PopoverPopup
        align="end"
        padding="compact"
        width="lg"
        className="max-w-[calc(100vw-2rem)]"
        initialFocus={inputRef}
      >
        {open ? (
          <ConversationList {...props} inputRef={inputRef} dismiss={() => setOpen(false)} />
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
