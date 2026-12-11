import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as LocalAgentProxyHost from "./LocalAgentProxyHost.ts";
import {
  decodeProxyJson,
  encodeProxyJson,
  LOCAL_PROXY_TOKEN_HEADER,
} from "./RemoteLocalProxyStore.ts";

const encoder = new TextEncoder();

function encodeJson(value: unknown): string {
  return encodeProxyJson(value);
}

function parseJsonObject<T>(raw: string): T | null {
  return decodeProxyJson<T>(raw);
}

const jsonResponse = (body: unknown, status = 200) =>
  HttpServerResponse.text(encodeJson(body), {
    status,
    contentType: "application/json",
  });

const checkProxyAuth = Effect.fn("LocalAgentProxyHttp.checkProxyAuth")(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const host = yield* LocalAgentProxyHost.LocalAgentProxyHost;
  const header = request.headers[LOCAL_PROXY_TOKEN_HEADER];
  const token = typeof header === "string" ? header : undefined;
  return (yield* host.verifyToken(token)) ? host : null;
});

const openSessionRoute = HttpRouter.add(
  "POST",
  "/api/local-agent-proxy/sessions/open",
  Effect.gen(function* () {
    const host = yield* checkProxyAuth();
    if (!host) return jsonResponse({ error: "Unauthorized" }, 401);
    const request = yield* HttpServerRequest.HttpServerRequest;
    const raw = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
    const body =
      parseJsonObject<
        Parameters<LocalAgentProxyHost.LocalAgentProxyHost["Service"]["openSession"]>[0]
      >(raw);
    if (!body) return jsonResponse({ error: "Invalid JSON body." }, 400);
    const result = yield* host.openSession(body).pipe(Effect.result);
    if (result._tag === "Failure") {
      return jsonResponse({ error: result.failure.message }, 400);
    }
    return jsonResponse(result.success);
  }),
);

const sessionEventsRoute = HttpRouter.add(
  "GET",
  "/api/local-agent-proxy/sessions/:sessionId/events",
  Effect.gen(function* () {
    const host = yield* checkProxyAuth();
    if (!host) return jsonResponse({ error: "Unauthorized" }, 401);
    const params = yield* HttpRouter.params;
    const sessionId = params.sessionId ?? "";
    const stream = yield* host.getEventStream(sessionId);
    if (!stream) return jsonResponse({ error: "Session not found." }, 404);
    const heartbeat = Stream.fromSchedule(Schedule.spaced(Duration.seconds(15))).pipe(
      Stream.map(() => encoder.encode("\n")),
    );
    const byteStream = stream.pipe(
      Stream.map((event) => encoder.encode(`${encodeJson(event)}\n`)),
      Stream.catch(() => Stream.empty),
      Stream.merge(heartbeat, { haltStrategy: "left" }),
    );
    return HttpServerResponse.stream(byteStream, {
      status: 200,
      contentType: "application/x-ndjson",
      headers: {
        "cache-control": "no-cache",
        "x-accel-buffering": "no",
      },
    });
  }),
);

const sessionActionRoute = (
  action:
    | "ensure-thread"
    | "resume-thread"
    | "start-turn"
    | "steer-turn"
    | "interrupt-turn"
    | "respond-request"
    | "close",
) =>
  HttpRouter.add(
    "POST",
    `/api/local-agent-proxy/sessions/:sessionId/${action}`,
    Effect.gen(function* () {
      const host = yield* checkProxyAuth();
      if (!host) return jsonResponse({ error: "Unauthorized" }, 401);
      const params = yield* HttpRouter.params;
      const sessionId = params.sessionId ?? "";
      const request = yield* HttpServerRequest.HttpServerRequest;
      const raw = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
      if (action === "close") {
        yield* host.closeSession(sessionId);
        return jsonResponse({ ok: true });
      }
      const body = parseJsonObject<Record<string, unknown>>(raw);
      if (!body) return jsonResponse({ error: "Invalid JSON body." }, 400);

      if (action === "ensure-thread") {
        const res = yield* host.ensureThread(sessionId, body as never).pipe(Effect.result);
        return res._tag === "Failure"
          ? jsonResponse({ error: res.failure.message }, 400)
          : jsonResponse(res.success);
      }
      if (action === "resume-thread") {
        const res = yield* host.resumeThread(sessionId, body as never).pipe(Effect.result);
        return res._tag === "Failure"
          ? jsonResponse({ error: res.failure.message }, 400)
          : jsonResponse(res.success);
      }
      if (action === "start-turn") {
        const res = yield* host.startTurn(sessionId, body as never).pipe(Effect.result);
        return res._tag === "Failure"
          ? jsonResponse({ error: res.failure.message }, 400)
          : jsonResponse({ ok: true });
      }
      if (action === "steer-turn") {
        const res = yield* host.steerTurn(sessionId, body as never).pipe(Effect.result);
        return res._tag === "Failure"
          ? jsonResponse({ error: res.failure.message }, 400)
          : jsonResponse({ ok: true });
      }
      if (action === "interrupt-turn") {
        const res = yield* host.interruptTurn(sessionId, body as never).pipe(Effect.result);
        return res._tag === "Failure"
          ? jsonResponse({ error: res.failure.message }, 400)
          : jsonResponse({ ok: true });
      }
      const res = yield* host.respondToRuntimeRequest(sessionId, body as never).pipe(Effect.result);
      return res._tag === "Failure"
        ? jsonResponse({ error: res.failure.message }, 400)
        : jsonResponse({ ok: true });
    }),
  );

export const layerLocalAgentProxyRoutes = Layer.mergeAll(
  openSessionRoute,
  sessionEventsRoute,
  sessionActionRoute("ensure-thread"),
  sessionActionRoute("resume-thread"),
  sessionActionRoute("start-turn"),
  sessionActionRoute("steer-turn"),
  sessionActionRoute("interrupt-turn"),
  sessionActionRoute("respond-request"),
  sessionActionRoute("close"),
);
