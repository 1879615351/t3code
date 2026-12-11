import * as Schema from "effect/Schema";
import { NonBlankString, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const LspLanguageId = Schema.Literals(["cpp", "cuda", "python"]);
export type LspLanguageId = typeof LspLanguageId.Type;

export const LspServerKey = Schema.Literals(["clangd", "basedpyright"]);
export type LspServerKey = typeof LspServerKey.Type;

export const LspServerPhase = Schema.Literals([
  "idle",
  "probing",
  "needs_install",
  "installing",
  "starting",
  "ready",
  "degraded",
  "unavailable",
  "failed",
]);
export type LspServerPhase = typeof LspServerPhase.Type;

export const LspPosition = Schema.Struct({
  line: NonNegativeInt,
  character: NonNegativeInt,
});
export type LspPosition = typeof LspPosition.Type;

export const LspRange = Schema.Struct({
  start: LspPosition,
  end: LspPosition,
});
export type LspRange = typeof LspRange.Type;

export const LspLocation = Schema.Struct({
  /** Workspace-relative path when `external` is false; absolute host path when `external` is true. */
  path: TrimmedNonEmptyString,
  external: Schema.Boolean,
  range: LspRange,
});
export type LspLocation = typeof LspLocation.Type;

export const LspDiagnosticSeverity = Schema.Literals(["error", "warning", "info", "hint"]);
export type LspDiagnosticSeverity = typeof LspDiagnosticSeverity.Type;

export const LspDiagnostic = Schema.Struct({
  range: LspRange,
  severity: LspDiagnosticSeverity,
  source: Schema.optional(TrimmedNonEmptyString),
  code: Schema.optional(TrimmedNonEmptyString),
  message: TrimmedNonEmptyString,
});
export type LspDiagnostic = typeof LspDiagnostic.Type;

export const LspSymbolKind = Schema.Literals([
  "file",
  "module",
  "namespace",
  "class",
  "method",
  "property",
  "field",
  "constructor",
  "enum",
  "interface",
  "function",
  "variable",
  "constant",
  "struct",
  "typeParameter",
  "other",
]);
export type LspSymbolKind = typeof LspSymbolKind.Type;

export const LspDocumentSymbol = Schema.Struct({
  name: TrimmedNonEmptyString,
  detail: Schema.optional(TrimmedNonEmptyString),
  kind: LspSymbolKind,
  depth: NonNegativeInt,
  range: LspRange,
  selectionRange: LspRange,
});
export type LspDocumentSymbol = typeof LspDocumentSymbol.Type;

export const LspInstallStage = Schema.Literals([
  "downloading",
  "verifying",
  "extracting",
  "testing",
]);
export type LspInstallStage = typeof LspInstallStage.Type;

export const LspInstallProgress = Schema.Struct({
  stage: LspInstallStage,
  message: TrimmedNonEmptyString,
});
export type LspInstallProgress = typeof LspInstallProgress.Type;

export const LspDetectedEnvironment = Schema.Struct({
  pythonInterpreter: Schema.optional(TrimmedNonEmptyString),
  compileCommandsDir: Schema.optional(TrimmedNonEmptyString),
  cudaPath: Schema.optional(TrimmedNonEmptyString),
});
export type LspDetectedEnvironment = typeof LspDetectedEnvironment.Type;

export const LspServerStatus = Schema.Struct({
  cwd: NonBlankString,
  serverKey: LspServerKey,
  languages: Schema.Array(LspLanguageId),
  phase: LspServerPhase,
  binaryPath: Schema.optional(TrimmedNonEmptyString),
  version: Schema.optional(TrimmedNonEmptyString),
  installHint: Schema.optional(TrimmedNonEmptyString),
  installProgress: Schema.optional(LspInstallProgress),
  detectedEnvironment: Schema.optional(LspDetectedEnvironment),
  errorMessage: Schema.optional(TrimmedNonEmptyString),
});
export type LspServerStatus = typeof LspServerStatus.Type;

export const LspDiagnosticsEntry = Schema.Struct({
  cwd: NonBlankString,
  path: TrimmedNonEmptyString,
  external: Schema.Boolean,
  diagnostics: Schema.Array(LspDiagnostic),
});
export type LspDiagnosticsEntry = typeof LspDiagnosticsEntry.Type;

export const LspStatusInput = Schema.Struct({
  cwd: NonBlankString,
});
export type LspStatusInput = typeof LspStatusInput.Type;

export const LspStatusResult = Schema.Struct({
  statuses: Schema.Array(LspServerStatus),
});
export type LspStatusResult = typeof LspStatusResult.Type;

export const LspEnsureServerInput = Schema.Struct({
  cwd: NonBlankString,
  languageId: LspLanguageId,
  pythonInterpreter: Schema.optional(TrimmedNonEmptyString),
  compileCommandsDir: Schema.optional(TrimmedNonEmptyString),
});
export type LspEnsureServerInput = typeof LspEnsureServerInput.Type;

export const LspInstallServerInput = Schema.Struct({
  cwd: NonBlankString,
  serverKey: LspServerKey,
  pythonInterpreter: Schema.optional(TrimmedNonEmptyString),
  compileCommandsDir: Schema.optional(TrimmedNonEmptyString),
});
export type LspInstallServerInput = typeof LspInstallServerInput.Type;

export const LspRestartServerInput = Schema.Struct({
  cwd: NonBlankString,
  serverKey: LspServerKey,
  pythonInterpreter: Schema.optional(TrimmedNonEmptyString),
  compileCommandsDir: Schema.optional(TrimmedNonEmptyString),
});
export type LspRestartServerInput = typeof LspRestartServerInput.Type;

export const LspListEnvironmentsInput = Schema.Struct({
  cwd: NonBlankString,
});
export type LspListEnvironmentsInput = typeof LspListEnvironmentsInput.Type;

export const LspPythonEnvironmentCandidate = Schema.Struct({
  path: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
});
export type LspPythonEnvironmentCandidate = typeof LspPythonEnvironmentCandidate.Type;

export const LspListEnvironmentsResult = Schema.Struct({
  pythonInterpreters: Schema.Array(LspPythonEnvironmentCandidate),
  compileCommandsDirs: Schema.Array(TrimmedNonEmptyString),
  cudaPath: Schema.NullOr(TrimmedNonEmptyString),
});
export type LspListEnvironmentsResult = typeof LspListEnvironmentsResult.Type;

export const LspSyncDocumentAction = Schema.Literals(["open", "change", "save", "close"]);
export type LspSyncDocumentAction = typeof LspSyncDocumentAction.Type;

export const LspSyncDocumentInput = Schema.Struct({
  cwd: NonBlankString,
  path: TrimmedNonEmptyString,
  languageId: LspLanguageId,
  action: LspSyncDocumentAction,
  version: NonNegativeInt,
  text: Schema.optional(Schema.String),
});
export type LspSyncDocumentInput = typeof LspSyncDocumentInput.Type;

export const LspPositionRequestInput = Schema.Struct({
  cwd: NonBlankString,
  path: TrimmedNonEmptyString,
  languageId: LspLanguageId,
  position: LspPosition,
});
export type LspPositionRequestInput = typeof LspPositionRequestInput.Type;

export const LspLocationsResult = Schema.Struct({
  locations: Schema.Array(LspLocation),
  truncated: Schema.optional(Schema.Boolean),
});
export type LspLocationsResult = typeof LspLocationsResult.Type;

export const LspHoverResult = Schema.Struct({
  contents: Schema.NullOr(Schema.String),
  range: Schema.optional(LspRange),
});
export type LspHoverResult = typeof LspHoverResult.Type;

export const LspDocumentSymbolsInput = Schema.Struct({
  cwd: NonBlankString,
  path: TrimmedNonEmptyString,
  languageId: LspLanguageId,
});
export type LspDocumentSymbolsInput = typeof LspDocumentSymbolsInput.Type;

export const LspDocumentSymbolsResult = Schema.Struct({
  symbols: Schema.Array(LspDocumentSymbol),
});
export type LspDocumentSymbolsResult = typeof LspDocumentSymbolsResult.Type;

export const LspDiagnosticsInput = Schema.Struct({
  cwd: NonBlankString,
  path: Schema.optional(TrimmedNonEmptyString),
});
export type LspDiagnosticsInput = typeof LspDiagnosticsInput.Type;

export const LspDiagnosticsResult = Schema.Struct({
  entries: Schema.Array(LspDiagnosticsEntry),
});
export type LspDiagnosticsResult = typeof LspDiagnosticsResult.Type;

export const LspCompletionItem = Schema.Struct({
  label: TrimmedNonEmptyString,
  kind: Schema.optional(Schema.String),
  detail: Schema.optional(Schema.String),
  documentation: Schema.optional(Schema.String),
  insertText: Schema.optional(Schema.String),
});
export type LspCompletionItem = typeof LspCompletionItem.Type;

export const LspCompletionResult = Schema.Struct({
  items: Schema.Array(LspCompletionItem),
  isIncomplete: Schema.Boolean,
});
export type LspCompletionResult = typeof LspCompletionResult.Type;

export const LspWorkspaceSymbol = Schema.Struct({
  name: TrimmedNonEmptyString,
  kind: LspSymbolKind,
  containerName: Schema.optional(Schema.String),
  location: LspLocation,
});
export type LspWorkspaceSymbol = typeof LspWorkspaceSymbol.Type;

export const LspWorkspaceSymbolsInput = Schema.Struct({
  cwd: NonBlankString,
  query: Schema.String,
});
export type LspWorkspaceSymbolsInput = typeof LspWorkspaceSymbolsInput.Type;

export const LspWorkspaceSymbolsResult = Schema.Struct({
  symbols: Schema.Array(LspWorkspaceSymbol),
});
export type LspWorkspaceSymbolsResult = typeof LspWorkspaceSymbolsResult.Type;

export const LspSignatureParameter = Schema.Struct({
  label: Schema.String,
});
export type LspSignatureParameter = typeof LspSignatureParameter.Type;

export const LspSignatureHelpResult = Schema.Struct({
  label: Schema.NullOr(Schema.String),
  documentation: Schema.optional(Schema.String),
  activeParameter: Schema.optional(NonNegativeInt),
  parameters: Schema.Array(LspSignatureParameter),
});
export type LspSignatureHelpResult = typeof LspSignatureHelpResult.Type;

export const LspTextEdit = Schema.Struct({
  range: LspRange,
  newText: Schema.String,
});
export type LspTextEdit = typeof LspTextEdit.Type;

export const LspFormatDocumentInput = Schema.Struct({
  cwd: NonBlankString,
  path: TrimmedNonEmptyString,
  languageId: LspLanguageId,
  tabSize: Schema.optional(NonNegativeInt),
  insertSpaces: Schema.optional(Schema.Boolean),
});
export type LspFormatDocumentInput = typeof LspFormatDocumentInput.Type;

export const LspFormatDocumentResult = Schema.Struct({
  edits: Schema.Array(LspTextEdit),
});
export type LspFormatDocumentResult = typeof LspFormatDocumentResult.Type;

export const LspCodeAction = Schema.Struct({
  title: TrimmedNonEmptyString,
  kind: Schema.optional(Schema.String),
  edits: Schema.Array(LspTextEdit),
});
export type LspCodeAction = typeof LspCodeAction.Type;

export const LspCodeActionsInput = Schema.Struct({
  cwd: NonBlankString,
  path: TrimmedNonEmptyString,
  languageId: LspLanguageId,
  range: LspRange,
});
export type LspCodeActionsInput = typeof LspCodeActionsInput.Type;

export const LspCodeActionsResult = Schema.Struct({
  actions: Schema.Array(LspCodeAction),
});
export type LspCodeActionsResult = typeof LspCodeActionsResult.Type;

export const LspRenameInput = Schema.Struct({
  cwd: NonBlankString,
  path: TrimmedNonEmptyString,
  languageId: LspLanguageId,
  position: LspPosition,
  newName: TrimmedNonEmptyString,
});
export type LspRenameInput = typeof LspRenameInput.Type;

export const LspFileTextEdits = Schema.Struct({
  path: TrimmedNonEmptyString,
  edits: Schema.Array(LspTextEdit),
});
export type LspFileTextEdits = typeof LspFileTextEdits.Type;

export const LspRenameResult = Schema.Struct({
  fileEdits: Schema.Array(LspFileTextEdits),
});
export type LspRenameResult = typeof LspRenameResult.Type;

export const LspInlayHint = Schema.Struct({
  position: LspPosition,
  label: TrimmedNonEmptyString,
  kind: Schema.optional(Schema.Literals(["type", "parameter"])),
});
export type LspInlayHint = typeof LspInlayHint.Type;

export const LspInlayHintsInput = Schema.Struct({
  cwd: NonBlankString,
  path: TrimmedNonEmptyString,
  languageId: LspLanguageId,
  range: LspRange,
});
export type LspInlayHintsInput = typeof LspInlayHintsInput.Type;

export const LspInlayHintsResult = Schema.Struct({
  hints: Schema.Array(LspInlayHint),
});
export type LspInlayHintsResult = typeof LspInlayHintsResult.Type;

export const GpuDeviceMetrics = Schema.Struct({
  index: NonNegativeInt,
  name: TrimmedNonEmptyString,
  memoryUsedMiB: Schema.Number,
  memoryTotalMiB: Schema.Number,
  utilizationPercent: Schema.Number,
  temperatureC: Schema.Number,
  powerDrawW: Schema.optional(Schema.Number),
});
export type GpuDeviceMetrics = typeof GpuDeviceMetrics.Type;

export const GpuStatsResult = Schema.Struct({
  available: Schema.Boolean,
  gpus: Schema.Array(GpuDeviceMetrics),
});
export type GpuStatsResult = typeof GpuStatsResult.Type;

export const SystemDiskMetrics = Schema.Struct({
  mountPath: TrimmedNonEmptyString,
  usedGiB: Schema.Number,
  totalGiB: Schema.Number,
  usePercent: Schema.Number,
});
export type SystemDiskMetrics = typeof SystemDiskMetrics.Type;

export const SystemStatsInput = Schema.Struct({
  cwd: Schema.optional(TrimmedNonEmptyString),
});
export type SystemStatsInput = typeof SystemStatsInput.Type;

export const SystemStatsResult = Schema.Struct({
  cpuCores: NonNegativeInt,
  loadAvg1m: Schema.Number,
  cpuPercent: Schema.Number,
  memoryUsedMiB: Schema.Number,
  memoryTotalMiB: Schema.Number,
  disk: Schema.optional(SystemDiskMetrics),
});
export type SystemStatsResult = typeof SystemStatsResult.Type;

export const HostProcessEntry = Schema.Struct({
  pid: NonNegativeInt,
  user: TrimmedNonEmptyString,
  cpuPercent: Schema.Number,
  memPercent: Schema.Number,
  rssMiB: Schema.Number,
  gpuMemoryMiB: Schema.optional(Schema.Number),
  command: TrimmedNonEmptyString,
});
export type HostProcessEntry = typeof HostProcessEntry.Type;

export const HostProcessListResult = Schema.Struct({
  processes: Schema.Array(HostProcessEntry),
});
export type HostProcessListResult = typeof HostProcessListResult.Type;

export const HostProcessKillInput = Schema.Struct({
  pid: NonNegativeInt,
  signal: Schema.optional(Schema.Literals(["SIGTERM", "SIGKILL"])),
});
export type HostProcessKillInput = typeof HostProcessKillInput.Type;

export const HostProcessKillResult = Schema.Struct({
  ok: Schema.Boolean,
  error: Schema.optional(Schema.String),
});
export type HostProcessKillResult = typeof HostProcessKillResult.Type;

export const LspGenerateCompileCommandsInput = Schema.Struct({
  cwd: NonBlankString,
});
export type LspGenerateCompileCommandsInput = typeof LspGenerateCompileCommandsInput.Type;

export const LspGenerateCompileCommandsResult = Schema.Struct({
  ok: Schema.Boolean,
  compileCommandsDir: Schema.optional(TrimmedNonEmptyString),
  output: Schema.String,
});
export type LspGenerateCompileCommandsResult = typeof LspGenerateCompileCommandsResult.Type;

export const ServerRunSnippetInput = Schema.Struct({
  cwd: NonBlankString,
  command: TrimmedNonEmptyString,
});
export type ServerRunSnippetInput = typeof ServerRunSnippetInput.Type;

export const ServerRunSnippetResult = Schema.Struct({
  exitCode: Schema.Number,
  stdout: Schema.String,
  stderr: Schema.String,
});
export type ServerRunSnippetResult = typeof ServerRunSnippetResult.Type;

export const GitWorkingTreeFileEntry = Schema.Struct({
  path: TrimmedNonEmptyString,
  status: TrimmedNonEmptyString,
  untracked: Schema.optional(Schema.Boolean),
});
export type GitWorkingTreeFileEntry = typeof GitWorkingTreeFileEntry.Type;

export const GitWorkingTreeStateInput = Schema.Struct({
  cwd: NonBlankString,
});
export type GitWorkingTreeStateInput = typeof GitWorkingTreeStateInput.Type;

export const GitWorkingTreeStateResult = Schema.Struct({
  staged: Schema.Array(GitWorkingTreeFileEntry),
  unstaged: Schema.Array(GitWorkingTreeFileEntry),
});
export type GitWorkingTreeStateResult = typeof GitWorkingTreeStateResult.Type;

export const GitWorkingTreeActionKind = Schema.Literals(["stage", "unstage", "discard"]);
export type GitWorkingTreeActionKind = typeof GitWorkingTreeActionKind.Type;

export const GitWorkingTreeActionInput = Schema.Struct({
  cwd: NonBlankString,
  action: GitWorkingTreeActionKind,
  paths: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
});
export type GitWorkingTreeActionInput = typeof GitWorkingTreeActionInput.Type;

export const GitWorkingTreeActionResult = Schema.Struct({
  ok: Schema.Boolean,
  error: Schema.optional(Schema.String),
});
export type GitWorkingTreeActionResult = typeof GitWorkingTreeActionResult.Type;

export const LspSubscribeEventsInput = Schema.Struct({
  cwd: NonBlankString,
});
export type LspSubscribeEventsInput = typeof LspSubscribeEventsInput.Type;

export const LspStreamEvent = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("status"),
    status: LspServerStatus,
  }),
  Schema.Struct({
    type: Schema.Literal("diagnostics"),
    entry: LspDiagnosticsEntry,
  }),
]);
export type LspStreamEvent = typeof LspStreamEvent.Type;

export class LspError extends Schema.TaggedError<LspError>()("LspError", {
  operation: TrimmedNonEmptyString,
  reason: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `${this.operation}: ${this.reason}`;
  }
}
