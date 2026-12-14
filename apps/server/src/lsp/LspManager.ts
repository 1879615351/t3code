// @effect-diagnostics nodeBuiltinImport:off
import * as Cache from "effect/Cache";
import * as NodeOS from "node:os";

import {
  type GitWorkingTreeActionInput,
  type GitWorkingTreeActionResult,
  type GitWorkingTreeFileEntry,
  type GitWorkingTreeStateInput,
  type GitWorkingTreeStateResult,
  type GpuDeviceMetrics,
  type GpuStatsResult,
  type HostProcessEntry,
  type HostProcessKillInput,
  type HostProcessKillResult,
  type HostProcessListResult,
  type LspCodeAction,
  type LspCodeActionsInput,
  type LspCodeActionsResult,
  type LspCompletionItem,
  type LspCompletionResult,
  type LspDetectedEnvironment,
  type LspDiagnosticsEntry,
  type LspDiagnosticsInput,
  type LspDiagnosticsResult,
  type LspDocumentSymbolsInput,
  type LspDocumentSymbolsResult,
  type LspEnsureServerInput,
  LspError,
  type LspFileTextEdits,
  type LspFormatDocumentInput,
  type LspFormatDocumentResult,
  type LspGenerateCompileCommandsInput,
  type LspGenerateCompileCommandsResult,
  type LspHoverResult,
  type LspInlayHint,
  type LspInlayHintsInput,
  type LspInlayHintsResult,
  type LspInstallServerInput,
  type LspLanguageId,
  type LspListEnvironmentsInput,
  type LspListEnvironmentsResult,
  type LspLocationsResult,
  type LspPositionRequestInput,
  type LspRenameInput,
  type LspRenameResult,
  type LspRestartServerInput,
  type LspServerKey,
  type LspServerStatus,
  type LspSignatureHelpResult,
  type LspSignatureParameter,
  type LspStatusInput,
  type LspStatusResult,
  type LspStreamEvent,
  type LspSubscribeEventsInput,
  type LspSyncDocumentInput,
  type LspTextEdit,
  type LspWorkspaceSymbol,
  type LspWorkspaceSymbolsInput,
  type LspWorkspaceSymbolsResult,
  type ServerRunSnippetInput,
  type ServerRunSnippetResult,
  type SystemDiskMetrics,
  type SystemStatsInput,
  type SystemStatsResult,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as LspInstaller from "./LspInstaller.ts";
import {
  type LspProtocolClientHandle,
  normalizeDocumentSymbols,
  normalizeHover,
  normalizeLocations,
  startLspProtocolClient,
} from "./LspProtocolClient.ts";
import {
  buildBasedpyrightLaunchSpec,
  buildBasedpyrightWorkspaceSettings,
  buildClangdLaunchSpec,
  discoverWorkspaceEnvironments,
  ensureManagedClangdConfigDir,
  fileUriToPath,
  LSP_SERVER_LANGUAGES,
  lspWireLanguageId,
  pathToFileUri,
  serverKeyForLanguage,
} from "./LspRegistry.ts";

const MAX_ACTIVE_SERVERS = 6;
const IDLE_SHUTDOWN_MS = 15 * 60 * 1000;
const MAX_RESTARTS_IN_WINDOW = 2;
const RESTART_WINDOW_MS = 30_000;

interface ManagedServerEntry {
  readonly key: string;
  readonly cwd: string;
  readonly serverKey: LspServerKey;
  status: LspServerStatus;
  client: LspProtocolClientHandle | null;
  openDocs: Set<string>;
  diagnosticsByUri: Map<string, LspDiagnosticsEntry>;
  lastUsedAt: number;
  restartTimestamps: number[];
  idleFiber: Fiber.Fiber<void, never> | null;
  pythonInterpreterOverride?: string | undefined;
  compileCommandsDirOverride?: string | undefined;
}

export class LspManager extends Context.Service<
  LspManager,
  {
    readonly status: (input: LspStatusInput) => Effect.Effect<LspStatusResult, LspError>;
    readonly ensureServer: (
      input: LspEnsureServerInput,
    ) => Effect.Effect<LspServerStatus, LspError>;
    readonly installServer: (
      input: LspInstallServerInput,
    ) => Effect.Effect<LspServerStatus, LspError>;
    readonly restartServer: (
      input: LspRestartServerInput,
    ) => Effect.Effect<LspServerStatus, LspError>;
    readonly listEnvironments: (
      input: LspListEnvironmentsInput,
    ) => Effect.Effect<LspListEnvironmentsResult, LspError>;
    readonly syncDocument: (input: LspSyncDocumentInput) => Effect.Effect<void, LspError>;
    readonly definition: (
      input: LspPositionRequestInput,
    ) => Effect.Effect<LspLocationsResult, LspError>;
    readonly references: (
      input: LspPositionRequestInput,
    ) => Effect.Effect<LspLocationsResult, LspError>;
    readonly hover: (input: LspPositionRequestInput) => Effect.Effect<LspHoverResult, LspError>;
    readonly documentSymbols: (
      input: LspDocumentSymbolsInput,
    ) => Effect.Effect<LspDocumentSymbolsResult, LspError>;
    readonly completion: (
      input: LspPositionRequestInput,
    ) => Effect.Effect<LspCompletionResult, LspError>;
    readonly workspaceSymbols: (
      input: LspWorkspaceSymbolsInput,
    ) => Effect.Effect<LspWorkspaceSymbolsResult, LspError>;
    readonly signatureHelp: (
      input: LspPositionRequestInput,
    ) => Effect.Effect<LspSignatureHelpResult, LspError>;
    readonly formatDocument: (
      input: LspFormatDocumentInput,
    ) => Effect.Effect<LspFormatDocumentResult, LspError>;
    readonly codeActions: (
      input: LspCodeActionsInput,
    ) => Effect.Effect<LspCodeActionsResult, LspError>;
    readonly rename: (input: LspRenameInput) => Effect.Effect<LspRenameResult, LspError>;
    readonly inlayHints: (
      input: LspInlayHintsInput,
    ) => Effect.Effect<LspInlayHintsResult, LspError>;
    readonly getGpuStats: Effect.Effect<GpuStatsResult>;
    readonly getSystemStats: (input: SystemStatsInput) => Effect.Effect<SystemStatsResult>;
    readonly listProcesses: Effect.Effect<HostProcessListResult>;
    readonly killProcess: (input: HostProcessKillInput) => Effect.Effect<HostProcessKillResult>;
    readonly generateCompileCommands: (
      input: LspGenerateCompileCommandsInput,
    ) => Effect.Effect<LspGenerateCompileCommandsResult, LspError>;
    readonly runSnippet: (
      input: ServerRunSnippetInput,
    ) => Effect.Effect<ServerRunSnippetResult, LspError>;
    readonly gitWorkingTreeState: (
      input: GitWorkingTreeStateInput,
    ) => Effect.Effect<GitWorkingTreeStateResult, LspError>;
    readonly gitWorkingTreeAction: (
      input: GitWorkingTreeActionInput,
    ) => Effect.Effect<GitWorkingTreeActionResult, LspError>;
    readonly diagnostics: (
      input: LspDiagnosticsInput,
    ) => Effect.Effect<LspDiagnosticsResult, LspError>;
    readonly subscribeEvents: (
      input: LspSubscribeEventsInput,
    ) => Stream.Stream<LspStreamEvent, LspError>;
  }
>()("t3/lsp/LspManager") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const knownWorkspaces = yield* KnownWorkspaces.KnownWorkspaces;
  const installer = yield* LspInstaller.LspInstaller;

  const eventsPubSub = yield* PubSub.unbounded<LspStreamEvent>();
  const servers = new Map<string, ManagedServerEntry>();
  const serverLocks = new Map<string, Semaphore.Semaphore>();

  const lockFor = (key: string) => {
    let lock = serverLocks.get(key);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      serverLocks.set(key, lock);
    }
    return lock;
  };

  const canonicalize = Effect.fnUntraced(function* (value: string) {
    const resolved = path.resolve(value);
    return yield* fileSystem.realPath(resolved).pipe(Effect.orElseSucceed(() => resolved));
  });

  const assertWorkspaceBoundCwd = Effect.fn("LspManager.assertWorkspaceBoundCwd")(function* (
    operation: string,
    cwd: string,
  ) {
    const [candidate, workspaceRoot] = yield* Effect.all([
      canonicalize(cwd),
      canonicalize(config.cwd),
    ]);
    if (
      KnownWorkspaces.isWithinRoot(path, candidate, workspaceRoot) ||
      (yield* knownWorkspaces.contains(candidate))
    ) {
      return candidate;
    }
    return yield* new LspError({
      operation,
      reason: "LSP workspace cwd must stay within a configured workspace root.",
    });
  });

  const entryKey = (canonicalCwd: string, serverKey: LspServerKey) =>
    `${canonicalCwd}\u0000${serverKey}`;

  const resolveAbsoluteDocPath = (canonicalCwd: string, filePath: string): string =>
    path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(canonicalCwd, filePath);

  const mapHostPath = (
    canonicalCwd: string,
    absolutePath: string,
  ): { readonly path: string; readonly external: boolean } => {
    const normalized = path.resolve(absolutePath);
    if (KnownWorkspaces.isWithinRoot(path, normalized, canonicalCwd)) {
      const rel = path.relative(canonicalCwd, normalized).replaceAll("\\", "/");
      return { path: rel || normalized, external: false };
    }
    return { path: normalized, external: true };
  };

  const publishStatus = Effect.fn("LspManager.publishStatus")(function* (
    entry: ManagedServerEntry,
    status: LspServerStatus,
  ) {
    entry.status = status;
    yield* PubSub.publish(eventsPubSub, { type: "status", status }).pipe(Effect.ignore);
  });

  const getOrCreateEntry = Effect.fn("LspManager.getOrCreateEntry")(function* (
    canonicalCwd: string,
    serverKey: LspServerKey,
  ) {
    const key = entryKey(canonicalCwd, serverKey);
    const now = yield* Clock.currentTimeMillis;
    let entry = servers.get(key);
    if (!entry) {
      entry = {
        key,
        cwd: canonicalCwd,
        serverKey,
        status: {
          cwd: canonicalCwd,
          serverKey,
          languages: [...LSP_SERVER_LANGUAGES[serverKey]],
          phase: "idle",
        },
        client: null,
        openDocs: new Set(),
        diagnosticsByUri: new Map(),
        lastUsedAt: now,
        restartTimestamps: [],
        idleFiber: null,
      };
      servers.set(key, entry);
    }
    entry.lastUsedAt = now;
    return entry;
  });

  const cancelIdleTimer = Effect.fn("LspManager.cancelIdleTimer")(function* (
    entry: ManagedServerEntry,
  ) {
    if (entry.idleFiber !== null) {
      const fiber = entry.idleFiber;
      entry.idleFiber = null;
      yield* Fiber.interrupt(fiber).pipe(Effect.ignore);
    }
  });

  const stopEntry = Effect.fn("LspManager.stopEntry")(function* (entry: ManagedServerEntry) {
    yield* cancelIdleTimer(entry);
    const client = entry.client;
    entry.client = null;
    entry.openDocs.clear();
    if (client !== null) {
      yield* client.shutdown.pipe(Effect.ignore);
    }
    yield* publishStatus(entry, {
      cwd: entry.cwd,
      serverKey: entry.serverKey,
      languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
      phase: "idle",
    });
  });

  const scheduleIdleShutdown = Effect.fn("LspManager.scheduleIdleShutdown")(function* (
    entry: ManagedServerEntry,
  ) {
    yield* cancelIdleTimer(entry);
    if (entry.openDocs.size > 0 || entry.client === null) return;
    entry.idleFiber = yield* Effect.sleep(Duration.millis(IDLE_SHUTDOWN_MS)).pipe(
      Effect.andThen(
        Effect.suspend(() => (entry.openDocs.size === 0 ? stopEntry(entry) : Effect.void)),
      ),
      Effect.forkDetach,
    );
  });

  const evictIfOverCapacity = Effect.fn("LspManager.evictIfOverCapacity")(function* (
    excludeKey: string,
  ) {
    const running = Array.from(servers.values())
      .filter((item) => item.client !== null && item.key !== excludeKey)
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
    while (running.length >= MAX_ACTIVE_SERVERS) {
      const oldest = running.shift();
      if (!oldest) break;
      yield* stopEntry(oldest);
    }
  });

  const launchWithBinary = Effect.fn("LspManager.launchWithBinary")(function* (
    entry: ManagedServerEntry,
    probed: LspInstaller.LspProbedBinary,
  ) {
    yield* evictIfOverCapacity(entry.key);
    const envs = yield* discoverWorkspaceEnvironments(entry.cwd, process.env).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
    const resolvedPython = entry.pythonInterpreterOverride ?? envs.pythonInterpreters[0]?.path;
    const resolvedCompileCommands = entry.compileCommandsDirOverride ?? envs.compileCommandsDirs[0];
    const detected: LspDetectedEnvironment =
      entry.serverKey === "basedpyright"
        ? resolvedPython
          ? { pythonInterpreter: resolvedPython }
          : {}
        : {
            ...(resolvedCompileCommands ? { compileCommandsDir: resolvedCompileCommands } : {}),
            ...(envs.cudaPath ? { cudaPath: envs.cudaPath } : {}),
          };

    yield* publishStatus(entry, {
      cwd: entry.cwd,
      serverKey: entry.serverKey,
      languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
      phase: "starting",
      binaryPath: probed.binaryPath,
      ...(probed.version ? { version: probed.version } : {}),
      detectedEnvironment: detected,
    });

    const launchSpec =
      entry.serverKey === "clangd"
        ? buildClangdLaunchSpec({
            binaryPath: probed.binaryPath,
            compileCommandsDir: detected.compileCommandsDir ?? null,
            xdgConfigHome: yield* ensureManagedClangdConfigDir({
              lspRoot: installer.storageRoot,
              cwd: entry.cwd,
              cudaPath: detected.cudaPath ?? null,
              hasCompileCommands: Boolean(detected.compileCommandsDir),
              pythonInterpreter: detected.pythonInterpreter,
            }).pipe(
              Effect.provideService(FileSystem.FileSystem, fileSystem),
              Effect.provideService(Path.Path, path),
              Effect.provideService(Digest.Digest, digest),
            ),
            env: process.env,
          })
        : buildBasedpyrightLaunchSpec({
            binaryPath: probed.binaryPath,
            env: process.env,
          });

    const workspaceSettings =
      entry.serverKey === "basedpyright" ? buildBasedpyrightWorkspaceSettings(detected) : undefined;

    const client = yield* startLspProtocolClient({
      command: launchSpec.command,
      args: launchSpec.args,
      cwd: entry.cwd,
      env: launchSpec.env,
      rootUri: pathToFileUri(entry.cwd),
      ...(workspaceSettings === undefined ? {} : { workspaceSettings }),
      onDiagnostics: Effect.fn("LspManager.onDiagnostics")(function* (event) {
        const fsPath = fileUriToPath(event.uri);
        if (!fsPath) return;
        const mapped = mapHostPath(entry.cwd, fsPath);
        const diagEntry: LspDiagnosticsEntry = {
          cwd: entry.cwd,
          path: mapped.path,
          external: mapped.external,
          diagnostics: event.diagnostics,
        };
        if (event.diagnostics.length === 0) {
          entry.diagnosticsByUri.delete(event.uri);
        } else {
          entry.diagnosticsByUri.set(event.uri, diagEntry);
        }
        yield* PubSub.publish(eventsPubSub, { type: "diagnostics", entry: diagEntry }).pipe(
          Effect.ignore,
        );
      }),
      onExit: Effect.fn("LspManager.onExit")(function* (code) {
        if (entry.client === null) return; // intentional shutdown
        entry.client = null;
        const now = yield* Clock.currentTimeMillis;
        entry.restartTimestamps = entry.restartTimestamps.filter(
          (ts) => now - ts < RESTART_WINDOW_MS,
        );
        if (entry.restartTimestamps.length < MAX_RESTARTS_IN_WINDOW) {
          entry.restartTimestamps.push(now);
          yield* publishStatus(entry, {
            ...entry.status,
            phase: "degraded",
            errorMessage: `Language server exited (${code ?? "signal"}).`,
          });
        } else {
          yield* publishStatus(entry, {
            ...entry.status,
            phase: "failed",
            errorMessage: `Language server crashed repeatedly (${code ?? "signal"}). Click restart to retry.`,
          });
        }
      }),
    }).pipe(
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Effect.tapError((error) =>
        publishStatus(entry, {
          cwd: entry.cwd,
          serverKey: entry.serverKey,
          languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
          phase: "failed",
          binaryPath: probed.binaryPath,
          ...(probed.version ? { version: probed.version } : {}),
          detectedEnvironment: detected,
          errorMessage: error.reason,
        }),
      ),
    );

    entry.client = client;
    yield* publishStatus(entry, {
      cwd: entry.cwd,
      serverKey: entry.serverKey,
      languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
      phase: "ready",
      binaryPath: probed.binaryPath,
      ...(probed.version ? { version: probed.version } : {}),
      detectedEnvironment: detected,
    });
    return entry.status;
  });

  const ensureByKey = Effect.fn("LspManager.ensureByKey")(function* (input: {
    readonly canonicalCwd: string;
    readonly serverKey: LspServerKey;
    readonly allowInstall: boolean;
    readonly forceRestart?: boolean;
    readonly pythonInterpreter?: string | undefined;
    readonly compileCommandsDir?: string | undefined;
  }) {
    const entry = yield* getOrCreateEntry(input.canonicalCwd, input.serverKey);
    return yield* lockFor(entry.key).withPermits(1)(
      Effect.gen(function* () {
        if (input.pythonInterpreter !== undefined) {
          entry.pythonInterpreterOverride = input.pythonInterpreter;
        }
        if (input.compileCommandsDir !== undefined) {
          entry.compileCommandsDirOverride = input.compileCommandsDir;
        }
        if (input.forceRestart && entry.client !== null) {
          yield* stopEntry(entry);
        }
        if (entry.client !== null && entry.status.phase === "ready") {
          return entry.status;
        }

        yield* publishStatus(entry, {
          cwd: entry.cwd,
          serverKey: entry.serverKey,
          languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
          phase: "probing",
        });

        let probed = yield* installer.probe({
          serverKey: entry.serverKey,
          cwd: entry.cwd,
          pythonInterpreter: entry.pythonInterpreterOverride,
        });

        if (probed === null) {
          if (!input.allowInstall) {
            yield* publishStatus(entry, {
              cwd: entry.cwd,
              serverKey: entry.serverKey,
              languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
              phase: "needs_install",
              installHint: installer.installHint(entry.serverKey),
            });
            return entry.status;
          }
          yield* publishStatus(entry, {
            cwd: entry.cwd,
            serverKey: entry.serverKey,
            languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
            phase: "installing",
            installProgress: { stage: "downloading", message: "Starting installation…" },
          });
          probed = yield* installer
            .install({
              serverKey: entry.serverKey,
              onProgress: (progress) =>
                publishStatus(entry, {
                  cwd: entry.cwd,
                  serverKey: entry.serverKey,
                  languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
                  phase: "installing",
                  installProgress: progress,
                }),
            })
            .pipe(
              Effect.tapError((error) =>
                publishStatus(entry, {
                  cwd: entry.cwd,
                  serverKey: entry.serverKey,
                  languages: [...LSP_SERVER_LANGUAGES[entry.serverKey]],
                  phase: "failed",
                  installHint: installer.installHint(entry.serverKey),
                  errorMessage: error.reason,
                }),
              ),
            );
        }

        return yield* launchWithBinary(entry, probed);
      }),
    );
  });

  const requireReadyClient = Effect.fn("LspManager.requireReadyClient")(function* (
    operation: string,
    cwd: string,
    languageId: LspLanguageId,
  ) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd(operation, cwd);
    const serverKey = serverKeyForLanguage(languageId);
    const entry = yield* getOrCreateEntry(canonicalCwd, serverKey);
    if (entry.client === null) {
      yield* ensureByKey({ canonicalCwd, serverKey, allowInstall: false });
    }
    return { canonicalCwd, entry, client: entry.client };
  });

  // Clean up every running language server when the server scope closes.
  yield* Scope.addFinalizer(
    yield* Scope.Scope,
    Effect.forEach(Array.from(servers.values()), (entry) => stopEntry(entry), { discard: true }),
  );

  const status: LspManager["Service"]["status"] = Effect.fn("LspManager.status")(function* (input) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.status", input.cwd);
    const statuses = (["clangd", "basedpyright"] as const).map(
      (serverKey) =>
        servers.get(entryKey(canonicalCwd, serverKey))?.status ?? {
          cwd: canonicalCwd,
          serverKey,
          languages: [...LSP_SERVER_LANGUAGES[serverKey]],
          phase: "idle" as const,
        },
    );
    return { statuses };
  });

  const ensureServer: LspManager["Service"]["ensureServer"] = Effect.fn("LspManager.ensureServer")(
    function* (input) {
      const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.ensureServer", input.cwd);
      return yield* ensureByKey({
        canonicalCwd,
        serverKey: serverKeyForLanguage(input.languageId),
        allowInstall: false,
        pythonInterpreter: input.pythonInterpreter,
        compileCommandsDir: input.compileCommandsDir,
      });
    },
  );

  const installServer: LspManager["Service"]["installServer"] = Effect.fn(
    "LspManager.installServer",
  )(function* (input) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.installServer", input.cwd);
    return yield* ensureByKey({
      canonicalCwd,
      serverKey: input.serverKey,
      allowInstall: true,
      pythonInterpreter: input.pythonInterpreter,
      compileCommandsDir: input.compileCommandsDir,
    });
  });

  const restartServer: LspManager["Service"]["restartServer"] = Effect.fn(
    "LspManager.restartServer",
  )(function* (input) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.restartServer", input.cwd);
    return yield* ensureByKey({
      canonicalCwd,
      serverKey: input.serverKey,
      allowInstall: false,
      forceRestart: true,
      pythonInterpreter: input.pythonInterpreter,
      compileCommandsDir: input.compileCommandsDir,
    });
  });

  const listEnvironments: LspManager["Service"]["listEnvironments"] = Effect.fn(
    "LspManager.listEnvironments",
  )(function* (input) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.listEnvironments", input.cwd);
    return yield* discoverWorkspaceEnvironments(canonicalCwd, process.env).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
    );
  });

  const syncDocument: LspManager["Service"]["syncDocument"] = Effect.fn("LspManager.syncDocument")(
    function* (input) {
      const { canonicalCwd, entry, client } = yield* requireReadyClient(
        "lsp.syncDocument",
        input.cwd,
        input.languageId,
      );
      if (client === null) return;
      const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
      if (input.action === "open") {
        yield* cancelIdleTimer(entry);
        entry.openDocs.add(uri);
        yield* client.notify("textDocument/didOpen", {
          textDocument: {
            uri,
            languageId: lspWireLanguageId(input.languageId),
            version: input.version,
            text: input.text ?? "",
          },
        });
      } else if (input.action === "change") {
        if (!entry.openDocs.has(uri)) {
          entry.openDocs.add(uri);
          yield* client.notify("textDocument/didOpen", {
            textDocument: {
              uri,
              languageId: lspWireLanguageId(input.languageId),
              version: input.version,
              text: input.text ?? "",
            },
          });
        } else {
          yield* client.notify("textDocument/didChange", {
            textDocument: { uri, version: input.version },
            contentChanges: [{ text: input.text ?? "" }],
          });
        }
      } else if (input.action === "save") {
        yield* client.notify("textDocument/didSave", {
          textDocument: { uri },
          ...(input.text === undefined ? {} : { text: input.text }),
        });
      } else if (input.action === "close") {
        entry.openDocs.delete(uri);
        yield* client.notify("textDocument/didClose", { textDocument: { uri } });
        yield* scheduleIdleShutdown(entry);
      }
    },
  );

  const definition: LspManager["Service"]["definition"] = Effect.fn("LspManager.definition")(
    function* (input) {
      const { canonicalCwd, client } = yield* requireReadyClient(
        "lsp.definition",
        input.cwd,
        input.languageId,
      );
      if (client === null) return { locations: [] };
      const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
      const raw = yield* client.request("textDocument/definition", {
        textDocument: { uri },
        position: input.position,
      });
      const normalized = normalizeLocations(raw, (abs) => mapHostPath(canonicalCwd, abs));
      return {
        locations: [...normalized.locations],
        ...(normalized.truncated ? { truncated: true } : {}),
      };
    },
  );

  const references: LspManager["Service"]["references"] = Effect.fn("LspManager.references")(
    function* (input) {
      const { canonicalCwd, client } = yield* requireReadyClient(
        "lsp.references",
        input.cwd,
        input.languageId,
      );
      if (client === null) return { locations: [] };
      const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
      const raw = yield* client.request("textDocument/references", {
        textDocument: { uri },
        position: input.position,
        context: { includeDeclaration: true },
      });
      const normalized = normalizeLocations(raw, (abs) => mapHostPath(canonicalCwd, abs));
      return {
        locations: [...normalized.locations],
        ...(normalized.truncated ? { truncated: true } : {}),
      };
    },
  );

  const hover: LspManager["Service"]["hover"] = Effect.fn("LspManager.hover")(function* (input) {
    const { canonicalCwd, client } = yield* requireReadyClient(
      "lsp.hover",
      input.cwd,
      input.languageId,
    );
    if (client === null) return { contents: null };
    const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
    const raw = yield* client.request("textDocument/hover", {
      textDocument: { uri },
      position: input.position,
    });
    return normalizeHover(raw);
  });

  const documentSymbols: LspManager["Service"]["documentSymbols"] = Effect.fn(
    "LspManager.documentSymbols",
  )(function* (input) {
    const { canonicalCwd, client } = yield* requireReadyClient(
      "lsp.documentSymbols",
      input.cwd,
      input.languageId,
    );
    if (client === null) return { symbols: [] };
    const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
    const raw = yield* client.request("textDocument/documentSymbol", {
      textDocument: { uri },
    });
    return { symbols: [...normalizeDocumentSymbols(raw)] };
  });

  const LSP_COMPLETION_KIND_MAP: Readonly<Record<number, string>> = {
    2: "method",
    3: "function",
    4: "constructor",
    5: "property",
    6: "variable",
    7: "class",
    8: "interface",
    9: "namespace",
    10: "property",
    13: "enum",
    14: "keyword",
    15: "text",
    21: "constant",
    22: "type",
  };

  const completion: LspManager["Service"]["completion"] = Effect.fn("LspManager.completion")(
    function* (input) {
      const { canonicalCwd, client } = yield* requireReadyClient(
        "lsp.completion",
        input.cwd,
        input.languageId,
      );
      if (client === null) return { items: [], isIncomplete: false };
      const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
      const raw = yield* client
        .request(
          "textDocument/completion",
          {
            textDocument: { uri },
            position: input.position,
          },
          5_000,
        )
        .pipe(Effect.orElseSucceed(() => null));
      if (!raw || typeof raw !== "object") return { items: [], isIncomplete: false };
      const rawItems = Array.isArray(raw)
        ? raw
        : Array.isArray((raw as { items?: unknown }).items)
          ? (raw as { items: unknown[] }).items
          : [];
      const isIncomplete =
        !Array.isArray(raw) && Boolean((raw as { isIncomplete?: unknown }).isIncomplete);
      const items: LspCompletionItem[] = [];
      for (const entry of rawItems.slice(0, 60)) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const label = typeof rec.label === "string" ? rec.label.trim() : "";
        if (!label) continue;
        const kindNum = typeof rec.kind === "number" ? rec.kind : undefined;
        const detail = typeof rec.detail === "string" ? rec.detail.trim() : undefined;
        const rawDoc = rec.documentation;
        const documentation =
          typeof rawDoc === "string"
            ? rawDoc
            : rawDoc &&
                typeof rawDoc === "object" &&
                typeof (rawDoc as { value?: unknown }).value === "string"
              ? (rawDoc as { value: string }).value
              : undefined;
        const insertText =
          typeof rec.insertText === "string" && rec.insertText.length > 0
            ? rec.insertText.replace(/\$\{\d+:?([^}]*)\}/gu, "$1").replace(/\$\d+/gu, "")
            : undefined;
        items.push({
          label,
          ...(kindNum !== undefined && LSP_COMPLETION_KIND_MAP[kindNum]
            ? { kind: LSP_COMPLETION_KIND_MAP[kindNum] }
            : {}),
          ...(detail ? { detail } : {}),
          ...(documentation ? { documentation } : {}),
          ...(insertText ? { insertText } : {}),
        });
      }
      return { items, isIncomplete };
    },
  );

  const workspaceSymbols: LspManager["Service"]["workspaceSymbols"] = Effect.fn(
    "LspManager.workspaceSymbols",
  )(function* (input) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.workspaceSymbols", input.cwd);
    const results: LspWorkspaceSymbol[] = [];
    for (const server of servers.values()) {
      if (server.cwd !== canonicalCwd || server.client === null) continue;
      const raw = yield* server.client
        .request("workspace/symbol", { query: input.query }, 5_000)
        .pipe(Effect.orElseSucceed(() => null));
      if (!Array.isArray(raw)) continue;
      for (const entry of raw) {
        if (results.length >= 60) break;
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const name = typeof rec.name === "string" ? rec.name.trim() : "";
        const loc = rec.location;
        if (!name || !loc) continue;
        const normalized = normalizeLocations(loc, (abs) => mapHostPath(canonicalCwd, abs))
          .locations[0];
        if (!normalized) continue;
        const kindNum = typeof rec.kind === "number" ? rec.kind : 0;
        const kind =
          kindNum === 5
            ? "class"
            : kindNum === 23
              ? "struct"
              : kindNum === 11
                ? "interface"
                : kindNum === 6
                  ? "method"
                  : kindNum === 9
                    ? "constructor"
                    : kindNum === 12
                      ? "function"
                      : kindNum === 3
                        ? "namespace"
                        : kindNum === 2
                          ? "module"
                          : kindNum === 10
                            ? "enum"
                            : kindNum === 14
                              ? "constant"
                              : kindNum === 8
                                ? "field"
                                : kindNum === 7
                                  ? "property"
                                  : kindNum === 13
                                    ? "variable"
                                    : "other";
        const containerName =
          typeof rec.containerName === "string" && rec.containerName.trim()
            ? rec.containerName.trim()
            : undefined;
        results.push({
          name,
          kind,
          ...(containerName ? { containerName } : {}),
          location: normalized,
        });
      }
    }
    return { symbols: results };
  });

  const normalizeTextEdits = (raw: unknown): ReadonlyArray<LspTextEdit> => {
    if (!Array.isArray(raw)) return [];
    const edits: LspTextEdit[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const range = rec.range as Record<string, unknown> | undefined;
      const start = range?.start as Record<string, unknown> | undefined;
      const end = range?.end as Record<string, unknown> | undefined;
      if (
        typeof start?.line !== "number" ||
        typeof start?.character !== "number" ||
        typeof end?.line !== "number" ||
        typeof end?.character !== "number" ||
        typeof rec.newText !== "string"
      ) {
        continue;
      }
      edits.push({
        range: {
          start: {
            line: Math.max(0, Math.floor(start.line)),
            character: Math.max(0, Math.floor(start.character)),
          },
          end: {
            line: Math.max(0, Math.floor(end.line)),
            character: Math.max(0, Math.floor(end.character)),
          },
        },
        newText: rec.newText,
      });
    }
    return edits;
  };

  const signatureHelp: LspManager["Service"]["signatureHelp"] = Effect.fn(
    "LspManager.signatureHelp",
  )(function* (input) {
    const { canonicalCwd, client } = yield* requireReadyClient(
      "lsp.signatureHelp",
      input.cwd,
      input.languageId,
    );
    if (client === null) return { label: null, parameters: [] };
    const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
    const raw = yield* client
      .request(
        "textDocument/signatureHelp",
        { textDocument: { uri }, position: input.position },
        3_000,
      )
      .pipe(Effect.orElseSucceed(() => null));
    if (!raw || typeof raw !== "object") return { label: null, parameters: [] };
    const rec = raw as Record<string, unknown>;
    const signatures = Array.isArray(rec.signatures) ? rec.signatures : [];
    const activeSigIdx =
      typeof rec.activeSignature === "number" && rec.activeSignature >= 0
        ? Math.min(rec.activeSignature, Math.max(0, signatures.length - 1))
        : 0;
    const activeSig = signatures[activeSigIdx] as Record<string, unknown> | undefined;
    if (!activeSig || typeof activeSig.label !== "string" || !activeSig.label.trim()) {
      return { label: null, parameters: [] };
    }
    const rawDoc = activeSig.documentation;
    const documentation =
      typeof rawDoc === "string"
        ? rawDoc
        : rawDoc &&
            typeof rawDoc === "object" &&
            typeof (rawDoc as { value?: unknown }).value === "string"
          ? (rawDoc as { value: string }).value
          : undefined;
    const rawParams = Array.isArray(activeSig.parameters) ? activeSig.parameters : [];
    const parameters: LspSignatureParameter[] = [];
    for (const param of rawParams) {
      if (!param || typeof param !== "object") continue;
      const label = (param as { label?: unknown }).label;
      if (typeof label === "string") {
        parameters.push({ label });
      } else if (
        Array.isArray(label) &&
        label.length === 2 &&
        typeof label[0] === "number" &&
        typeof label[1] === "number"
      ) {
        parameters.push({ label: activeSig.label.slice(label[0], label[1]) });
      }
    }
    const activeParameter =
      typeof activeSig.activeParameter === "number"
        ? Math.max(0, Math.floor(activeSig.activeParameter))
        : typeof rec.activeParameter === "number"
          ? Math.max(0, Math.floor(rec.activeParameter))
          : undefined;
    return {
      label: activeSig.label,
      ...(documentation ? { documentation } : {}),
      ...(activeParameter !== undefined ? { activeParameter } : {}),
      parameters,
    };
  });

  const formatDocument: LspManager["Service"]["formatDocument"] = Effect.fn(
    "LspManager.formatDocument",
  )(function* (input) {
    const { canonicalCwd, client } = yield* requireReadyClient(
      "lsp.formatDocument",
      input.cwd,
      input.languageId,
    );
    if (client === null) return { edits: [] };
    const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
    const raw = yield* client
      .request(
        "textDocument/formatting",
        {
          textDocument: { uri },
          options: {
            tabSize: input.tabSize ?? 2,
            insertSpaces: input.insertSpaces ?? true,
          },
        },
        5_000,
      )
      .pipe(Effect.orElseSucceed(() => null));
    return { edits: normalizeTextEdits(raw) };
  });

  const codeActions: LspManager["Service"]["codeActions"] = Effect.fn("LspManager.codeActions")(
    function* (input) {
      const { canonicalCwd, client } = yield* requireReadyClient(
        "lsp.codeActions",
        input.cwd,
        input.languageId,
      );
      if (client === null) return { actions: [] };
      const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
      const raw = yield* client
        .request(
          "textDocument/codeAction",
          {
            textDocument: { uri },
            range: input.range,
            context: { diagnostics: [] },
          },
          5_000,
        )
        .pipe(Effect.orElseSucceed(() => null));
      if (!Array.isArray(raw)) return { actions: [] };
      const actions: LspCodeAction[] = [];
      for (const entry of raw.slice(0, 20)) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const title = typeof rec.title === "string" ? rec.title.trim() : "";
        if (!title) continue;
        const editObj = rec.edit as Record<string, unknown> | undefined;
        let rawEdits: unknown = null;
        if (editObj && typeof editObj === "object") {
          const changes = editObj.changes as Record<string, unknown> | undefined;
          if (changes && Array.isArray(changes[uri])) {
            rawEdits = changes[uri];
          } else if (Array.isArray(editObj.documentChanges)) {
            for (const change of editObj.documentChanges) {
              if (!change || typeof change !== "object") continue;
              const td = (change as { textDocument?: { uri?: unknown } }).textDocument;
              if (td?.uri === uri && Array.isArray((change as { edits?: unknown }).edits)) {
                rawEdits = (change as { edits: unknown[] }).edits;
                break;
              }
            }
          }
        }
        const edits = normalizeTextEdits(rawEdits);
        if (edits.length === 0) continue;
        const kind = typeof rec.kind === "string" && rec.kind.trim() ? rec.kind.trim() : undefined;
        actions.push({
          title,
          ...(kind ? { kind } : {}),
          edits,
        });
      }
      return { actions };
    },
  );

  const rename: LspManager["Service"]["rename"] = Effect.fn("LspManager.rename")(function* (input) {
    const { canonicalCwd, client } = yield* requireReadyClient(
      "lsp.rename",
      input.cwd,
      input.languageId,
    );
    if (client === null) return { fileEdits: [] };
    const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
    const raw = yield* client
      .request(
        "textDocument/rename",
        {
          textDocument: { uri },
          position: input.position,
          newName: input.newName,
        },
        8_000,
      )
      .pipe(Effect.orElseSucceed(() => null));
    if (!raw || typeof raw !== "object") return { fileEdits: [] };
    const editObj = raw as Record<string, unknown>;
    const byPath = new Map<string, LspTextEdit[]>();
    const pushUriEdits = (targetUri: string, rawEdits: unknown) => {
      const absPath = fileUriToPath(targetUri);
      if (!absPath) return;
      const mapped = mapHostPath(canonicalCwd, absPath);
      if (mapped.external) return;
      const edits = normalizeTextEdits(rawEdits);
      if (edits.length === 0) return;
      const existing = byPath.get(mapped.path) ?? [];
      existing.push(...edits);
      byPath.set(mapped.path, existing);
    };
    const changes = editObj.changes as Record<string, unknown> | undefined;
    if (changes && typeof changes === "object") {
      for (const [targetUri, rawEdits] of Object.entries(changes)) {
        pushUriEdits(targetUri, rawEdits);
      }
    } else if (Array.isArray(editObj.documentChanges)) {
      for (const change of editObj.documentChanges) {
        if (!change || typeof change !== "object") continue;
        const td = (change as { textDocument?: { uri?: unknown } }).textDocument;
        if (typeof td?.uri === "string") {
          pushUriEdits(td.uri, (change as { edits?: unknown }).edits);
        }
      }
    }
    const fileEdits: LspFileTextEdits[] = [];
    for (const [relPath, edits] of byPath.entries()) {
      fileEdits.push({ path: relPath, edits });
    }
    return { fileEdits };
  });

  const inlayHints: LspManager["Service"]["inlayHints"] = Effect.fn("LspManager.inlayHints")(
    function* (input) {
      const { canonicalCwd, client } = yield* requireReadyClient(
        "lsp.inlayHints",
        input.cwd,
        input.languageId,
      );
      if (client === null) return { hints: [] };
      const uri = pathToFileUri(resolveAbsoluteDocPath(canonicalCwd, input.path));
      const raw = yield* client
        .request("textDocument/inlayHint", { textDocument: { uri }, range: input.range }, 4_000)
        .pipe(Effect.orElseSucceed(() => null));
      if (!Array.isArray(raw)) return { hints: [] };
      const hints: LspInlayHint[] = [];
      for (const entry of raw.slice(0, 200)) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const pos = rec.position as Record<string, unknown> | undefined;
        if (typeof pos?.line !== "number" || typeof pos?.character !== "number") continue;
        const rawLabel = rec.label;
        const label = (
          typeof rawLabel === "string"
            ? rawLabel
            : Array.isArray(rawLabel)
              ? rawLabel
                  .map((part) =>
                    part &&
                    typeof part === "object" &&
                    typeof (part as { value?: unknown }).value === "string"
                      ? (part as { value: string }).value
                      : "",
                  )
                  .join("")
              : ""
        ).trim();
        if (!label) continue;
        const kind = rec.kind === 1 ? "type" : rec.kind === 2 ? "parameter" : undefined;
        hints.push({
          position: {
            line: Math.max(0, Math.floor(pos.line)),
            character: Math.max(0, Math.floor(pos.character)),
          },
          label,
          ...(kind ? { kind } : {}),
        });
      }
      return { hints };
    },
  );

  const getGpuStats: LspManager["Service"]["getGpuStats"] = yield* Effect.gen(function* () {
    const queryArgs = [
      "--query-gpu=index,name,memory.used,memory.total,utilization.gpu,temperature.gpu,power.draw",
      "--format=csv,noheader,nounits",
    ];
    let out: string | null = null;
    for (const candidate of [
      "nvidia-smi",
      "/usr/bin/nvidia-smi",
      "/usr/local/nvidia/bin/nvidia-smi",
    ]) {
      const result = yield* spawner.string(ChildProcess.make(candidate, queryArgs)).pipe(
        Effect.timeoutOption(Duration.seconds(5)),
        Effect.map((opt) => (opt._tag === "Some" ? opt.value : null)),
        Effect.orElseSucceed(() => null),
      );
      if (result && result.trim().length > 0) {
        out = result;
        break;
      }
    }
    if (!out) return { available: false, gpus: [] };
    const gpus: GpuDeviceMetrics[] = [];
    for (const line of out.split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(",").map((p) => p.trim());
      if (parts.length < 4) continue;
      const index = Number.parseInt(parts[0] ?? "", 10);
      const name = parts[1] ?? "";
      const rawMemoryUsed = Number.parseFloat(parts[2] ?? "");
      const memoryTotalMiB = Number.parseFloat(parts[3] ?? "");
      const rawUtil = Number.parseFloat(parts[4] ?? "");
      const rawTemp = Number.parseFloat(parts[5] ?? "");
      const powerDrawW = parts[6] !== undefined ? Number.parseFloat(parts[6]) : Number.NaN;
      if (
        !Number.isInteger(index) ||
        index < 0 ||
        !name ||
        !Number.isFinite(memoryTotalMiB) ||
        memoryTotalMiB <= 0
      ) {
        continue;
      }
      const memoryUsedMiB = Number.isFinite(rawMemoryUsed) ? Math.max(0, rawMemoryUsed) : 0;
      const utilizationPercent = Number.isFinite(rawUtil) ? Math.min(100, Math.max(0, rawUtil)) : 0;
      const temperatureC = Number.isFinite(rawTemp) ? rawTemp : 0;
      gpus.push({
        index,
        name,
        memoryUsedMiB,
        memoryTotalMiB,
        utilizationPercent,
        temperatureC,
        ...(Number.isFinite(powerDrawW) ? { powerDrawW } : {}),
      });
    }
    return { available: gpus.length > 0, gpus };
  }).pipe(Effect.cachedWithTTL(Duration.seconds(2)));

  // Share simultaneous requests from multiple windows. Disk usage is specific to the workspace.
  const cpuCores = Math.max(1, NodeOS.cpus().length);
  const readSystemStats = Effect.fn("LspManager.getSystemStats")(function* (targetPath: string) {
    const loadAvg1m = NodeOS.loadavg()[0] ?? 0;
    const cpuPercent = Math.min(100, Math.max(0, Math.round((loadAvg1m / cpuCores) * 100)));
    const totalBytes = NodeOS.totalmem();
    const memoryTotalMiB = Math.round(totalBytes / (1024 * 1024));
    let availableBytes = NodeOS.freemem();
    const memInfo = yield* fileSystem
      .readFileString("/proc/meminfo")
      .pipe(Effect.orElseSucceed(() => ""));
    if (memInfo) {
      const match = /^MemAvailable:\s+(\d+)\s+kB$/mu.exec(memInfo);
      if (match?.[1]) {
        const kb = Number.parseInt(match[1], 10);
        if (Number.isFinite(kb) && kb >= 0) availableBytes = kb * 1024;
      }
    }
    const memoryUsedMiB = Math.max(
      0,
      Math.round((totalBytes - Math.min(totalBytes, availableBytes)) / (1024 * 1024)),
    );
    const dfOut = yield* spawner.string(ChildProcess.make("df", ["-kP", targetPath])).pipe(
      Effect.timeoutOption(Duration.seconds(2)),
      Effect.map((opt) => (opt._tag === "Some" ? opt.value : "")),
      Effect.orElseSucceed(() => ""),
    );
    let disk: SystemDiskMetrics | undefined;
    const lines = dfOut
      .split(/\r?\n/u)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length >= 2) {
      const cols = lines[lines.length - 1]!.split(/\s+/u);
      const totalKiB = Number.parseInt(cols[1] ?? "", 10);
      const usedKiB = Number.parseInt(cols[2] ?? "", 10);
      const pctStr = (cols[4] ?? "").replace("%", "");
      const usePercent = Number.parseInt(pctStr, 10);
      const mountPath = cols.slice(5).join(" ") || targetPath;
      if (Number.isFinite(totalKiB) && totalKiB > 0 && Number.isFinite(usedKiB)) {
        disk = {
          mountPath,
          usedGiB: Math.round((usedKiB / (1024 * 1024)) * 10) / 10,
          totalGiB: Math.round((totalKiB / (1024 * 1024)) * 10) / 10,
          usePercent: Number.isFinite(usePercent)
            ? Math.min(100, Math.max(0, usePercent))
            : Math.round((usedKiB / totalKiB) * 100),
        };
      }
    }
    return {
      cpuCores,
      loadAvg1m: Math.round(loadAvg1m * 100) / 100,
      cpuPercent,
      memoryUsedMiB,
      memoryTotalMiB,
      ...(disk ? { disk } : {}),
    };
  });

  const systemStats = yield* Cache.make({
    capacity: 32,
    lookup: readSystemStats,
    timeToLive: Duration.seconds(2),
  });
  const getSystemStats: LspManager["Service"]["getSystemStats"] = (input) =>
    Cache.get(systemStats, input.cwd?.trim() || "/");

  const listProcesses: LspManager["Service"]["listProcesses"] = Effect.gen(function* () {
    const [psOut, gpuOut] = yield* Effect.all([
      spawner
        .string(
          ChildProcess.make("ps", ["-eo", "pid=,user=,%cpu=,%mem=,rss=,args=", "--sort=-%cpu"]),
        )
        .pipe(
          Effect.timeoutOption(Duration.seconds(3)),
          Effect.map((opt) => (opt._tag === "Some" ? opt.value : "")),
          Effect.orElseSucceed(() => ""),
        ),
      spawner
        .string(
          ChildProcess.make("nvidia-smi", [
            "--query-compute-apps=pid,used_memory",
            "--format=csv,noheader,nounits",
          ]),
        )
        .pipe(
          Effect.timeoutOption(Duration.seconds(2)),
          Effect.map((opt) => (opt._tag === "Some" ? opt.value : "")),
          Effect.orElseSucceed(() => ""),
        ),
    ]);

    const gpuMemByPid = new Map<number, number>();
    for (const line of gpuOut.split(/\r?\n/u)) {
      const parts = line.split(",").map((p) => p.trim());
      if (parts.length < 2) continue;
      const pid = Number.parseInt(parts[0] ?? "", 10);
      const mem = Number.parseFloat(parts[1] ?? "");
      if (Number.isInteger(pid) && pid > 0 && Number.isFinite(mem)) {
        gpuMemByPid.set(pid, (gpuMemByPid.get(pid) ?? 0) + mem);
      }
    }

    const parsed: HostProcessEntry[] = [];
    for (const line of psOut.split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const match = /^(\d+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(.+)$/u.exec(trimmed);
      if (!match) continue;
      const pid = Number.parseInt(match[1] ?? "", 10);
      const user = match[2] ?? "";
      const cpuPercent = Number.parseFloat(match[3] ?? "");
      const memPercent = Number.parseFloat(match[4] ?? "");
      const rssKiB = Number.parseInt(match[5] ?? "", 10);
      const command = (match[6] ?? "").trim().slice(0, 240);
      if (
        !Number.isInteger(pid) ||
        pid <= 1 ||
        !user ||
        !command ||
        !Number.isFinite(cpuPercent) ||
        !Number.isFinite(memPercent)
      ) {
        continue;
      }
      const gpuMemoryMiB = gpuMemByPid.get(pid);
      parsed.push({
        pid,
        user,
        cpuPercent,
        memPercent,
        rssMiB: Math.round(rssKiB / 1024),
        ...(gpuMemoryMiB !== undefined ? { gpuMemoryMiB } : {}),
        command,
      });
    }

    // Bubble GPU compute processes to the top, then top CPU processes.
    const gpuProcs = parsed.filter((p) => p.gpuMemoryMiB !== undefined);
    const otherProcs = parsed.filter((p) => p.gpuMemoryMiB === undefined).slice(0, 30);
    return { processes: [...gpuProcs, ...otherProcs] };
  });

  const killProcess: LspManager["Service"]["killProcess"] = Effect.fn("LspManager.killProcess")(
    (input) =>
      Effect.sync(() => {
        if (!Number.isInteger(input.pid) || input.pid <= 1 || input.pid === process.pid) {
          return { ok: false, error: "Refusing to signal protected process PID." };
        }
        try {
          process.kill(input.pid, input.signal ?? "SIGTERM");
          return { ok: true };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }),
  );

  const runShellInCwd = Effect.fn("LspManager.runShellInCwd")(function* (
    cwd: string,
    command: string,
    timeoutSeconds: number,
  ) {
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* spawner.spawn(
          ChildProcess.make("sh", ["-lc", command], {
            cwd,
            stdout: "pipe",
            stderr: "pipe",
          }),
        );
        const [stdout, stderr, exitCode] = yield* Effect.all(
          [
            Stream.mkString(Stream.decodeText(handle.stdout)),
            Stream.mkString(Stream.decodeText(handle.stderr)),
            handle.exitCode,
          ],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.timeoutOption(Duration.seconds(timeoutSeconds)),
          Effect.map((opt) =>
            opt._tag === "Some"
              ? opt.value
              : (["", `Timed out after ${timeoutSeconds}s.`, 124] as const),
          ),
        );
        return {
          exitCode: Number(exitCode),
          stdout: stdout.slice(0, 65_536),
          stderr: stderr.slice(0, 65_536),
        };
      }),
    ).pipe(
      Effect.orElseSucceed(() => ({
        exitCode: 1,
        stdout: "",
        stderr: "Failed to spawn shell command.",
      })),
    );
  });

  const generateCompileCommands: LspManager["Service"]["generateCompileCommands"] = Effect.fn(
    "LspManager.generateCompileCommands",
  )(function* (input) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.generateCompileCommands", input.cwd);
    const hasCmake = yield* fileSystem
      .exists(path.join(canonicalCwd, "CMakeLists.txt"))
      .pipe(Effect.orElseSucceed(() => false));
    if (!hasCmake) {
      return {
        ok: false,
        output: "No CMakeLists.txt found in workspace root.",
      };
    }
    const result = yield* runShellInCwd(
      canonicalCwd,
      "cmake -S . -B build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON",
      90,
    );
    const buildDir = path.join(canonicalCwd, "build");
    const hasDb = yield* fileSystem
      .exists(path.join(buildDir, "compile_commands.json"))
      .pipe(Effect.orElseSucceed(() => false));
    if (result.exitCode === 0 && hasDb) {
      yield* restartServer({
        cwd: canonicalCwd,
        serverKey: "clangd",
        compileCommandsDir: buildDir,
      }).pipe(Effect.ignore);
      return {
        ok: true,
        compileCommandsDir: buildDir,
        output: (result.stdout || result.stderr).slice(-2_000),
      };
    }
    return {
      ok: false,
      output: (result.stderr || result.stdout || `cmake exited with code ${result.exitCode}`).slice(
        -2_000,
      ),
    };
  });

  const runSnippet: LspManager["Service"]["runSnippet"] = Effect.fn("LspManager.runSnippet")(
    function* (input) {
      const canonicalCwd = yield* assertWorkspaceBoundCwd("server.runSnippet", input.cwd);
      return yield* runShellInCwd(canonicalCwd, input.command, 30);
    },
  );

  const runGitArgs = Effect.fn("LspManager.runGitArgs")(function* (
    cwd: string,
    args: ReadonlyArray<string>,
  ) {
    const out = yield* spawner.string(ChildProcess.make("git", ["-C", cwd, ...args])).pipe(
      Effect.timeoutOption(Duration.seconds(15)),
      Effect.map((opt) => (opt._tag === "Some" ? opt.value : null)),
      Effect.result,
    );
    if (out._tag === "Failure") {
      return {
        ok: false as const,
        stdout: "",
        error: out.failure instanceof Error ? out.failure.message : String(out.failure),
      };
    }
    if (out.success === null) {
      return { ok: false as const, stdout: "", error: "git command timed out." };
    }
    return { ok: true as const, stdout: out.success };
  });

  const gitWorkingTreeState: LspManager["Service"]["gitWorkingTreeState"] = Effect.fn(
    "LspManager.gitWorkingTreeState",
  )(function* (input) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd("server.gitWorkingTreeState", input.cwd);
    const res = yield* runGitArgs(canonicalCwd, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
    ]);
    if (!res.ok) return { staged: [], unstaged: [] };
    const staged: GitWorkingTreeFileEntry[] = [];
    const unstaged: GitWorkingTreeFileEntry[] = [];
    const tokens = res.stdout.split("\0");
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (!token || token.length < 4) continue;
      const x = token[0] ?? " ";
      const y = token[1] ?? " ";
      const filePath = token.slice(3);
      if (x === "R" || x === "C" || y === "R" || y === "C") {
        // Rename/copy in porcelain -z emits the original path as the next NUL token.
        i += 1;
      }
      if (!filePath.trim()) continue;
      if (x === "?" && y === "?") {
        unstaged.push({ path: filePath, status: "?", untracked: true });
        continue;
      }
      if (x !== " " && x !== "!") {
        staged.push({ path: filePath, status: x });
      }
      if (y !== " " && y !== "!") {
        unstaged.push({ path: filePath, status: y });
      }
    }
    return { staged, unstaged };
  });

  const gitWorkingTreeAction: LspManager["Service"]["gitWorkingTreeAction"] = Effect.fn(
    "LspManager.gitWorkingTreeAction",
  )(function* (input) {
    const canonicalCwd = yield* assertWorkspaceBoundCwd("server.gitWorkingTreeAction", input.cwd);
    const paths = (input.paths ?? []).filter((p) => p.trim().length > 0);
    if (input.action === "stage") {
      const args = paths.length > 0 ? ["add", "--", ...paths] : ["add", "-A"];
      const res = yield* runGitArgs(canonicalCwd, args);
      return res.ok ? { ok: true } : { ok: false, error: res.error };
    }
    if (input.action === "unstage") {
      const args = paths.length > 0 ? ["reset", "HEAD", "--", ...paths] : ["reset", "HEAD"];
      const res = yield* runGitArgs(canonicalCwd, args);
      if (res.ok) return { ok: true };
      // Fallback for repositories with an unborn HEAD (initial commit not yet made).
      const fallbackArgs =
        paths.length > 0 ? ["rm", "--cached", "--", ...paths] : ["rm", "-r", "--cached", "."];
      const fallback = yield* runGitArgs(canonicalCwd, fallbackArgs);
      return fallback.ok ? { ok: true } : { ok: false, error: fallback.error };
    }
    // action === "discard"
    if (paths.length > 0) {
      const checkout = yield* runGitArgs(canonicalCwd, ["checkout", "--", ...paths]);
      const clean = yield* runGitArgs(canonicalCwd, ["clean", "-fd", "--", ...paths]);
      return checkout.ok || clean.ok
        ? { ok: true }
        : { ok: false, error: checkout.error || clean.error };
    }
    const checkoutAll = yield* runGitArgs(canonicalCwd, ["checkout", "--", "."]);
    const cleanAll = yield* runGitArgs(canonicalCwd, ["clean", "-fd"]);
    return checkoutAll.ok && cleanAll.ok
      ? { ok: true }
      : {
          ok: false,
          error: !checkoutAll.ok ? checkoutAll.error : !cleanAll.ok ? cleanAll.error : undefined,
        };
  });

  const diagnostics: LspManager["Service"]["diagnostics"] = Effect.fn("LspManager.diagnostics")(
    function* (input) {
      const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.diagnostics", input.cwd);
      const entries: LspDiagnosticsEntry[] = [];
      for (const server of servers.values()) {
        if (server.cwd !== canonicalCwd) continue;
        for (const diag of server.diagnosticsByUri.values()) {
          if (input.path !== undefined && diag.path !== input.path) continue;
          entries.push(diag);
        }
      }
      return { entries };
    },
  );

  const subscribeEvents: LspManager["Service"]["subscribeEvents"] = (input) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const canonicalCwd = yield* assertWorkspaceBoundCwd("lsp.subscribeEvents", input.cwd);
        const initialStatuses = (yield* status({ cwd: canonicalCwd })).statuses.map(
          (item): LspStreamEvent => ({ type: "status", status: item }),
        );
        const initialDiags = (yield* diagnostics({ cwd: canonicalCwd })).entries.map(
          (entry): LspStreamEvent => ({ type: "diagnostics", entry }),
        );
        const live = Stream.fromPubSub(eventsPubSub).pipe(
          Stream.filter((event) =>
            event.type === "status"
              ? event.status.cwd === canonicalCwd
              : event.entry.cwd === canonicalCwd,
          ),
        );
        return Stream.concat(Stream.fromIterable([...initialStatuses, ...initialDiags]), live);
      }),
    );

  return LspManager.of({
    status,
    ensureServer,
    installServer,
    restartServer,
    listEnvironments,
    syncDocument,
    definition,
    references,
    hover,
    documentSymbols,
    completion,
    workspaceSymbols,
    signatureHelp,
    formatDocument,
    codeActions,
    rename,
    inlayHints,
    getGpuStats,
    getSystemStats,
    listProcesses,
    killProcess,
    generateCompileCommands,
    runSnippet,
    gitWorkingTreeState,
    gitWorkingTreeAction,
    diagnostics,
    subscribeEvents,
  });
});

export const layerWithoutDependencies = Layer.effect(LspManager, make);
export const layer = layerWithoutDependencies.pipe(Layer.provide(LspInstaller.layer));
