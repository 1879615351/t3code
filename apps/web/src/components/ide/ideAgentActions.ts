import type { LspDiagnosticsEntry, ReviewHistoryCommit } from "@t3tools/contracts";

import { nextFileCommentId } from "~/components/files/fileCommentAnnotations";
import { type ComposerThreadTarget, useComposerDraftStore } from "~/composerDraftStore";
import { useIdeWorkspaceStore } from "~/ideWorkspaceStore";
import {
  buildFileReviewComment,
  formatReviewCommentFence,
  inferReviewCommentFenceLanguage,
} from "~/reviewCommentContext";

import type { IdeEditorSelection } from "./editor/selectionActions";

export function remoteWorkspaceAgentHint(label: string, cwd: string): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- prompt sent to the agent stays in English
  return `[Remote SSH workspace: ${label} at \`${cwd}\`. Use MCP tools \`remote_read_file\`, \`remote_write_file\`, \`remote_list_files\`, \`remote_exec\`, and \`remote_code_intel\` instead of local file/shell tools.]`;
}

function activeRemoteBridgePrefix(): string {
  const bridge = useIdeWorkspaceStore.getState().remoteBridgeOverride;
  return bridge ? `${remoteWorkspaceAgentHint(bridge.label, bridge.cwd)}\n\n` : "";
}

export interface IdeSelectionSource {
  /** The path the agent should read: workspace-relative, or absolute for a host file. */
  readonly path: string;
  /** Set for a past revision, which the agent cannot read from the working tree. */
  readonly ref?: string;
}

const shortSha = (ref: string) => (/^[0-9a-f]{40,64}$/.test(ref) ? ref.slice(0, 8) : ref);

// The agent reads these as plain text in the composer, so they stay in English like other context.
function locationLabel(source: IdeSelectionSource, selection: IdeEditorSelection): string {
  const rangeText =
    selection.startLine === selection.endLine
      ? `${selection.startLine}`
      : `${selection.startLine}-${selection.endLine}`;
  const at = source.ref === undefined ? "" : ` at ${shortSha(source.ref)}`;
  return `[${source.path}:${rangeText}](${source.path}:${selection.startLine})${at}`;
}

/** A side chat draft quoting the selection; the user adds their question below it. */
export function ideSelectionDraft(source: IdeSelectionSource, selection: IdeEditorSelection) {
  return `${activeRemoteBridgePrefix()}${locationLabel(source, selection)}:\n${formatReviewCommentFence(
    inferReviewCommentFenceLanguage(source.path),
    selection.text,
  )}\n\n`;
}

/** Puts the selection in the thread's composer as a code comment, with `instruction` as its text. */
export function addIdeSelectionToComposer(input: {
  readonly target: ComposerThreadTarget;
  readonly source: IdeSelectionSource;
  readonly selection: IdeEditorSelection;
  readonly fileContents: string;
  readonly instruction: string;
}): void {
  const { source, selection } = input;
  const bridge = useIdeWorkspaceStore.getState().remoteBridgeOverride;
  if (bridge) {
    // When chatting with a local agent about a remote SSH file, inline the code fence + remote
    // workspace MCP hint directly into the prompt so the local agent sees the exact lines and knows
    // to use remote_* MCP tools instead of searching its local cwd.
    const store = useComposerDraftStore.getState();
    const existing = store.getComposerDraft(input.target)?.prompt ?? "";
    const hint = remoteWorkspaceAgentHint(bridge.label, bridge.cwd);
    const quote = `${locationLabel(source, selection)}:\n${formatReviewCommentFence(
      inferReviewCommentFenceLanguage(source.path),
      selection.text,
    )}${input.instruction.trim() ? `\n\n${input.instruction.trim()}` : ""}`;
    const prefix = existing.includes("[Remote SSH workspace:") ? "" : `${hint}\n\n`;
    const nextPrompt = existing ? `${prefix}${existing}\n\n${quote}\n\n` : `${prefix}${quote}\n\n`;
    store.setPrompt(input.target, nextPrompt);
    return;
  }
  useComposerDraftStore.getState().addReviewComment(
    input.target,
    buildFileReviewComment({
      id: nextFileCommentId(),
      filePath: source.ref === undefined ? source.path : `${source.path}@${shortSha(source.ref)}`,
      startLine: selection.startLine,
      endLine: selection.endLine,
      text: input.instruction,
      contents: input.fileContents,
    }),
  );
}

/** A side chat draft that asks the agent to explain a commit it can inspect with git. */
export function ideExplainCommitDraft(
  commit: ReviewHistoryCommit,
  files: ReadonlyArray<string>,
): string {
  const shown = files.slice(0, 40);
  const fileList =
    shown.length === 0
      ? ""
      : `\nChanged files:\n${shown.map((file) => `- ${file}`).join("\n")}${
          files.length > shown.length ? `\n- … and ${files.length - shown.length} more` : ""
        }\n`;
  const body = commit.body?.trim() ? `\n\n${commit.body.trim()}` : "";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- prompt sent to the agent stays in English
  return `Explain commit ${commit.sha.slice(0, 12)} ("${commit.subject}") by ${commit.authorName}: what it changes, why, and anything risky. Run \`git show ${commit.sha.slice(0, 12)}\` for the diff.${body}\n${fileList}\n`;
}

/** A prompt asking the agent to explain a specific git blame line and commit. */
export function ideExplainBlameDraft(
  relativePath: string,
  line: number,
  commitSha: string,
  summary: string,
): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- prompt sent to the agent stays in English
  return `Explain commit ${shortSha(commitSha)} ("${summary}") and why it changed \`${relativePath}:${line}\`.\n`;
}

/** A prompt asking the agent to fix LSP diagnostics in a workspace file. */
export function ideFixDiagnosticsDraft(entry: LspDiagnosticsEntry): string {
  const lines = entry.diagnostics.slice(0, 20).map((diag) => {
    const loc = `L${diag.range.start.line + 1}:${diag.range.start.character + 1}`;
    const code = diag.code ? ` (${diag.code})` : "";
    return `- [${diag.severity}] ${loc}${code}: ${diag.message}`;
  });
  // oxlint-disable-next-line t3code/no-untranslated-copy -- prompt sent to the agent stays in English
  return `Fix the following diagnostics in \`${entry.path}\`:\n${lines.join("\n")}\n`;
}
