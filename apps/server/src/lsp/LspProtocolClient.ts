import {
  type LspDiagnostic,
  type LspDiagnosticSeverity,
  type LspDocumentSymbol,
  LspError,
  type LspHoverResult,
  type LspLocation,
  type LspRange,
  type LspSymbolKind,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { fileUriToPath } from "./LspRegistry.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const HEADER_DELIMITER = new Uint8Array([13, 10, 13, 10]); // \r\n\r\n
const MAX_REFERENCES = 200;
const MAX_DIAGNOSTICS_PER_FILE = 200;
const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const INITIALIZE_TIMEOUT_MS = 30_000;

interface JsonRpcMessage {
  readonly jsonrpc?: string;
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: unknown;
  readonly result?: unknown;
  readonly error?: { readonly code?: number; readonly message?: string };
}

export interface LspPublishedDiagnostics {
  readonly uri: string;
  readonly diagnostics: ReadonlyArray<LspDiagnostic>;
}

export interface LspProtocolClientHandle {
  readonly request: (
    method: string,
    params: unknown,
    timeoutMs?: number,
  ) => Effect.Effect<unknown, LspError>;
  readonly notify: (method: string, params: unknown) => Effect.Effect<void, LspError>;
  readonly shutdown: Effect.Effect<void>;
}

function indexOfDelimiter(buffer: Uint8Array): number {
  for (let i = 0; i <= buffer.byteLength - HEADER_DELIMITER.byteLength; i++) {
    if (buffer[i] === 13 && buffer[i + 1] === 10 && buffer[i + 2] === 13 && buffer[i + 3] === 10) {
      return i;
    }
  }
  return -1;
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  if (left.byteLength === 0) return right;
  if (right.byteLength === 0) return left;
  const merged = new Uint8Array(left.byteLength + right.byteLength);
  merged.set(left, 0);
  merged.set(right, left.byteLength);
  return merged;
}

function encodeFrame(payload: unknown): Uint8Array {
  const body = encoder.encode(JSON.stringify(payload));
  const header = encoder.encode(`Content-Length: ${body.byteLength}\r\n\r\n`);
  return concatBytes(header, body);
}

function parseContentLength(headerText: string): number | null {
  for (const line of headerText.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    if (key !== "content-length") continue;
    const parsed = Number.parseInt(line.slice(colon + 1).trim(), 10);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

export function extractLspFrames(buffer: Uint8Array): {
  readonly messages: ReadonlyArray<JsonRpcMessage>;
  readonly remainder: Uint8Array;
} {
  let cursor = buffer;
  const messages: JsonRpcMessage[] = [];
  while (cursor.byteLength > 0) {
    const headerEnd = indexOfDelimiter(cursor);
    if (headerEnd === -1) break;
    const headerText = decoder.decode(cursor.subarray(0, headerEnd));
    const contentLength = parseContentLength(headerText);
    const bodyStart = headerEnd + 4;
    if (contentLength === null) {
      cursor = cursor.subarray(bodyStart);
      continue;
    }
    if (cursor.byteLength < bodyStart + contentLength) break;
    const bodyText = decoder.decode(cursor.subarray(bodyStart, bodyStart + contentLength));
    cursor = cursor.subarray(bodyStart + contentLength);
    try {
      const parsed = JSON.parse(bodyText) as JsonRpcMessage;
      if (parsed && typeof parsed === "object") messages.push(parsed);
    } catch {
      // Ignore malformed frame and keep scanning subsequent frames.
    }
  }
  return { messages, remainder: cursor };
}

function normalizeRange(raw: unknown): LspRange | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as {
    start?: { line?: unknown; character?: unknown };
    end?: { line?: unknown; character?: unknown };
  };
  const sLine =
    typeof obj.start?.line === "number" ? Math.max(0, Math.trunc(obj.start.line)) : null;
  const sChar =
    typeof obj.start?.character === "number" ? Math.max(0, Math.trunc(obj.start.character)) : null;
  const eLine = typeof obj.end?.line === "number" ? Math.max(0, Math.trunc(obj.end.line)) : null;
  const eChar =
    typeof obj.end?.character === "number" ? Math.max(0, Math.trunc(obj.end.character)) : null;
  if (sLine === null || sChar === null || eLine === null || eChar === null) return null;
  return { start: { line: sLine, character: sChar }, end: { line: eLine, character: eChar } };
}

function normalizeSeverity(raw: unknown): LspDiagnosticSeverity {
  switch (raw) {
    case 1:
      return "error";
    case 2:
      return "warning";
    case 3:
      return "info";
    default:
      return "hint";
  }
}

export function normalizeDiagnostics(raw: unknown): ReadonlyArray<LspDiagnostic> {
  if (!Array.isArray(raw)) return [];
  const results: LspDiagnostic[] = [];
  for (const item of raw) {
    if (results.length >= MAX_DIAGNOSTICS_PER_FILE) break;
    if (!item || typeof item !== "object") continue;
    const rec = item as {
      range?: unknown;
      severity?: unknown;
      source?: unknown;
      code?: unknown;
      message?: unknown;
    };
    const range = normalizeRange(rec.range);
    const message = typeof rec.message === "string" ? rec.message.trim().slice(0, 2000) : "";
    if (!range || message.length === 0) continue;
    const source =
      typeof rec.source === "string" && rec.source.trim() ? rec.source.trim() : undefined;
    const code =
      typeof rec.code === "string" || typeof rec.code === "number"
        ? String(rec.code).trim() || undefined
        : undefined;
    results.push({
      range,
      severity: normalizeSeverity(rec.severity),
      ...(source === undefined ? {} : { source }),
      ...(code === undefined ? {} : { code }),
      message,
    });
  }
  return results;
}

export function normalizeLocations(
  raw: unknown,
  resolveWorkspacePath: (absolutePath: string) => {
    readonly path: string;
    readonly external: boolean;
  },
): { readonly locations: ReadonlyArray<LspLocation>; readonly truncated: boolean } {
  const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const results: LspLocation[] = [];
  let truncated = false;
  for (const item of items) {
    if (results.length >= MAX_REFERENCES) {
      truncated = true;
      break;
    }
    if (!item || typeof item !== "object") continue;
    const rec = item as {
      uri?: unknown;
      range?: unknown;
      targetUri?: unknown;
      targetSelectionRange?: unknown;
      targetRange?: unknown;
    };
    const uri =
      typeof rec.targetUri === "string"
        ? rec.targetUri
        : typeof rec.uri === "string"
          ? rec.uri
          : null;
    const range = normalizeRange(rec.targetSelectionRange ?? rec.targetRange ?? rec.range);
    if (!uri || !range) continue;
    const fsPath = fileUriToPath(uri);
    if (!fsPath) continue;
    const mapped = resolveWorkspacePath(fsPath);
    results.push({ path: mapped.path, external: mapped.external, range });
  }
  return { locations: results, truncated };
}

function renderHoverContentPart(part: unknown): string {
  if (typeof part === "string") return part;
  if (!part || typeof part !== "object") return "";
  const rec = part as { value?: unknown; language?: unknown };
  if (typeof rec.value !== "string") return "";
  if (typeof rec.language === "string" && rec.language.trim().length > 0) {
    return `\`\`\`${rec.language.trim()}\n${rec.value}\n\`\`\``;
  }
  return rec.value;
}

export function normalizeHover(raw: unknown): LspHoverResult {
  if (!raw || typeof raw !== "object") return { contents: null };
  const rec = raw as { contents?: unknown; range?: unknown };
  const range = normalizeRange(rec.range) ?? undefined;
  const parts = Array.isArray(rec.contents)
    ? rec.contents.map(renderHoverContentPart).filter((text) => text.trim().length > 0)
    : [renderHoverContentPart(rec.contents)].filter((text) => text.trim().length > 0);
  const text = parts.join("\n\n").trim();
  return {
    contents: text.length > 0 ? text.slice(0, 8_000) : null,
    ...(range === undefined ? {} : { range }),
  };
}

function normalizeSymbolKind(kind: unknown): LspSymbolKind {
  switch (kind) {
    case 1:
      return "file";
    case 2:
      return "module";
    case 3:
      return "namespace";
    case 5:
      return "class";
    case 6:
      return "method";
    case 7:
      return "property";
    case 8:
      return "field";
    case 9:
      return "constructor";
    case 10:
      return "enum";
    case 11:
      return "interface";
    case 12:
      return "function";
    case 13:
      return "variable";
    case 14:
      return "constant";
    case 23:
      return "struct";
    case 26:
      return "typeParameter";
    default:
      return "other";
  }
}

export function normalizeDocumentSymbols(raw: unknown): ReadonlyArray<LspDocumentSymbol> {
  if (!Array.isArray(raw)) return [];
  const results: LspDocumentSymbol[] = [];
  const walk = (items: ReadonlyArray<unknown>, depth: number) => {
    for (const item of items) {
      if (results.length >= 500) return;
      if (!item || typeof item !== "object") continue;
      const rec = item as {
        name?: unknown;
        detail?: unknown;
        kind?: unknown;
        range?: unknown;
        selectionRange?: unknown;
        location?: { range?: unknown };
        children?: unknown;
      };
      const name = typeof rec.name === "string" ? rec.name.trim() : "";
      const range = normalizeRange(rec.range ?? rec.location?.range);
      const selectionRange = normalizeRange(rec.selectionRange) ?? range;
      if (!name || !range || !selectionRange) continue;
      const detail =
        typeof rec.detail === "string" && rec.detail.trim().length > 0
          ? rec.detail.trim().slice(0, 200)
          : undefined;
      results.push({
        name: name.slice(0, 200),
        ...(detail === undefined ? {} : { detail }),
        kind: normalizeSymbolKind(rec.kind),
        depth,
        range,
        selectionRange,
      });
      if (Array.isArray(rec.children) && depth < 10) {
        walk(rec.children, depth + 1);
      }
    }
  };
  walk(raw, 0);
  return results;
}

export const startLspProtocolClient = Effect.fn("LspProtocolClient.start")(function* (input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly rootUri: string;
  readonly workspaceSettings?: unknown;
  readonly onDiagnostics: (event: LspPublishedDiagnostics) => Effect.Effect<void>;
  readonly onExit: (code: number | null) => Effect.Effect<void>;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const scope = yield* Scope.make();
  const outgoing = yield* Queue.unbounded<Uint8Array, Cause.Done<void>>();
  const pending = new Map<number, Deferred.Deferred<unknown, LspError>>();
  let nextId = 1;
  let closed = false;

  const failAllPending = (reason: string) =>
    Effect.forEach(
      Array.from(pending.entries()),
      ([id, deferred]) => {
        pending.delete(id);
        return Deferred.fail(deferred, new LspError({ operation: "lsp.request", reason }));
      },
      { discard: true },
    );

  const sendRaw = (payload: unknown): Effect.Effect<void, LspError> =>
    closed
      ? Effect.fail(new LspError({ operation: "lsp.send", reason: "Language server is closed." }))
      : Queue.offer(outgoing, encodeFrame(payload)).pipe(
          Effect.asVoid,
          Effect.mapError(
            (cause) =>
              new LspError({
                operation: "lsp.send",
                reason: "Failed to write LSP message.",
                cause,
              }),
          ),
        );

  const handle = yield* spawner
    .spawn(
      ChildProcess.make(input.command, input.args, {
        cwd: input.cwd,
        env: input.env,
        extendEnv: false,
        forceKillAfter: "2 seconds",
        stdin: { stream: Stream.fromQueue(outgoing), endOnDone: true },
      }),
    )
    .pipe(
      Effect.provideService(Scope.Scope, scope),
      Effect.mapError(
        (cause) =>
          new LspError({
            operation: "lsp.spawn",
            reason: `Failed to spawn language server '${input.command}'.`,
            cause,
          }),
      ),
    );

  const handleServerMessage = Effect.fnUntraced(function* (message: JsonRpcMessage) {
    // Response to our request
    if (message.id !== undefined && message.method === undefined) {
      const numericId = typeof message.id === "number" ? message.id : Number(message.id);
      const deferred = pending.get(numericId);
      if (!deferred) return;
      pending.delete(numericId);
      if (message.error) {
        yield* Deferred.fail(
          deferred,
          new LspError({
            operation: "lsp.response",
            reason: message.error.message?.trim() || "Language server returned an error.",
          }),
        );
      } else {
        yield* Deferred.succeed(deferred, message.result);
      }
      return;
    }

    // Server-to-client request: reply immediately so clangd/basedpyright never stall
    if (message.id !== undefined && message.method !== undefined) {
      if (message.method === "workspace/configuration") {
        const items = Array.isArray((message.params as { items?: unknown } | undefined)?.items)
          ? (message.params as { items: ReadonlyArray<{ section?: string }> }).items
          : [];
        const settings = (input.workspaceSettings ?? {}) as Record<string, unknown>;
        const result = items.map((item) => {
          if (!item.section) return settings;
          return item.section
            .split(".")
            .reduce<unknown>(
              (acc, key) =>
                acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : null,
              settings,
            );
        });
        yield* sendRaw({ jsonrpc: "2.0", id: message.id, result }).pipe(Effect.ignore);
      } else {
        yield* sendRaw({ jsonrpc: "2.0", id: message.id, result: null }).pipe(Effect.ignore);
      }
      return;
    }

    // Server notification
    if (
      message.method === "textDocument/publishDiagnostics" &&
      message.params &&
      typeof message.params === "object"
    ) {
      const params = message.params as { uri?: unknown; diagnostics?: unknown };
      if (typeof params.uri === "string") {
        yield* input
          .onDiagnostics({
            uri: params.uri,
            diagnostics: normalizeDiagnostics(params.diagnostics),
          })
          .pipe(Effect.ignore);
      }
    }
  });

  // Drain stdout frame-by-frame in background fiber
  let remainder: Uint8Array = new Uint8Array(0);
  const stdoutFiber = yield* handle.stdout.pipe(
    Stream.runForEach((chunk) =>
      Effect.gen(function* () {
        const extracted = extractLspFrames(concatBytes(remainder, chunk));
        remainder = extracted.remainder;
        for (const msg of extracted.messages) {
          yield* handleServerMessage(msg);
        }
      }),
    ),
    Effect.ignore,
    Effect.forkIn(scope),
  );

  // Drain stderr so the process pipe never fills and blocks
  const stderrFiber = yield* handle.stderr.pipe(
    Stream.runDrain,
    Effect.ignore,
    Effect.forkIn(scope),
  );

  // Watch process exit
  const exitFiber = yield* handle.exitCode.pipe(
    Effect.matchEffect({
      onSuccess: Effect.fn("LspProtocolClient.onExitSuccess")(function* (code) {
        closed = true;
        yield* failAllPending(`Language server exited with code ${Number(code)}.`);
        yield* input.onExit(Number(code));
      }),
      onFailure: Effect.fn("LspProtocolClient.onExitFailure")(function* () {
        closed = true;
        yield* failAllPending("Language server exited unexpectedly.");
        yield* input.onExit(null);
      }),
    }),
    Effect.forkIn(scope),
  );

  const request = Effect.fn("LspProtocolClient.request")(function* (
    method: string,
    params: unknown,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  ) {
    const id = nextId++;
    const deferred = yield* Deferred.make<unknown, LspError>();
    pending.set(id, deferred);
    yield* sendRaw({ jsonrpc: "2.0", id, method, params }).pipe(
      Effect.onError(() =>
        Effect.sync(() => {
          pending.delete(id);
        }),
      ),
    );
    return yield* Deferred.await(deferred).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.flatMap((opt) =>
        opt._tag === "Some"
          ? Effect.succeed(opt.value)
          : Effect.gen(function* () {
              pending.delete(id);
              yield* sendRaw({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id } }).pipe(
                Effect.ignore,
              );
              return yield* new LspError({
                operation: method,
                reason: `Language server request timed out after ${timeoutMs}ms.`,
              });
            }),
      ),
      Effect.onInterrupt(() =>
        Effect.gen(function* () {
          if (!pending.delete(id)) return;
          yield* sendRaw({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id } }).pipe(
            Effect.ignore,
          );
        }),
      ),
    );
  });

  const notify = (method: string, params: unknown): Effect.Effect<void, LspError> =>
    sendRaw({ jsonrpc: "2.0", method, params });

  const shutdown = Effect.gen(function* () {
    if (!closed) {
      closed = true;
      yield* request("shutdown", null, 2_000).pipe(Effect.ignore);
      yield* notify("exit", null).pipe(Effect.ignore);
    }
    yield* Queue.end(outgoing).pipe(Effect.ignore);
    yield* failAllPending("Language server shut down.");
    yield* Fiber.interrupt(stdoutFiber).pipe(Effect.ignore);
    yield* Fiber.interrupt(stderrFiber).pipe(Effect.ignore);
    yield* Fiber.interrupt(exitFiber).pipe(Effect.ignore);
    yield* Scope.close(scope, Exit.void).pipe(Effect.ignore);
  });

  // LSP initialize handshake
  yield* request(
    "initialize",
    {
      processId: process.pid,
      rootUri: input.rootUri,
      workspaceFolders: [{ uri: input.rootUri, name: "workspace" }],
      capabilities: {
        workspace: { configuration: true, workspaceFolders: true },
        textDocument: {
          synchronization: { didSave: true, willSave: false, willSaveWaitUntil: false },
          hover: { contentFormat: ["markdown", "plaintext"] },
          definition: { linkSupport: true },
          references: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          publishDiagnostics: { relatedInformation: false },
        },
      },
    },
    INITIALIZE_TIMEOUT_MS,
  ).pipe(Effect.onError(() => shutdown));

  yield* notify("initialized", {}).pipe(Effect.onError(() => shutdown));
  if (input.workspaceSettings !== undefined) {
    yield* notify("workspace/didChangeConfiguration", { settings: input.workspaceSettings }).pipe(
      Effect.ignore,
    );
  }

  return { request, notify, shutdown } satisfies LspProtocolClientHandle;
});
