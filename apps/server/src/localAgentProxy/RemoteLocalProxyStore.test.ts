import { describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  isLocalProxyInstanceId,
  layer as RemoteLocalProxyStoreLayer,
  RemoteLocalProxyStore,
  unwrapLocalProxyInstanceId,
  wrapLocalProxyInstanceId,
} from "./RemoteLocalProxyStore.ts";

const makeStubHttpClient = () =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify({ ok: true }), { status: 200 }),
        ),
      ),
    ),
  );

function makeProvider(
  overrides: Partial<ServerProvider> & { instanceId: ProviderInstanceId },
): ServerProvider {
  return {
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude Code",
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("RemoteLocalProxyStore", () => {
  it("wraps and unwraps local-proxy instance IDs", () => {
    const raw = ProviderInstanceId.make("claudeAgent");
    const wrapped = wrapLocalProxyInstanceId(raw);
    expect(isLocalProxyInstanceId(wrapped)).toBe(true);
    expect(isLocalProxyInstanceId(raw)).toBe(false);
    expect(unwrapLocalProxyInstanceId(wrapped)).toBe(raw);
  });

  it.effect("registers only ready, enabled, non-proxied providers with (Local) label", () =>
    Effect.gen(function* () {
      const store = yield* RemoteLocalProxyStore;
      const result = yield* store.registerProxy({
        proxyBaseUrl: "http://127.0.0.1:41234",
        proxyToken: "secret-token",
        remoteLabel: "SSH: test-host",
        providers: [
          makeProvider({
            instanceId: ProviderInstanceId.make("claudeAgent"),
            displayName: "Claude",
          }),
          makeProvider({
            instanceId: ProviderInstanceId.make("codex"),
            driver: ProviderDriverKind.make("codex"),
            displayName: "Codex",
            status: "error",
          }),
          makeProvider({
            instanceId: ProviderInstanceId.make("local-proxy__already"),
            displayName: "Nested",
          }),
        ],
      });
      const providers = yield* store.getProxiedProviders;
      const adapter = yield* store.getAdapter(
        wrapLocalProxyInstanceId(ProviderInstanceId.make("claudeAgent")),
      );
      const metadata = yield* store.getMetadata(
        wrapLocalProxyInstanceId(ProviderInstanceId.make("claudeAgent")),
      );
      expect(result.registeredCount).toBe(1);
      expect(providers).toHaveLength(1);
      expect(providers[0]?.instanceId).toBe("local-proxy__claudeAgent");
      expect(providers[0]?.displayName).toBe("Claude (Local)");
      expect(adapter !== undefined).toBe(true);
      expect(metadata?.driver).toBe("claudeAgent");
    }).pipe(Effect.provide(RemoteLocalProxyStoreLayer.pipe(Layer.provide(makeStubHttpClient())))),
  );

  it.effect("rejects invalid proxy base URLs", () =>
    Effect.gen(function* () {
      const store = yield* RemoteLocalProxyStore;
      const out = yield* store
        .registerProxy({
          proxyBaseUrl: "ftp://invalid.local",
          proxyToken: "secret",
          providers: [],
        })
        .pipe(Effect.result);
      expect(out._tag).toBe("Failure");
    }).pipe(Effect.provide(RemoteLocalProxyStoreLayer.pipe(Layer.provide(makeStubHttpClient())))),
  );
});
