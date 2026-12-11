import {
  LocalAgentProxyError,
  type LocalAgentProxyMintTokenResult,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  type ProviderInstanceId,
  type RemoteWorkspaceRegisterTargetInput,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as RemoteWorkspaceBridge from "../remoteWorkspace/RemoteWorkspaceBridge.ts";
import { isLocalProxyInstanceId } from "./RemoteLocalProxyStore.ts";

interface HostedProxySession {
  readonly proxySessionId: string;
  readonly remoteCwd: string;
  readonly remoteLabel: string;
  readonly localCwd: string;
  readonly runtime: ProviderAdapter.ProviderAdapterV2SessionRuntime;
  readonly scope: Scope.Closeable;
}

export class LocalAgentProxyHost extends Context.Service<
  LocalAgentProxyHost,
  {
    readonly mintToken: Effect.Effect<LocalAgentProxyMintTokenResult, LocalAgentProxyError>;
    readonly verifyToken: (token: string | undefined) => Effect.Effect<boolean>;
    readonly openSession: (input: {
      readonly localInstanceId: ProviderInstanceId;
      readonly remoteCwd: string;
      readonly remoteTarget?: RemoteWorkspaceRegisterTargetInput | undefined;
      readonly input: ProviderAdapter.ProviderAdapterV2OpenSessionInput;
    }) => Effect.Effect<
      {
        readonly proxySessionId: string;
        readonly providerSession: OrchestrationV2ProviderSession;
      },
      LocalAgentProxyError
    >;
    readonly getEventStream: (
      proxySessionId: string,
    ) => Effect.Effect<Stream.Stream<
      ProviderAdapter.ProviderAdapterV2Event,
      LocalAgentProxyError
    > | null>;
    readonly ensureThread: (
      proxySessionId: string,
      input: ProviderAdapter.ProviderAdapterV2EnsureThreadInput,
    ) => Effect.Effect<OrchestrationV2ProviderThread, LocalAgentProxyError>;
    readonly resumeThread: (
      proxySessionId: string,
      input: Parameters<ProviderAdapter.ProviderAdapterV2SessionRuntime["resumeThread"]>[0],
    ) => Effect.Effect<OrchestrationV2ProviderThread, LocalAgentProxyError>;
    readonly startTurn: (
      proxySessionId: string,
      input: ProviderAdapter.ProviderAdapterV2TurnInput,
    ) => Effect.Effect<void, LocalAgentProxyError>;
    readonly steerTurn: (
      proxySessionId: string,
      input: ProviderAdapter.ProviderAdapterV2SteerInput,
    ) => Effect.Effect<void, LocalAgentProxyError>;
    readonly interruptTurn: (
      proxySessionId: string,
      input: ProviderAdapter.ProviderAdapterV2InterruptInput,
    ) => Effect.Effect<void, LocalAgentProxyError>;
    readonly respondToRuntimeRequest: (
      proxySessionId: string,
      input: ProviderAdapter.ProviderAdapterV2RuntimeRequestResponseInput,
    ) => Effect.Effect<void, LocalAgentProxyError>;
    readonly closeSession: (proxySessionId: string) => Effect.Effect<void>;
  }
>()("t3/localAgentProxy/LocalAgentProxyHost") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const adapterRegistry = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const remoteWorkspaceBridge = yield* RemoteWorkspaceBridge.RemoteWorkspaceBridge;

  const proxyToken = yield* random.uuidV4();
  const sessions = new Map<string, HostedProxySession>();
  const localProxyCwd = path.join(config.stateDir, "local-proxy-workspace");
  yield* fs.makeDirectory(localProxyCwd, { recursive: true }).pipe(Effect.ignore);

  yield* Scope.addFinalizer(
    yield* Scope.Scope,
    Effect.forEach(
      Array.from(sessions.values()),
      (entry) => Scope.close(entry.scope, Exit.void).pipe(Effect.ignore),
      { discard: true },
    ),
  );

  const requireSession = (
    operation: string,
    proxySessionId: string,
  ): Effect.Effect<HostedProxySession, LocalAgentProxyError> => {
    const entry = sessions.get(proxySessionId);
    if (!entry) {
      return Effect.fail(
        new LocalAgentProxyError({
          operation,
          reason: `Unknown local proxy session '${proxySessionId}'.`,
        }),
      );
    }
    return Effect.succeed(entry);
  };

  return LocalAgentProxyHost.of({
    mintToken: Effect.gen(function* () {
      const providers = yield* providerRegistry.getProviders;
      const readyLocal = providers.filter(
        (provider) =>
          provider.enabled &&
          provider.installed &&
          (provider.status === "ready" ||
            (provider.status === "warning" && provider.models.length > 0)) &&
          !isLocalProxyInstanceId(provider.instanceId),
      );
      return { token: proxyToken, providers: readyLocal };
    }),
    verifyToken: Effect.fn("LocalAgentProxyHost.verifyToken")((token) =>
      Effect.succeed(typeof token === "string" && token.length > 0 && token === proxyToken),
    ),
    openSession: Effect.fn("LocalAgentProxyHost.openSession")(function* (req) {
      if (req.remoteTarget) {
        yield* remoteWorkspaceBridge.registerTarget(req.remoteTarget).pipe(Effect.ignore);
      }
      const adapter = yield* adapterRegistry.get(req.localInstanceId).pipe(
        Effect.mapError(
          (cause) =>
            new LocalAgentProxyError({
              operation: "localAgentProxy.openSession",
              reason: cause.message,
            }),
        ),
      );
      const sessionScope = yield* Scope.make("sequential");
      const localWorkspace = {
        folders: [{ name: "remote-workspace", path: localProxyCwd, isGitRepository: false }],
        extraRoots: [],
      } as const;
      const rewrittenInput: ProviderAdapter.ProviderAdapterV2OpenSessionInput = {
        ...req.input,
        runtimePolicy: {
          ...req.input.runtimePolicy,
          cwd: localProxyCwd,
          workspace: localWorkspace,
        },
      };
      const runtime = yield* adapter.openSession(rewrittenInput).pipe(
        Scope.provide(sessionScope),
        Effect.mapError(
          (cause) =>
            new LocalAgentProxyError({
              operation: "localAgentProxy.openSession",
              reason: cause instanceof Error ? cause.message : String(cause),
            }),
        ),
      );
      const proxySessionId = yield* random.uuidV4();
      sessions.set(proxySessionId, {
        proxySessionId,
        remoteCwd: req.remoteCwd,
        remoteLabel: req.remoteTarget?.label ?? "SSH",
        localCwd: localProxyCwd,
        runtime,
        scope: sessionScope,
      });
      return {
        proxySessionId,
        providerSession: runtime.providerSession,
      };
    }),
    getEventStream: Effect.fn("LocalAgentProxyHost.getEventStream")((proxySessionId) =>
      Effect.sync(() => {
        const entry = sessions.get(proxySessionId);
        if (!entry) return null;
        return entry.runtime.events.pipe(
          Stream.mapError(
            (cause) =>
              new LocalAgentProxyError({
                operation: "localAgentProxy.events",
                reason: cause instanceof Error ? cause.message : String(cause),
              }),
          ),
        );
      }),
    ),
    ensureThread: Effect.fn("LocalAgentProxyHost.ensureThread")(function* (proxySessionId, input) {
      const entry = yield* requireSession("localAgentProxy.ensureThread", proxySessionId);
      return yield* entry.runtime
        .ensureThread({
          ...input,
          runtimePolicy: {
            ...input.runtimePolicy,
            cwd: entry.localCwd,
            workspace: {
              folders: [{ name: "remote-workspace", path: entry.localCwd, isGitRepository: false }],
              extraRoots: [],
            },
          },
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new LocalAgentProxyError({
                operation: "localAgentProxy.ensureThread",
                reason: cause instanceof Error ? cause.message : String(cause),
              }),
          ),
        );
    }),
    resumeThread: Effect.fn("LocalAgentProxyHost.resumeThread")(function* (proxySessionId, input) {
      const entry = yield* requireSession("localAgentProxy.resumeThread", proxySessionId);
      return yield* entry.runtime
        .resumeThread({
          ...input,
          ...(input.runtimePolicy
            ? {
                runtimePolicy: {
                  ...input.runtimePolicy,
                  cwd: entry.localCwd,
                  workspace: {
                    folders: [
                      { name: "remote-workspace", path: entry.localCwd, isGitRepository: false },
                    ],
                    extraRoots: [],
                  },
                },
              }
            : {}),
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new LocalAgentProxyError({
                operation: "localAgentProxy.resumeThread",
                reason: cause instanceof Error ? cause.message : String(cause),
              }),
          ),
        );
    }),
    startTurn: Effect.fn("LocalAgentProxyHost.startTurn")(function* (proxySessionId, input) {
      const entry = yield* requireSession("localAgentProxy.startTurn", proxySessionId);
      const remoteInstruction = `You are a local agent operating on the user's remote SSH workspace (${entry.remoteLabel}) at \`${entry.remoteCwd}\`. Your local working directory (\`${entry.localCwd}\`) is an empty local scratch folder that is NOT visible on the remote SSH host. NEVER use local Read/Write/Edit/Bash/Glob/Grep tools to inspect or create project files, reports, HTML documents, or scripts, because any file written locally cannot be opened by the user in their SSH IDE. ALWAYS use \`remote_read_file\`, \`remote_edit_file\`, \`remote_write_file\`, \`remote_list_files\`, \`remote_search_code\`, \`remote_exec\`, and \`remote_code_intel\` MCP tools targeting \`${entry.remoteCwd}\`, and link files using paths inside \`${entry.remoteCwd}\`.`;
      const existingContext = input.appContext ?? [];
      return yield* entry.runtime
        .startTurn({
          ...input,
          runtimePolicy: {
            ...input.runtimePolicy,
            cwd: entry.localCwd,
            workspace: {
              folders: [{ name: "remote-workspace", path: entry.localCwd, isGitRepository: false }],
              extraRoots: [],
            },
          },
          appContext: [
            ...existingContext,
            { key: "remote-ssh-workspace", text: remoteInstruction },
          ],
        })
        .pipe(
          Effect.mapError(
            (cause) =>
              new LocalAgentProxyError({
                operation: "localAgentProxy.startTurn",
                reason: cause instanceof Error ? cause.message : String(cause),
              }),
          ),
        );
    }),
    steerTurn: Effect.fn("LocalAgentProxyHost.steerTurn")(function* (proxySessionId, input) {
      const entry = yield* requireSession("localAgentProxy.steerTurn", proxySessionId);
      return yield* entry.runtime.steerTurn(input).pipe(
        Effect.mapError(
          (cause) =>
            new LocalAgentProxyError({
              operation: "localAgentProxy.steerTurn",
              reason: cause instanceof Error ? cause.message : String(cause),
            }),
        ),
      );
    }),
    interruptTurn: Effect.fn("LocalAgentProxyHost.interruptTurn")(
      function* (proxySessionId, input) {
        const entry = yield* requireSession("localAgentProxy.interruptTurn", proxySessionId);
        return yield* entry.runtime.interruptTurn(input).pipe(
          Effect.mapError(
            (cause) =>
              new LocalAgentProxyError({
                operation: "localAgentProxy.interruptTurn",
                reason: cause instanceof Error ? cause.message : String(cause),
              }),
          ),
        );
      },
    ),
    respondToRuntimeRequest: Effect.fn("LocalAgentProxyHost.respondToRuntimeRequest")(
      function* (proxySessionId, input) {
        const entry = yield* requireSession(
          "localAgentProxy.respondToRuntimeRequest",
          proxySessionId,
        );
        return yield* entry.runtime.respondToRuntimeRequest(input).pipe(
          Effect.mapError(
            (cause) =>
              new LocalAgentProxyError({
                operation: "localAgentProxy.respondToRuntimeRequest",
                reason: cause instanceof Error ? cause.message : String(cause),
              }),
          ),
        );
      },
    ),
    closeSession: Effect.fn("LocalAgentProxyHost.closeSession")(function* (proxySessionId) {
      const entry = sessions.get(proxySessionId);
      if (!entry) return;
      sessions.delete(proxySessionId);
      yield* Scope.close(entry.scope, Exit.void).pipe(Effect.ignore);
    }),
  });
});

export const layer = Layer.effect(LocalAgentProxyHost, make);
