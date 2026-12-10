import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  layer as RemoteWorkspaceBridgeLayer,
  RemoteWorkspaceBridge,
} from "./RemoteWorkspaceBridge.ts";

describe("RemoteWorkspaceBridge", () => {
  it.effect("fails with RemoteWorkspaceError when no target is registered", () => {
    const stubHttp = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 }))),
      ),
    );
    return Effect.gen(function* () {
      const bridge = yield* RemoteWorkspaceBridge;
      const res = yield* bridge.readFile({ path: "README.md" }).pipe(Effect.result);
      expect(res._tag).toBe("Failure");
    }).pipe(Effect.provide(RemoteWorkspaceBridgeLayer.pipe(Layer.provide(stubHttp))));
  });

  it.effect(
    "registers a target and forwards readFile / editFile / searchCode payloads with Bearer auth",
    () => {
      const captured: Array<{
        readonly url: string;
        readonly auth: string | undefined;
        readonly body: Record<string, unknown>;
      }> = [];

      const stubHttp = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            const rawBody =
              request.body._tag === "Uint8Array"
                ? new TextDecoder().decode(request.body.body)
                : "{}";
            const parsed = JSON.parse(rawBody) as Record<string, unknown>;
            captured.push({
              url: request.url,
              auth: request.headers.authorization,
              body: parsed,
            });
            if (parsed.op === "readFile") {
              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({
                    path: "src/main.cpp",
                    totalLines: 2,
                    startLine: 1,
                    endLine: 2,
                    contents: "int main() {}\n",
                  }),
                  { status: 200 },
                ),
              );
            }
            if (parsed.op === "editFile") {
              return HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({ path: "src/main.cpp", replacements: 1, bytesWritten: 16 }),
                  { status: 200 },
                ),
              );
            }
            return HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify({ matches: [], truncated: false }), { status: 200 }),
            );
          }),
        ),
      );

      return Effect.gen(function* () {
        const bridge = yield* RemoteWorkspaceBridge;
        yield* bridge.registerTarget({
          targetId: "ssh:dev:/repo",
          label: "SSH: dev",
          httpBaseUrl: "http://127.0.0.1:45555/extra",
          bearerToken: "tok-123",
          cwd: "/repo",
        });
        const read = yield* bridge.readFile({ path: "src/main.cpp", startLine: 1, endLine: 2 });
        const edit = yield* bridge.editFile({
          path: "src/main.cpp",
          oldString: "main",
          newString: "entry",
        });
        const search = yield* bridge.searchCode({ query: "entry", limit: 10 });
        expect(read.path).toBe("src/main.cpp");
        expect(edit.replacements).toBe(1);
        expect(search.matches).toEqual([]);
        expect(captured).toHaveLength(3);
        expect(captured[0]?.url).toBe("http://127.0.0.1:45555/api/remote-workspace/op");
        expect(captured[0]?.auth).toBe("Bearer tok-123");
        expect(captured[0]?.body).toMatchObject({
          op: "readFile",
          cwd: "/repo",
          path: "src/main.cpp",
        });
        expect(captured[1]?.body).toMatchObject({
          op: "editFile",
          cwd: "/repo",
          oldString: "main",
          newString: "entry",
        });
        expect(captured[2]?.body).toMatchObject({
          op: "searchCode",
          cwd: "/repo",
          query: "entry",
        });
      }).pipe(Effect.provide(RemoteWorkspaceBridgeLayer.pipe(Layer.provide(stubHttp))));
    },
  );
});
