import {
  type RemoteWorkspaceCodeIntelResult,
  type RemoteWorkspaceEditFileResult,
  RemoteWorkspaceError,
  type RemoteWorkspaceExecResult,
  type RemoteWorkspaceListFilesResult,
  type RemoteWorkspaceReadFileResult,
  type RemoteWorkspaceRegisterTargetInput,
  type RemoteWorkspaceRegisterTargetResult,
  type RemoteWorkspaceSearchCodeResult,
  type RemoteWorkspaceWriteFileResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientRequest } from "effect/http";

export interface RegisteredRemoteWorkspaceTarget {
  readonly targetId: string;
  readonly label: string;
  readonly httpBaseUrl: string;
  readonly bearerToken: string;
  readonly cwd: string;
}

export class RemoteWorkspaceBridge extends Context.Service<
  RemoteWorkspaceBridge,
  {
    readonly registerTarget: (
      input: RemoteWorkspaceRegisterTargetInput,
    ) => Effect.Effect<RemoteWorkspaceRegisterTargetResult, RemoteWorkspaceError>;
    readonly readFile: (input: {
      readonly targetId?: string | undefined;
      readonly path: string;
      readonly startLine?: number | undefined;
      readonly endLine?: number | undefined;
    }) => Effect.Effect<RemoteWorkspaceReadFileResult, RemoteWorkspaceError>;
    readonly writeFile: (input: {
      readonly targetId?: string | undefined;
      readonly path: string;
      readonly contents: string;
    }) => Effect.Effect<RemoteWorkspaceWriteFileResult, RemoteWorkspaceError>;
    readonly editFile: (input: {
      readonly targetId?: string | undefined;
      readonly path: string;
      readonly oldString: string;
      readonly newString: string;
      readonly replaceAll?: boolean | undefined;
    }) => Effect.Effect<RemoteWorkspaceEditFileResult, RemoteWorkspaceError>;
    readonly searchCode: (input: {
      readonly targetId?: string | undefined;
      readonly query: string;
      readonly limit?: number | undefined;
    }) => Effect.Effect<RemoteWorkspaceSearchCodeResult, RemoteWorkspaceError>;
    readonly listFiles: (input: {
      readonly targetId?: string | undefined;
      readonly query?: string | undefined;
      readonly limit?: number | undefined;
    }) => Effect.Effect<RemoteWorkspaceListFilesResult, RemoteWorkspaceError>;
    readonly exec: (input: {
      readonly targetId?: string | undefined;
      readonly command: string;
      readonly timeoutMs?: number | undefined;
    }) => Effect.Effect<RemoteWorkspaceExecResult, RemoteWorkspaceError>;
    readonly codeIntel: (input: {
      readonly targetId?: string | undefined;
      readonly action: "definition" | "references" | "hover" | "diagnostics";
      readonly file?: string | undefined;
      readonly line?: number | undefined;
      readonly character?: number | undefined;
    }) => Effect.Effect<RemoteWorkspaceCodeIntelResult, RemoteWorkspaceError>;
  }
>()("t3/remoteWorkspace/RemoteWorkspaceBridge") {}

const REMOTE_OP_PATH = "/api/remote-workspace/op";

function encodeJsonBody(value: Record<string, unknown>): string {
  return JSON.stringify(value);
}

function parseJsonBody<T>(
  text: string,
): { readonly ok: true; readonly value: T } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch {
    return { ok: false };
  }
}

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
  const targets = new Map<string, RegisteredRemoteWorkspaceTarget>();
  let activeTargetId: string | null = null;

  const resolveTarget = (
    operation: string,
    targetId: string | undefined,
  ): Effect.Effect<RegisteredRemoteWorkspaceTarget, RemoteWorkspaceError> => {
    const id = targetId?.trim() || activeTargetId;
    const target = id ? targets.get(id) : undefined;
    if (!target) {
      return Effect.fail(
        new RemoteWorkspaceError({
          operation,
          reason:
            "No remote SSH workspace is currently linked to this local agent. Open a remote SSH project in IDE mode and click 'Use Local Agent'.",
        }),
      );
    }
    return Effect.succeed(target);
  };

  const callOp = Effect.fn("RemoteWorkspaceBridge.callOp")(function* <T>(
    operation: string,
    targetId: string | undefined,
    payload: Record<string, unknown>,
    timeoutMs = 30_000,
  ) {
    const target = yield* resolveTarget(operation, targetId);
    const request = HttpClientRequest.post(`${target.httpBaseUrl}${REMOTE_OP_PATH}`).pipe(
      HttpClientRequest.setHeader("authorization", `Bearer ${target.bearerToken}`),
      HttpClientRequest.setHeader("content-type", "application/json"),
      HttpClientRequest.bodyText(encodeJsonBody({ ...payload, cwd: target.cwd })),
    );
    const response = yield* httpClient.execute(request).pipe(
      Effect.timeoutOption(Duration.millis(timeoutMs)),
      Effect.mapError(
        (cause) =>
          new RemoteWorkspaceError({
            operation,
            reason: `Failed to reach remote workspace '${target.label}': ${String(cause)}`,
          }),
      ),
      Effect.flatMap((opt) =>
        opt._tag === "Some"
          ? Effect.succeed(opt.value)
          : Effect.fail(
              new RemoteWorkspaceError({
                operation,
                reason: `Remote workspace '${target.label}' timed out after ${timeoutMs}ms.`,
              }),
            ),
      ),
    );
    const text = yield* response.text.pipe(
      Effect.mapError(
        () =>
          new RemoteWorkspaceError({
            operation,
            reason: "Failed to read remote workspace response body.",
          }),
      ),
    );
    if (response.status >= 400) {
      let reason = `Remote workspace returned HTTP ${response.status}.`;
      const parsedError = parseJsonBody<{ error?: string }>(text);
      if (
        parsedError.ok &&
        typeof parsedError.value.error === "string" &&
        parsedError.value.error.length > 0
      ) {
        reason = parsedError.value.error;
      } else if (text.trim().length > 0) {
        reason = text.trim().slice(0, 400);
      }
      return yield* new RemoteWorkspaceError({ operation, reason });
    }
    const parsed = parseJsonBody<T>(text);
    if (!parsed.ok) {
      return yield* new RemoteWorkspaceError({
        operation,
        reason: "Remote workspace returned invalid JSON.",
      });
    }
    return parsed.value;
  });

  return RemoteWorkspaceBridge.of({
    registerTarget: Effect.fn("RemoteWorkspaceBridge.registerTarget")(function* (input) {
      const origin = normalizeBaseUrl(input.httpBaseUrl);
      if (origin === null) {
        return yield* new RemoteWorkspaceError({
          operation: "remoteWorkspace.registerTarget",
          reason: `Invalid remote HTTP base URL '${input.httpBaseUrl}'.`,
        });
      }
      const entry: RegisteredRemoteWorkspaceTarget = {
        targetId: input.targetId,
        label: input.label,
        httpBaseUrl: origin,
        bearerToken: input.bearerToken,
        cwd: input.cwd,
      };
      targets.set(entry.targetId, entry);
      activeTargetId = entry.targetId;
      return {
        targetId: entry.targetId,
        label: entry.label,
        cwd: entry.cwd,
      };
    }),
    readFile: Effect.fn("RemoteWorkspaceBridge.readFile")(function* (input) {
      return yield* callOp<RemoteWorkspaceReadFileResult>(
        "remoteWorkspace.readFile",
        input.targetId,
        {
          op: "readFile",
          path: input.path,
          ...(input.startLine !== undefined ? { startLine: input.startLine } : {}),
          ...(input.endLine !== undefined ? { endLine: input.endLine } : {}),
        },
      );
    }),
    writeFile: Effect.fn("RemoteWorkspaceBridge.writeFile")(function* (input) {
      return yield* callOp<RemoteWorkspaceWriteFileResult>(
        "remoteWorkspace.writeFile",
        input.targetId,
        {
          op: "writeFile",
          path: input.path,
          contents: input.contents,
        },
      );
    }),
    editFile: Effect.fn("RemoteWorkspaceBridge.editFile")(function* (input) {
      return yield* callOp<RemoteWorkspaceEditFileResult>(
        "remoteWorkspace.editFile",
        input.targetId,
        {
          op: "editFile",
          path: input.path,
          oldString: input.oldString,
          newString: input.newString,
          ...(input.replaceAll ? { replaceAll: true } : {}),
        },
      );
    }),
    searchCode: Effect.fn("RemoteWorkspaceBridge.searchCode")(function* (input) {
      return yield* callOp<RemoteWorkspaceSearchCodeResult>(
        "remoteWorkspace.searchCode",
        input.targetId,
        {
          op: "searchCode",
          query: input.query,
          ...(input.limit !== undefined ? { limit: input.limit } : {}),
        },
      );
    }),
    listFiles: Effect.fn("RemoteWorkspaceBridge.listFiles")(function* (input) {
      return yield* callOp<RemoteWorkspaceListFilesResult>(
        "remoteWorkspace.listFiles",
        input.targetId,
        {
          op: "listFiles",
          ...(input.query !== undefined ? { query: input.query } : {}),
          ...(input.limit !== undefined ? { limit: input.limit } : {}),
        },
      );
    }),
    exec: Effect.fn("RemoteWorkspaceBridge.exec")(function* (input) {
      return yield* callOp<RemoteWorkspaceExecResult>(
        "remoteWorkspace.exec",
        input.targetId,
        {
          op: "exec",
          command: input.command,
          ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        },
        Math.min(125_000, Math.max(10_000, (input.timeoutMs ?? 30_000) + 5_000)),
      );
    }),
    codeIntel: Effect.fn("RemoteWorkspaceBridge.codeIntel")(function* (input) {
      return yield* callOp<RemoteWorkspaceCodeIntelResult>(
        "remoteWorkspace.codeIntel",
        input.targetId,
        {
          op: "lsp",
          action: input.action,
          ...(input.file !== undefined ? { file: input.file } : {}),
          ...(input.line !== undefined ? { line: input.line } : {}),
          ...(input.character !== undefined ? { character: input.character } : {}),
        },
      );
    }),
  });
});

export const layer = Layer.effect(RemoteWorkspaceBridge, make);
