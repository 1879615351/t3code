import {
  type EnvironmentId,
  type GitWorkingTreeActionKind,
  type GitWorkingTreeActionResult,
  type GitWorkingTreeStateResult,
  type GpuStatsResult,
  type HostProcessKillResult,
  type HostProcessListResult,
  type LspCodeActionsResult,
  type LspCompletionResult,
  type LspDiagnosticsEntry,
  type LspFormatDocumentResult,
  type LspGenerateCompileCommandsResult,
  type LspHoverResult,
  type LspInlayHintsResult,
  type LspLanguageId,
  type LspListEnvironmentsResult,
  type LspLocationsResult,
  type LspPosition,
  type LspRange,
  type LspRenameResult,
  type LspServerKey,
  type LspServerStatus,
  type LspSignatureHelpResult,
  type LspSyncDocumentAction,
  type LspWorkspaceSymbol,
  type ServerRunSnippetResult,
  type SystemStatsResult,
} from "@t3tools/contracts";
import { runAtomCommand, selectEnvironmentQueryData } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";

import { useStableCallback } from "~/hooks/useStableCallback";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { lspEnvironment } from "~/state/lsp";

import { type IdeLanguageId, ideLanguageForPath } from "./editor/languages";

function lspLanguageForIdeLanguage(language: IdeLanguageId): LspLanguageId | null {
  switch (language) {
    case "cpp":
      return "cpp";
    case "cuda":
      return "cuda";
    case "python":
      return "python";
    default:
      return null;
  }
}

export function lspLanguageForPath(path: string): LspLanguageId | null {
  return lspLanguageForIdeLanguage(ideLanguageForPath(path));
}

export function lspServerKeyForLanguage(languageId: LspLanguageId): LspServerKey {
  return languageId === "python" ? "basedpyright" : "clangd";
}

export function lspServerDisplayName(serverKey: LspServerKey): string {
  return serverKey === "clangd" ? "clangd" : "basedpyright";
}

export interface IdeWorkspaceLspState {
  readonly statusesByServer: Readonly<Partial<Record<LspServerKey, LspServerStatus>>>;
  readonly diagnosticsByPath: Readonly<Record<string, LspDiagnosticsEntry>>;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly environments: LspListEnvironmentsResult | null;
  readonly ensureServer: (languageId: LspLanguageId) => Promise<LspServerStatus | null>;
  readonly installServer: (serverKey: LspServerKey) => Promise<LspServerStatus | null>;
  readonly restartServer: (
    serverKey: LspServerKey,
    overrides?: {
      readonly pythonInterpreter?: string | undefined;
      readonly compileCommandsDir?: string | undefined;
    },
  ) => Promise<LspServerStatus | null>;
}

export function useIdeWorkspaceLsp(
  environmentId: EnvironmentId,
  cwd: string,
): IdeWorkspaceLspState {
  const statusResult = useAtomValue(lspEnvironment.status({ environmentId, input: { cwd } }));
  const diagnosticsResult = useAtomValue(
    lspEnvironment.diagnostics({ environmentId, input: { cwd } }),
  );
  const envResult = useAtomValue(
    lspEnvironment.listEnvironments({ environmentId, input: { cwd } }),
  );
  const streamResult = useAtomValue(lspEnvironment.events({ environmentId, input: { cwd } }));

  const initialStatuses = selectEnvironmentQueryData(statusResult)?.statuses ?? [];
  const initialDiagnostics = selectEnvironmentQueryData(diagnosticsResult)?.entries ?? [];
  const environments = selectEnvironmentQueryData(envResult);
  const streamSnapshot = Option.getOrUndefined(AsyncResult.value(streamResult));

  const statusesByServer: Partial<Record<LspServerKey, LspServerStatus>> = {};
  for (const status of initialStatuses) {
    statusesByServer[status.serverKey] = status;
  }
  if (streamSnapshot) {
    for (const [key, status] of Object.entries(streamSnapshot.statusesByServer)) {
      if (status) statusesByServer[key as LspServerKey] = status;
    }
  }

  const diagnosticsByPath: Record<string, LspDiagnosticsEntry> = {};
  for (const entry of initialDiagnostics) {
    if (entry.diagnostics.length > 0) {
      diagnosticsByPath[entry.path] = entry;
    }
  }
  if (streamSnapshot) {
    for (const [path, entry] of Object.entries(streamSnapshot.diagnosticsByPath)) {
      if (entry.diagnostics.length > 0) {
        diagnosticsByPath[path] = entry;
      } else {
        delete diagnosticsByPath[path];
      }
    }
  }

  let errorCount = 0;
  let warningCount = 0;
  for (const entry of Object.values(diagnosticsByPath)) {
    for (const diag of entry.diagnostics) {
      if (diag.severity === "error") errorCount += 1;
      else if (diag.severity === "warning") warningCount += 1;
    }
  }

  const ensureServer = useStableCallback(async (languageId: LspLanguageId) => {
    const result = await runAtomCommand(appAtomRegistry, lspEnvironment.ensureServer, {
      environmentId,
      input: { cwd, languageId },
    });
    return result._tag === "Success" ? result.value : null;
  });

  const installServer = useStableCallback(async (serverKey: LspServerKey) => {
    const result = await runAtomCommand(appAtomRegistry, lspEnvironment.installServer, {
      environmentId,
      input: { cwd, serverKey },
    });
    return result._tag === "Success" ? result.value : null;
  });

  const restartServer = useStableCallback(
    async (
      serverKey: LspServerKey,
      overrides?: {
        readonly pythonInterpreter?: string | undefined;
        readonly compileCommandsDir?: string | undefined;
      },
    ) => {
      const result = await runAtomCommand(appAtomRegistry, lspEnvironment.restartServer, {
        environmentId,
        input: {
          cwd,
          serverKey,
          ...(overrides?.pythonInterpreter
            ? { pythonInterpreter: overrides.pythonInterpreter }
            : {}),
          ...(overrides?.compileCommandsDir
            ? { compileCommandsDir: overrides.compileCommandsDir }
            : {}),
        },
      });
      return result._tag === "Success" ? result.value : null;
    },
  );

  return {
    statusesByServer,
    diagnosticsByPath,
    errorCount,
    warningCount,
    environments,
    ensureServer,
    installServer,
    restartServer,
  };
}

export async function runLspSyncDocument(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly action: LspSyncDocumentAction;
  readonly version: number;
  readonly text?: string | undefined;
}): Promise<void> {
  await runAtomCommand(appAtomRegistry, lspEnvironment.syncDocument, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      action: input.action,
      version: input.version,
      ...(input.text === undefined ? {} : { text: input.text }),
    },
  });
}

export async function runLspDefinition(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly position: LspPosition;
}): Promise<LspLocationsResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.definition, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      position: input.position,
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspReferences(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly position: LspPosition;
}): Promise<LspLocationsResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.references, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      position: input.position,
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspHover(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly position: LspPosition;
}): Promise<LspHoverResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.hover, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      position: input.position,
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspCompletion(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly position: LspPosition;
}): Promise<LspCompletionResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.completion, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      position: input.position,
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspWorkspaceSymbols(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly query: string;
}): Promise<ReadonlyArray<LspWorkspaceSymbol>> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.workspaceSymbols, {
    environmentId: input.environmentId,
    input: { cwd: input.cwd, query: input.query },
  });
  return result._tag === "Success" ? result.value.symbols : [];
}

export async function runLspSignatureHelp(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly position: LspPosition;
}): Promise<LspSignatureHelpResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.signatureHelp, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      position: input.position,
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspFormatDocument(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly tabSize?: number;
  readonly insertSpaces?: boolean;
}): Promise<LspFormatDocumentResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.formatDocument, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      ...(input.tabSize !== undefined ? { tabSize: input.tabSize } : {}),
      ...(input.insertSpaces !== undefined ? { insertSpaces: input.insertSpaces } : {}),
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspCodeActions(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly range: LspRange;
}): Promise<LspCodeActionsResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.codeActions, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      range: input.range,
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspRename(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly position: LspPosition;
  readonly newName: string;
}): Promise<LspRenameResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.rename, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      position: input.position,
      newName: input.newName,
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspInlayHints(input: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: LspLanguageId;
  readonly range: LspRange;
}): Promise<LspInlayHintsResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.inlayHints, {
    environmentId: input.environmentId,
    input: {
      cwd: input.cwd,
      path: input.path,
      languageId: input.languageId,
      range: input.range,
    },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runServerGetGpuStats(
  environmentId: EnvironmentId,
): Promise<GpuStatsResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.gpuStats, {
    environmentId,
    input: {},
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runServerGetSystemStats(
  environmentId: EnvironmentId,
  cwd?: string,
): Promise<SystemStatsResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.systemStats, {
    environmentId,
    input: cwd ? { cwd } : {},
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runServerListProcesses(
  environmentId: EnvironmentId,
): Promise<HostProcessListResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.listProcesses, {
    environmentId,
    input: {},
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runServerKillProcess(
  environmentId: EnvironmentId,
  pid: number,
  signal: "SIGTERM" | "SIGKILL" = "SIGTERM",
): Promise<HostProcessKillResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.killProcess, {
    environmentId,
    input: { pid, signal },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runLspGenerateCompileCommands(
  environmentId: EnvironmentId,
  cwd: string,
): Promise<LspGenerateCompileCommandsResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.generateCompileCommands, {
    environmentId,
    input: { cwd },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runServerSnippet(
  environmentId: EnvironmentId,
  cwd: string,
  command: string,
): Promise<ServerRunSnippetResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.runSnippet, {
    environmentId,
    input: { cwd, command },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runGitWorkingTreeState(
  environmentId: EnvironmentId,
  cwd: string,
): Promise<GitWorkingTreeStateResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.gitWorkingTreeState, {
    environmentId,
    input: { cwd },
  });
  return result._tag === "Success" ? result.value : null;
}

export async function runGitWorkingTreeAction(
  environmentId: EnvironmentId,
  cwd: string,
  action: GitWorkingTreeActionKind,
  paths?: ReadonlyArray<string>,
): Promise<GitWorkingTreeActionResult | null> {
  const result = await runAtomCommand(appAtomRegistry, lspEnvironment.gitWorkingTreeAction, {
    environmentId,
    input: { cwd, action, ...(paths && paths.length > 0 ? { paths: [...paths] } : {}) },
  });
  return result._tag === "Success" ? result.value : null;
}
