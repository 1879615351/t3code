import { use } from "react";
import { useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { FileDiff } from "@pierre/diffs/react";
import { isUserAuthoredReviewComment } from "@t3tools/shared/reviewCommentFormat";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { DiffWorkerPoolProvider } from "../DiffWorkerPoolProvider";
import {
  DIFF_SURFACE_THEME_UNSAFE_CSS,
  getRenderablePatch,
  useDiffThemeName,
  resolveFileDiffPath,
} from "../../lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "../../lib/syntaxHighlighting";
import ChatMarkdown from "../ChatMarkdown";
import type { MarkdownExtensions } from "../../markdown/wordsHast";
import { reviewCommentRangeText, reviewCommentSectionText } from "~/lib/composerContextRecords";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import {
  buildReviewCommentRenderablePatch,
  formatReviewCommentFence,
  type ReviewCommentContext,
} from "../../reviewCommentContext";
import { TimelineRowCtx } from "./timelineRowContext";
import { useRightPanelStore } from "../../rightPanelStore";

const USER_MESSAGE_MARKDOWN: MarkdownExtensions = { userMessage: true, leadingWhitespace: true };

function parseReviewCommentStartLine(comment: ReviewCommentContext): number | undefined {
  const match = /\d+/u.exec(comment.rangeLabel);
  if (match) {
    const parsed = Number.parseInt(match[0], 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return comment.startIndex > 0 ? comment.startIndex : undefined;
}

function stripRevisionSuffix(filePath: string): string {
  return filePath.replace(/@[0-9a-f]{7,64}$/u, "");
}

export default function UserMessageReviewCommentCard({
  comment,
}: {
  comment: ReviewCommentContext;
}) {
  const gt = useGT();
  const m = useMessages();
  const renderedAppearance = useRenderedAppearance();
  const diffThemeName = useDiffThemeName(renderedAppearance);
  const ctx = use(TimelineRowCtx);
  const patch = buildReviewCommentRenderablePatch(comment);
  const renderablePatch = getRenderablePatch(patch, `review-comment:${comment.id}`, undefined, m);
  const displayPath = formatWorkspaceRelativePath(comment.filePath, ctx.workspaceRoot);
  const targetPath = stripRevisionSuffix(comment.filePath);
  const startLine = parseReviewCommentStartLine(comment);
  const canJumpToFile = ctx.threadRef !== null && targetPath.length > 0;

  return (
    <div className="space-y-2 rounded-lg border border-border/70 bg-background/70 p-3">
      <div className="space-y-1">
        {canJumpToFile ? (
          <button
            type="button"
            className="inline-flex max-w-full cursor-pointer items-center gap-1 text-left text-xs font-medium text-foreground hover:text-primary hover:underline"
            aria-label={gt`Jump to ${{ path: displayPath }}`}
            onClick={() => {
              if (!ctx.threadRef) return;
              useRightPanelStore.getState().openFile(ctx.threadRef, targetPath, startLine);
            }}
          >
            <span className="truncate">{displayPath}</span>
            <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" />
          </button>
        ) : (
          <div className="text-xs font-medium text-foreground">{displayPath}</div>
        )}
        <div className="text-2xs text-muted-foreground">
          {reviewCommentSectionText(comment.sectionTitle, m)} ·{" "}
          {reviewCommentRangeText(comment.rangeLabel, m)}
        </div>
      </div>
      {comment.text.length > 0 && (
        <div className="wrap-break-word text-sm">
          <ChatMarkdown
            text={comment.text}
            cwd={ctx.markdownCwd}
            threadRef={ctx.threadRef ?? undefined}
            skills={ctx.skills}
            parseRawHtml={false}
            lineBreaks
            extensions={isUserAuthoredReviewComment(comment) ? USER_MESSAGE_MARKDOWN : undefined}
          />
        </div>
      )}
      {patch.length === 0 && comment.diff.trim().length > 0 && (
        <ChatMarkdown
          text={formatReviewCommentFence(comment.fenceLanguage ?? "diff", comment.diff)}
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          skills={ctx.skills}
          className="text-foreground"
        />
      )}
      {renderablePatch?.kind === "files" && (
        <DiffWorkerPoolProvider>
          {renderablePatch.files.map((fileDiff) => (
            <FileDiff
              key={resolveFileDiffPath(fileDiff)}
              fileDiff={fileDiff}
              options={{
                collapsed: false,
                diffStyle: "unified",
                theme: diffThemeName,
                themeType: renderedAppearance,
                preferredHighlighter: PREFERRED_HIGHLIGHTER,
                unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
              }}
            />
          ))}
        </DiffWorkerPoolProvider>
      )}
      {renderablePatch?.kind === "raw" && (
        <pre className="overflow-x-auto rounded-md bg-muted/40 p-2 text-xs">
          {renderablePatch.text}
        </pre>
      )}
    </div>
  );
}
