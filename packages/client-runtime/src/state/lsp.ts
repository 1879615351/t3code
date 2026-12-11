import {
  type LspDiagnosticsEntry,
  type LspServerKey,
  type LspServerStatus,
  type LspStreamEvent,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export interface LspWorkspaceStreamSnapshot {
  readonly statusesByServer: Readonly<Partial<Record<LspServerKey, LspServerStatus>>>;
  readonly diagnosticsByPath: Readonly<Record<string, LspDiagnosticsEntry>>;
}

const EMPTY_LSP_STREAM_SNAPSHOT: LspWorkspaceStreamSnapshot = {
  statusesByServer: {},
  diagnosticsByPath: {},
};

function applyLspStreamEvent(
  snapshot: LspWorkspaceStreamSnapshot,
  event: LspStreamEvent,
): LspWorkspaceStreamSnapshot {
  if (event.type === "status") {
    return {
      ...snapshot,
      statusesByServer: {
        ...snapshot.statusesByServer,
        [event.status.serverKey]: event.status,
      },
    };
  }
  const nextDiagnostics = { ...snapshot.diagnosticsByPath };
  if (event.entry.diagnostics.length === 0) {
    delete nextDiagnostics[event.entry.path];
  } else {
    nextDiagnostics[event.entry.path] = event.entry;
  }
  return {
    ...snapshot,
    diagnosticsByPath: nextDiagnostics,
  };
}

export function createLspEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    status: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:lsp:status",
      tag: WS_METHODS.lspStatus,
      staleTimeMs: 5_000,
    }),
    listEnvironments: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:lsp:list-environments",
      tag: WS_METHODS.lspListEnvironments,
      staleTimeMs: 30_000,
      idleTtlMs: 5 * 60_000,
    }),
    diagnostics: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:lsp:diagnostics",
      tag: WS_METHODS.lspDiagnostics,
      staleTimeMs: 5_000,
    }),
    documentSymbols: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:lsp:document-symbols",
      tag: WS_METHODS.lspDocumentSymbols,
      staleTimeMs: 5_000,
    }),
    events: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:lsp:events",
      tag: WS_METHODS.lspSubscribeEvents,
      idleTtlMs: 30_000,
      transform: (stream) =>
        Stream.scan(stream, () => EMPTY_LSP_STREAM_SNAPSHOT, applyLspStreamEvent),
    }),
    ensureServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:ensure-server",
      tag: WS_METHODS.lspEnsureServer,
    }),
    installServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:install-server",
      tag: WS_METHODS.lspInstallServer,
    }),
    restartServer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:restart-server",
      tag: WS_METHODS.lspRestartServer,
    }),
    syncDocument: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:sync-document",
      tag: WS_METHODS.lspSyncDocument,
    }),
    definition: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:definition",
      tag: WS_METHODS.lspDefinition,
    }),
    references: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:references",
      tag: WS_METHODS.lspReferences,
    }),
    hover: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:hover",
      tag: WS_METHODS.lspHover,
    }),
    fetchDocumentSymbols: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:fetch-document-symbols",
      tag: WS_METHODS.lspDocumentSymbols,
    }),
    completion: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:completion",
      tag: WS_METHODS.lspCompletion,
    }),
    workspaceSymbols: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:workspace-symbols",
      tag: WS_METHODS.lspWorkspaceSymbols,
    }),
    signatureHelp: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:signature-help",
      tag: WS_METHODS.lspSignatureHelp,
    }),
    formatDocument: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:format-document",
      tag: WS_METHODS.lspFormatDocument,
    }),
    codeActions: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:code-actions",
      tag: WS_METHODS.lspCodeActions,
    }),
    rename: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:rename",
      tag: WS_METHODS.lspRename,
    }),
    inlayHints: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:inlay-hints",
      tag: WS_METHODS.lspInlayHints,
    }),
    gpuStats: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:gpu-stats",
      tag: WS_METHODS.serverGetGpuStats,
    }),
    systemStats: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:system-stats",
      tag: WS_METHODS.serverGetSystemStats,
    }),
    listProcesses: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:list-processes",
      tag: WS_METHODS.serverListProcesses,
    }),
    killProcess: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:kill-process",
      tag: WS_METHODS.serverKillProcess,
    }),
    generateCompileCommands: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:lsp:generate-compile-commands",
      tag: WS_METHODS.lspGenerateCompileCommands,
    }),
    runSnippet: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:run-snippet",
      tag: WS_METHODS.serverRunSnippet,
    }),
    gitWorkingTreeState: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:git-working-tree-state",
      tag: WS_METHODS.serverGitWorkingTreeState,
    }),
    gitWorkingTreeAction: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:server:git-working-tree-action",
      tag: WS_METHODS.serverGitWorkingTreeAction,
    }),
  };
}
