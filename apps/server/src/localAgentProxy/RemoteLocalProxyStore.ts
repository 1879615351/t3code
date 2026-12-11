import {
  LocalAgentProxyError,
  type LocalAgentProxyRegisterInput,
  type LocalAgentProxyRegisterResult,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { acpSelectionTransition } from "@t3tools/provider-core/server/selectionTransition";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";

const LOCAL_PROXY_INSTANCE_PREFIX = "local-proxy__";
export const LOCAL_PROXY_TOKEN_HEADER = "x-t3-local-proxy-token";

export function isLocalProxyInstanceId(instanceId: string): boolean {
  return instanceId.startsWith(LOCAL_PROXY_INSTANCE_PREFIX);
}

export function unwrapLocalProxyInstanceId(instanceId: ProviderInstanceId): ProviderInstanceId {
  return ProviderInstanceId.make(
    instanceId.startsWith(LOCAL_PROXY_INSTANCE_PREFIX)
      ? instanceId.slice(LOCAL_PROXY_INSTANCE_PREFIX.length)
      : instanceId,
  );
}

export function wrapLocalProxyInstanceId(localInstanceId: ProviderInstanceId): ProviderInstanceId {
  return ProviderInstanceId.make(`${LOCAL_PROXY_INSTANCE_PREFIX}${localInstanceId}`);
}

const LOCAL_PROXY_CAPABILITIES: OrchestrationV2ProviderCapabilities = {
  sessions: {
    supportsMultipleProviderThreadsPerSession: false,
    supportsModelSwitchInSession: true,
    supportsProviderSwitchingViaHandoff: true,
    supportsRuntimeModeSwitchInSession: true,
    pendingRequestsSurviveRestart: false,
  },
  threads: {
    canCreateEmptyThread: true,
    canReadThreadSnapshot: false,
    canRollbackThread: false,
    canForkThread: false,
    canForkFromTurn: false,
    canForkFromSubagentThread: false,
    exposesNativeThreadId: true,
  },
  turns: {
    exposesNativeTurnId: true,
    emitsTurnStarted: true,
    emitsTurnCompleted: true,
    supportsInterrupt: true,
    supportsActiveSteering: true,
    supportsSteeringByInterruptRestart: false,
    supportsQueuedMessages: false,
    terminalStatusQuality: "strong",
  },
  streaming: {
    streamsAssistantText: true,
    streamsReasoning: true,
    streamsToolOutput: true,
    streamsPlanText: true,
    emitsMessageCompleted: true,
  },
  tools: {
    exposesToolItemIds: true,
    emitsToolStarted: true,
    emitsToolCompleted: true,
    emitsToolOutput: true,
    supportsMcpTools: true,
    supportsDynamicToolCallbacks: false,
  },
  approvals: {
    supportsCommandApproval: true,
    supportsFileReadApproval: true,
    supportsFileChangeApproval: true,
    supportsApplyPatchApproval: true,
    approvalsHaveNativeRequestIds: true,
    approvalCallbacksAreLiveOnly: true,
    approvalsCanOriginateFromSubagents: false,
  },
  planning: {
    emitsPlanUpdated: true,
    emitsTodoList: true,
    emitsProposedPlan: true,
    supportsStructuredQuestions: true,
    planDeltasHaveItemIds: true,
  },
  subagents: {
    supportsSubagents: false,
    exposesSubagentThreadIds: false,
    emitsSubagentLifecycle: false,
    canWaitForSubagents: false,
    canCloseSubagents: false,
    canForkSubagentThread: false,
  },
  context: {
    acceptsSystemContext: true,
    acceptsDeveloperContext: true,
    acceptsSyntheticUserContext: true,
    canGenerateSummaries: false,
    canConsumeHandoffSummaries: true,
    supportsDeltaHandoff: false,
    supportsFullThreadHandoff: true,
    maxRecommendedHandoffChars: null,
  },
  checkpointing: {
    appCanCheckpointFilesystem: true,
    supportsNestedCheckpointScopes: false,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
    providerCanReadConversationSnapshot: false,
  },
  identity: {
    nativeThreadIds: "strong",
    nativeTurnIds: "strong",
    nativeItemIds: "strong",
    nativeRequestIds: "strong",
  },
  runtimePolicy: {
    enforcement: "client-boundary",
  },
};

const DATE_TIME_UTC_MARKER = "__t3DateTimeUtc";

export function encodeProxyJson(value: unknown): string {
  return JSON.stringify(value, function (key, val) {
    const raw =
      this !== null && typeof this === "object" ? (this as Record<string, unknown>)[key] : val;
    if (DateTime.isDateTime(raw)) {
      return { [DATE_TIME_UTC_MARKER]: DateTime.formatIso(DateTime.toUtc(raw)) };
    }
    return val;
  });
}

export function decodeProxyJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw, (_key, val) => {
      if (
        val !== null &&
        typeof val === "object" &&
        !Array.isArray(val) &&
        Object.keys(val).length === 1 &&
        typeof (val as Record<string, unknown>)[DATE_TIME_UTC_MARKER] === "string"
      ) {
        return DateTime.makeUnsafe((val as Record<string, string>)[DATE_TIME_UTC_MARKER]!);
      }
      return val;
    }) as T;
  } catch {
    return null;
  }
}

function encodeJson(value: unknown): string {
  return encodeProxyJson(value);
}

function parseJson<T>(raw: string): T | null {
  return decodeProxyJson<T>(raw);
}

interface RegisteredProxyState {
  readonly proxyBaseUrl: string;
  readonly proxyToken: string;
  readonly remoteHttpBaseUrl?: string | undefined;
  readonly remoteBearerToken?: string | undefined;
  readonly remoteLabel?: string | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
}

export class RemoteLocalProxyStore extends Context.Service<
  RemoteLocalProxyStore,
  {
    readonly registerProxy: (
      input: LocalAgentProxyRegisterInput,
    ) => Effect.Effect<LocalAgentProxyRegisterResult, LocalAgentProxyError>;
    readonly getProxiedProviders: Effect.Effect<ReadonlyArray<ServerProvider>>;
    readonly changes: Stream.Stream<ReadonlyArray<ServerProvider>>;
    readonly getAdapter: (
      instanceId: ProviderInstanceId,
    ) => Effect.Effect<ProviderAdapter.ProviderAdapterV2["Service"] | undefined>;
    readonly getMetadata: (instanceId: ProviderInstanceId) => Effect.Effect<
      | {
          readonly driver: ProviderAdapter.ProviderAdapterV2["Service"]["driver"];
          readonly continuationKey: string;
          readonly enabled: boolean;
          readonly capabilities: OrchestrationV2ProviderCapabilities;
        }
      | undefined
    >;
  }
>()("t3/localAgentProxy/RemoteLocalProxyStore") {}

function normalizeBaseUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

const make = Effect.gen(function* () {
  const httpClient = yield* HttpClient.HttpClient;
  const changesPubSub = yield* PubSub.unbounded<ReadonlyArray<ServerProvider>>();
  let state: RegisteredProxyState | null = null;

  const postProxyJson = Effect.fn("RemoteLocalProxyStore.postProxyJson")(function* <T>(
    current: RegisteredProxyState,
    path: string,
    body: unknown,
    timeoutMs = 30_000,
  ) {
    const request = HttpClientRequest.post(`${current.proxyBaseUrl}${path}`).pipe(
      HttpClientRequest.setHeader(LOCAL_PROXY_TOKEN_HEADER, current.proxyToken),
      HttpClientRequest.setHeader("content-type", "application/json"),
      HttpClientRequest.bodyText(encodeJson(body)),
    );
    const response = yield* httpClient.execute(request).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.flatMap((opt) =>
        opt._tag === "Some"
          ? Effect.succeed(opt.value)
          : Effect.fail(
              new LocalAgentProxyError({
                operation: path,
                reason: `Local agent proxy timed out on ${path}.`,
              }),
            ),
      ),
    );
    const text = yield* response.text;
    if (response.status >= 400) {
      const parsedErr = parseJson<{ error?: string }>(text);
      return yield* new LocalAgentProxyError({
        operation: path,
        reason: parsedErr?.error ?? `Local agent proxy returned HTTP ${response.status}.`,
      });
    }
    if (!text.trim()) return undefined as T;
    const parsed = parseJson<T>(text);
    if (parsed === null) {
      return yield* new LocalAgentProxyError({
        operation: path,
        reason: `Invalid JSON from local agent proxy on ${path}.`,
      });
    }
    return parsed;
  });

  const makeAdapter = (
    proxiedProvider: ServerProvider,
  ): ProviderAdapter.ProviderAdapterV2["Service"] => {
    const instanceId = proxiedProvider.instanceId;
    const localInstanceId = unwrapLocalProxyInstanceId(instanceId);
    const driver = proxiedProvider.driver;

    return ProviderAdapter.ProviderAdapterV2.of({
      instanceId,
      driver,
      getCapabilities: Effect.fn("LocalProxyAdapterV2.getCapabilities")(() =>
        Effect.succeed(LOCAL_PROXY_CAPABILITIES),
      ),
      planSelectionTransition: Effect.fn("LocalProxyAdapterV2.planSelectionTransition")((input) =>
        Effect.succeed(acpSelectionTransition(input)),
      ),
      openSession: Effect.fn("LocalProxyAdapterV2.openSession")(function* (input) {
        const current = state;
        if (!current) {
          return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
            driver,
            providerSessionId: input.providerSessionId,
            cause: new Error("Local agent proxy is no longer connected."),
          });
        }
        const remoteCwd =
          input.runtimePolicy.cwd ?? input.runtimePolicy.workspace?.folders[0]?.path ?? "";
        const opened = yield* postProxyJson<{
          readonly proxySessionId: string;
          readonly providerSession: OrchestrationV2ProviderSession;
        }>(current, "/api/local-agent-proxy/sessions/open", {
          localInstanceId,
          remoteCwd,
          remoteTarget:
            current.remoteHttpBaseUrl && current.remoteBearerToken && remoteCwd.length > 0
              ? {
                  targetId: `${current.remoteLabel ?? "ssh"}:${remoteCwd}`,
                  label: current.remoteLabel ?? "SSH",
                  httpBaseUrl: current.remoteHttpBaseUrl,
                  bearerToken: current.remoteBearerToken,
                  cwd: remoteCwd,
                }
              : undefined,
          input: {
            threadId: input.threadId,
            providerSessionId: input.providerSessionId,
            modelSelection: {
              ...input.modelSelection,
              instanceId: localInstanceId,
            },
            runtimePolicy: input.runtimePolicy,
            initialNativeThreadId: input.initialNativeThreadId,
          },
        }).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderAdapter.ProviderAdapterOpenSessionError({
                driver,
                providerSessionId: input.providerSessionId,
                cause,
              }),
          ),
        );

        const proxySessionId = opened.proxySessionId;
        const eventsQueue = yield* Queue.unbounded<
          ProviderAdapter.ProviderAdapterV2Event,
          Cause.Done
        >();
        const scope = yield* Scope.Scope;

        // Stream NDJSON events from the local t3 server back into the remote session queue.
        // Reconnect on transient transport drops while the session scope remains alive so idle
        // SSH reverse-tunnel blips never spuriously fail the session with an unexpected stream close.
        const eventRequest = HttpClientRequest.get(
          `${current.proxyBaseUrl}/api/local-agent-proxy/sessions/${encodeURIComponent(proxySessionId)}/events`,
        ).pipe(HttpClientRequest.setHeader(LOCAL_PROXY_TOKEN_HEADER, current.proxyToken));

        const eventFiber = yield* Effect.gen(function* () {
          let consecutiveFailures = 0;
          while (consecutiveFailures < 5) {
            const outcome = yield* httpClient.execute(eventRequest).pipe(
              Effect.flatMap((response) => {
                if (response.status === 401 || response.status === 404) {
                  return Effect.succeed("closed" as const);
                }
                if (response.status >= 400) {
                  return Effect.succeed("retry" as const);
                }
                consecutiveFailures = 0;
                let buffer = "";
                return response.stream.pipe(
                  Stream.decodeText(),
                  Stream.runForEach((chunk) =>
                    Effect.gen(function* () {
                      buffer += chunk;
                      let newlineIndex = buffer.indexOf("\n");
                      while (newlineIndex >= 0) {
                        const line = buffer.slice(0, newlineIndex).trim();
                        buffer = buffer.slice(newlineIndex + 1);
                        if (line.length > 0) {
                          const event = parseJson<ProviderAdapter.ProviderAdapterV2Event>(line);
                          if (event !== null) {
                            yield* Queue.offer(eventsQueue, event);
                          }
                        }
                        newlineIndex = buffer.indexOf("\n");
                      }
                    }),
                  ),
                  Effect.as("retry" as const),
                );
              }),
              Effect.catchCause(() => Effect.succeed("retry" as const)),
            );
            if (outcome === "closed") {
              break;
            }
            consecutiveFailures += 1;
            yield* Effect.sleep(Duration.seconds(Math.min(consecutiveFailures, 3)));
          }
        }).pipe(
          Effect.ensuring(Queue.end(eventsQueue).pipe(Effect.ignore)),
          Effect.ignore,
          Effect.forkIn(scope),
        );

        yield* Scope.addFinalizer(
          scope,
          Effect.gen(function* () {
            yield* Fiber.interrupt(eventFiber).pipe(Effect.ignore);
            yield* postProxyJson(
              current,
              `/api/local-agent-proxy/sessions/${encodeURIComponent(proxySessionId)}/close`,
              {},
              5_000,
            ).pipe(Effect.ignore);
          }),
        );

        const runtime: ProviderAdapter.ProviderAdapterV2SessionRuntime = {
          instanceId,
          driver,
          providerSessionId: input.providerSessionId,
          providerSession: {
            ...opened.providerSession,
            id: input.providerSessionId,
            driver,
            providerInstanceId: instanceId,
          },
          canResumeAfterRestart: false,
          events: Stream.fromQueue(eventsQueue),
          ensureThread: (ensureInput) =>
            postProxyJson<OrchestrationV2ProviderThread>(
              current,
              `/api/local-agent-proxy/sessions/${encodeURIComponent(proxySessionId)}/ensure-thread`,
              {
                ...ensureInput,
                modelSelection: {
                  ...ensureInput.modelSelection,
                  instanceId: localInstanceId,
                },
              },
            ).pipe(
              Effect.map((pt) => ({ ...pt, driver, providerInstanceId: instanceId })),
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterEnsureThreadError({
                    driver,
                    threadId: ensureInput.threadId,
                    cause,
                  }),
              ),
            ),
          resumeThread: (resumeInput) =>
            postProxyJson<OrchestrationV2ProviderThread>(
              current,
              `/api/local-agent-proxy/sessions/${encodeURIComponent(proxySessionId)}/resume-thread`,
              {
                ...resumeInput,
                providerThread: {
                  ...resumeInput.providerThread,
                  providerInstanceId: localInstanceId,
                },
                ...(resumeInput.modelSelection
                  ? {
                      modelSelection: {
                        ...resumeInput.modelSelection,
                        instanceId: localInstanceId,
                      },
                    }
                  : {}),
              },
            ).pipe(
              Effect.map((pt) => ({ ...pt, driver, providerInstanceId: instanceId })),
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterResumeThreadError({
                    driver,
                    providerSessionId: input.providerSessionId,
                    providerThreadId: resumeInput.providerThread.id,
                    cause,
                  }),
              ),
            ),
          startTurn: (turnInput) =>
            postProxyJson<void>(
              current,
              `/api/local-agent-proxy/sessions/${encodeURIComponent(proxySessionId)}/start-turn`,
              {
                ...turnInput,
                providerThread: {
                  ...turnInput.providerThread,
                  providerInstanceId: localInstanceId,
                },
                modelSelection: {
                  ...turnInput.modelSelection,
                  instanceId: localInstanceId,
                },
              },
            ).pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterTurnStartError({
                    driver,
                    threadId: turnInput.threadId,
                    providerThreadId: turnInput.providerThread.id,
                    runId: turnInput.runId,
                    cause,
                  }),
              ),
            ),
          steerTurn: (steerInput) =>
            postProxyJson<void>(
              current,
              `/api/local-agent-proxy/sessions/${encodeURIComponent(proxySessionId)}/steer-turn`,
              {
                ...steerInput,
                providerThread: {
                  ...steerInput.providerThread,
                  providerInstanceId: localInstanceId,
                },
              },
            ).pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterSteerRunError({
                    driver,
                    providerThreadId: steerInput.providerThread.id,
                    providerTurnId: steerInput.providerTurnId,
                    cause,
                  }),
              ),
            ),
          interruptTurn: (interruptInput) =>
            postProxyJson<void>(
              current,
              `/api/local-agent-proxy/sessions/${encodeURIComponent(proxySessionId)}/interrupt-turn`,
              {
                ...interruptInput,
                providerThread: {
                  ...interruptInput.providerThread,
                  providerInstanceId: localInstanceId,
                },
              },
            ).pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterInterruptError({
                    driver,
                    providerThreadId: interruptInput.providerThread.id,
                    providerTurnId: interruptInput.providerTurnId,
                    cause,
                  }),
              ),
            ),
          respondToRuntimeRequest: (reqInput) =>
            postProxyJson<void>(
              current,
              `/api/local-agent-proxy/sessions/${encodeURIComponent(proxySessionId)}/respond-request`,
              reqInput,
            ).pipe(
              Effect.mapError(
                (cause) =>
                  new ProviderAdapter.ProviderAdapterRuntimeRequestResponseError({
                    driver,
                    requestId: reqInput.requestId,
                    cause,
                  }),
              ),
            ),
          readThreadSnapshot: (snapInput) =>
            Effect.fail(
              new ProviderAdapter.ProviderAdapterReadThreadSnapshotError({
                driver,
                providerThreadId: snapInput.providerThread.id,
                cause: new Error(
                  "Thread snapshot reading is not supported over local agent proxy.",
                ),
              }),
            ),
          rollbackThread: (rbInput) =>
            Effect.fail(
              new ProviderAdapter.ProviderAdapterRollbackThreadError({
                driver,
                providerThreadId: rbInput.providerThread.id,
                cause: new Error("Thread rollback is not supported over local agent proxy."),
              }),
            ),
          forkThread: (forkInput) =>
            Effect.fail(
              new ProviderAdapter.ProviderAdapterForkThreadError({
                driver,
                providerThreadId: forkInput.sourceProviderThread.id,
                cause: new Error(
                  "Thread fork uses portable context handoff over local agent proxy.",
                ),
              }),
            ),
        };
        return runtime;
      }),
    });
  };

  return RemoteLocalProxyStore.of({
    registerProxy: Effect.fn("RemoteLocalProxyStore.registerProxy")(function* (input) {
      const origin = normalizeBaseUrl(input.proxyBaseUrl);
      if (origin === null) {
        return yield* new LocalAgentProxyError({
          operation: "localAgentProxy.register",
          reason: `Invalid proxy base URL '${input.proxyBaseUrl}'.`,
        });
      }
      const proxied: ServerProvider[] = input.providers
        .filter(
          (provider) =>
            provider.enabled &&
            provider.installed &&
            (provider.status === "ready" ||
              (provider.status === "warning" && provider.models.length > 0)) &&
            !isLocalProxyInstanceId(provider.instanceId),
        )
        .map((provider) => ({
          ...provider,
          instanceId: wrapLocalProxyInstanceId(provider.instanceId),
          displayName: `${provider.displayName ?? provider.driver} (Local)`,
          enabled: true,
          installed: true,
          status: provider.status === "warning" ? ("warning" as const) : ("ready" as const),
        }));

      state = {
        proxyBaseUrl: origin,
        proxyToken: input.proxyToken,
        remoteHttpBaseUrl: input.remoteHttpBaseUrl,
        remoteBearerToken: input.remoteBearerToken,
        remoteLabel: input.remoteLabel,
        providers: proxied,
      };
      yield* PubSub.publish(changesPubSub, proxied).pipe(Effect.ignore);
      return { registeredCount: proxied.length };
    }),
    getProxiedProviders: Effect.sync(() => state?.providers ?? []),
    changes: Stream.fromPubSub(changesPubSub),
    getAdapter: Effect.fn("RemoteLocalProxyStore.getAdapter")((instanceId) =>
      Effect.sync(() => {
        const provider = state?.providers.find((entry) => entry.instanceId === instanceId);
        if (!provider) return undefined;
        return makeAdapter(provider);
      }),
    ),
    getMetadata: Effect.fn("RemoteLocalProxyStore.getMetadata")((instanceId) =>
      Effect.sync(() => {
        const provider = state?.providers.find((entry) => entry.instanceId === instanceId);
        if (!provider) return undefined;
        return {
          driver: provider.driver,
          continuationKey: `local-proxy:${provider.driver}:${instanceId}`,
          enabled: true,
          capabilities: LOCAL_PROXY_CAPABILITIES,
        };
      }),
    ),
  });
});

export const layer = Layer.effect(RemoteLocalProxyStore, make);
