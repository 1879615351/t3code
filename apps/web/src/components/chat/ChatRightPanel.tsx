import { createPortal } from "react-dom";
import { useGT } from "gt-react";
import type { CSSProperties, ReactNode } from "react";

import { useNativeCaptionInsetRight } from "~/lib/windowControlsOverlay";
import { usePreviewPanelInlineSize } from "../../hooks/usePreviewPanelInlineSize";
import { RESIZABLE_WIDTH_PROPERTY } from "../../hooks/useResizableWidth";
import { RightPanelSheet } from "../RightPanelSheet";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";

type ChatRightPanelProps = Omit<RightPanelTabsProps, "mode" | "inlineSize" | "maximized"> & {
  readonly ide?:
    | {
        readonly bar: ReactNode;
        readonly compact: boolean;
        readonly toolHost: HTMLElement | null;
        readonly split: ReactNode;
        readonly secondary: boolean;
        readonly focus: (secondary: boolean) => void;
      }
    | undefined;
  readonly surfaceContent: ReactNode;
  readonly present: boolean;
  readonly sheet: boolean;
  readonly maximized: boolean;
  readonly workspaceLayoutElement: HTMLElement | null;
  readonly widthStorageKey: string;
  readonly sheetAnimationDurationMs: number;
  readonly onCloseSheet: () => void;
};

/** Keep the parent editor mounted across tab and mode changes so its draft and selection survive. */
export function ChatRightPanel(props: ChatRightPanelProps) {
  const gt = useGT();
  const {
    children: conversation,
    surfaceContent,
    present,
    sheet,
    workspaceLayoutElement,
    widthStorageKey,
    sheetAnimationDurationMs,
    onCloseSheet,
    maximized,
    layoutControls,
    ide,
    ...tabs
  } = props;
  const caption = useNativeCaptionInsetRight();
  const inlineSize = usePreviewPanelInlineSize({
    container: workspaceLayoutElement,
    widthStorageKey: ide?.split ? widthStorageKey + ":split" : widthStorageKey,
    minWidth: ide ? Math.max(320, Math.min(390, 260 + caption)) : undefined,
    siblingMinWidth: ide ? 568 : undefined,
    defaultWidth: ide?.split ? 800 : ide ? Math.max(420, 360 + caption) : undefined,
  });
  const showConversation = !!ide && present;
  const resizable = showConversation && !ide.compact;
  const panel = ide ? (
    ide.toolHost &&
    createPortal(
      <RightPanelTabs {...tabs} editorStrip mode="embedded" open inlineSize={inlineSize}>
        {null}
      </RightPanelTabs>,
      ide.toolHost,
    )
  ) : !present ? null : sheet ? (
    <RightPanelSheet
      animationDurationMs={sheetAnimationDurationMs}
      open={tabs.open === true}
      onClose={onCloseSheet}
    >
      <RightPanelTabs
        {...tabs}
        mode="sheet"
        inlineSize={inlineSize}
        layoutControls={layoutControls}
      >
        {surfaceContent}
      </RightPanelTabs>
    </RightPanelSheet>
  ) : (
    <RightPanelTabs {...tabs} mode="inline" maximized={maximized} inlineSize={inlineSize}>
      {surfaceContent}
    </RightPanelTabs>
  );
  return (
    <div
      data-ide-chat-dock={ide ? "" : undefined}
      className={
        showConversation && ide.compact
          ? "relative flex min-h-0 min-w-0 flex-1 flex-col"
          : showConversation
            ? "relative flex min-h-0 min-w-0 shrink-0 flex-col border-l border-border"
            : ide
              ? "hidden"
              : "contents"
      }
      ref={(host) => (host && resizable ? inlineSize.observeRow(host) : undefined)}
      style={
        resizable
          ? ({
              [RESIZABLE_WIDTH_PROPERTY]: `${inlineSize.width}px`,
              width: `var(${RESIZABLE_WIDTH_PROPERTY})`,
            } as CSSProperties)
          : undefined
      }
    >
      {resizable ? (
        <RightPanelResizeHandle
          handlers={inlineSize.handlers}
          label={gt`Resize chat dock`}
          onDoubleClick={inlineSize.resetWidth}
        />
      ) : null}
      {ide ? (
        <div
          className={
            ide.compact
              ? "flex h-10 min-w-0 shrink-0 items-center gap-1 border-b border-border/60 px-2"
              : "drag-region flex h-[var(--workspace-topbar-height)] min-w-0 shrink-0 items-center gap-1 border-b border-border/60 px-2 wco:pr-(--workspace-native-controls-inset)"
          }
        >
          {ide.bar}
          {layoutControls}
        </div>
      ) : null}
      <div className={ide ? "flex min-h-0 flex-1 @container" : "contents"}>
        <div
          className={
            ide?.split ? "flex min-h-0 min-w-0 flex-1 flex-col @[680px]:flex-row" : "contents"
          }
        >
          <div
            className={ide ? "relative flex min-h-0 min-w-0 flex-1 ide-chat-pane" : "contents"}
            onPointerDownCapture={ide?.split ? () => ide.focus(false) : undefined}
            onFocusCapture={ide?.split ? () => ide.focus(false) : undefined}
          >
            {conversation}
            {ide ? surfaceContent : null}
          </div>
          {ide?.split ? (
            <div
              data-ide-split
              data-focused={ide.secondary}
              className="relative flex min-h-0 min-w-0 flex-1 ide-chat-pane border-t border-border @[680px]:border-t-0 @[680px]:border-l"
              onPointerDownCapture={() => ide.focus(true)}
              onFocusCapture={() => ide.focus(true)}
            >
              {ide.split}
            </div>
          ) : null}
        </div>
      </div>
      {panel}
    </div>
  );
}
