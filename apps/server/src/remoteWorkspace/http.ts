import { AuthOrchestrationOperateScope, type LspLanguageId } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as LspManager from "../lsp/LspManager.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";

const MAX_EXEC_OUTPUT_BYTES = 64 * 1024;
const MAX_READ_BYTES = 256 * 1024;

function inferLspLanguage(filePath: string): LspLanguageId | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".cu") || lower.endsWith(".cuh")) return "cuda";
  if (lower.endsWith(".py") || lower.endsWith(".pyi") || lower.endsWith(".pyw")) return "python";
  if (
    lower.endsWith(".c") ||
    lower.endsWith(".h") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cpp") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".hh") ||
    lower.endsWith(".hpp") ||
    lower.endsWith(".hxx")
  ) {
    return "cpp";
  }
  return null;
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const jsonResponse = (body: unknown, status = 200) =>
  HttpServerResponse.text(JSON.stringify(body), {
    status,
    contentType: "application/json",
  });

const collectCapped = <E>(stream: Stream.Stream<Uint8Array, E>, maxBytes: number) =>
  Stream.runFold(
    stream,
    () => ({ chunks: [] as string[], bytes: 0, truncated: false }),
    (acc, chunk) => {
      if (acc.bytes >= maxBytes) {
        acc.truncated = true;
        return acc;
      }
      const remaining = maxBytes - acc.bytes;
      const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
      if (chunk.byteLength > remaining) acc.truncated = true;
      acc.chunks.push(new TextDecoder().decode(slice));
      acc.bytes += slice.byteLength;
      return acc;
    },
  ).pipe(
    Effect.map((acc) => ({ text: acc.chunks.join(""), truncated: acc.truncated })),
    Effect.orElseSucceed(() => ({ text: "", truncated: false })),
  );

export const layerRemoteWorkspaceRoute = HttpRouter.add(
  "POST",
  "/api/remote-workspace/op",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const serverAuth = yield* EnvironmentAuth.EnvironmentAuth;
    const session = yield* serverAuth
      .authenticateHttpRequest(request)
      .pipe(Effect.orElseSucceed(() => null));
    if (!session || !session.scopes.includes(AuthOrchestrationOperateScope)) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const rawBody = yield* request.text.pipe(Effect.orElseSucceed(() => ""));
    const body = parseJsonObject(rawBody);
    if (body === null) {
      return jsonResponse({ error: "Invalid JSON body." }, 400);
    }

    const op = typeof body.op === "string" ? body.op : "";
    const cwd = typeof body.cwd === "string" ? body.cwd.trim() : "";
    if (!cwd) {
      return jsonResponse({ error: "Missing cwd." }, 400);
    }

    const knownWorkspaces = yield* KnownWorkspaces.KnownWorkspaces;
    const allowed = yield* knownWorkspaces.assertContains(cwd).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (!allowed) {
      return jsonResponse({ error: `Workspace '${cwd}' is not registered on this server.` }, 403);
    }
    const canonicalCwd = cwd;

    if (op === "readFile") {
      const relPath = typeof body.path === "string" ? body.path.trim() : "";
      if (!relPath) return jsonResponse({ error: "Missing path." }, 400);
      const fsService = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      const read = yield* fsService
        .readFile({ cwd: canonicalCwd, relativePath: relPath })
        .pipe(Effect.result);
      if (read._tag === "Failure") {
        return jsonResponse({ error: read.failure.message }, 400);
      }
      const allLines = read.success.contents.split("\n");
      const startLine =
        typeof body.startLine === "number" && body.startLine > 0 ? Math.floor(body.startLine) : 1;
      const endLine =
        typeof body.endLine === "number" && body.endLine >= startLine
          ? Math.floor(body.endLine)
          : allLines.length;
      let sliced = allLines.slice(startLine - 1, endLine).join("\n");
      let truncated = false;
      if (sliced.length > MAX_READ_BYTES) {
        sliced = sliced.slice(0, MAX_READ_BYTES);
        truncated = true;
      }
      return jsonResponse({
        path: relPath,
        contents: sliced,
        totalLines: allLines.length,
        truncated,
      });
    }

    if (op === "writeFile") {
      const relPath = typeof body.path === "string" ? body.path.trim() : "";
      const contents = typeof body.contents === "string" ? body.contents : null;
      if (!relPath || contents === null) {
        return jsonResponse({ error: "Missing path or contents." }, 400);
      }
      const fsService = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      const write = yield* fsService
        .writeFile({ cwd: canonicalCwd, relativePath: relPath, contents })
        .pipe(Effect.result);
      if (write._tag === "Failure") {
        return jsonResponse({ error: write.failure.message }, 400);
      }
      return jsonResponse({
        path: relPath,
        bytesWritten: new TextEncoder().encode(contents).byteLength,
      });
    }

    if (op === "editFile") {
      const relPath = typeof body.path === "string" ? body.path.trim() : "";
      const oldString = typeof body.oldString === "string" ? body.oldString : null;
      const newString = typeof body.newString === "string" ? body.newString : null;
      const replaceAll = body.replaceAll === true;
      if (!relPath || oldString === null || oldString.length === 0 || newString === null) {
        return jsonResponse({ error: "Missing path, oldString, or newString." }, 400);
      }
      const fsService = yield* WorkspaceFileSystem.WorkspaceFileSystem;
      const read = yield* fsService
        .readFile({ cwd: canonicalCwd, relativePath: relPath })
        .pipe(Effect.result);
      if (read._tag === "Failure") {
        return jsonResponse({ error: read.failure.message }, 400);
      }
      const current = read.success.contents;
      const firstIndex = current.indexOf(oldString);
      if (firstIndex < 0) {
        return jsonResponse({ error: `oldString not found in '${relPath}'.` }, 400);
      }
      if (!replaceAll && current.indexOf(oldString, firstIndex + oldString.length) >= 0) {
        return jsonResponse(
          {
            error: `oldString matched multiple locations in '${relPath}'. Provide more surrounding context or set replaceAll: true.`,
          },
          400,
        );
      }
      const replacements = replaceAll ? current.split(oldString).length - 1 : 1;
      const updated = replaceAll
        ? current.replaceAll(oldString, newString)
        : current.slice(0, firstIndex) + newString + current.slice(firstIndex + oldString.length);
      const write = yield* fsService
        .writeFile({ cwd: canonicalCwd, relativePath: relPath, contents: updated })
        .pipe(Effect.result);
      if (write._tag === "Failure") {
        return jsonResponse({ error: write.failure.message }, 400);
      }
      return jsonResponse({
        path: relPath,
        replacements,
        bytesWritten: new TextEncoder().encode(updated).byteLength,
      });
    }

    if (op === "searchCode") {
      const query = typeof body.query === "string" ? body.query.trim() : "";
      if (!query) return jsonResponse({ error: "Missing query." }, 400);
      const limit =
        typeof body.limit === "number" && body.limit > 0
          ? Math.min(200, Math.floor(body.limit))
          : 50;
      const entriesService = yield* WorkspaceEntries.WorkspaceEntries;
      const search = yield* entriesService
        .searchContents({
          cwd: canonicalCwd,
          query,
          limit,
          caseSensitive: false,
          wholeWord: false,
          useRegex: false,
        })
        .pipe(Effect.result);
      if (search._tag === "Failure") {
        return jsonResponse({ error: String(search.failure) }, 400);
      }
      return jsonResponse({
        matches: search.success.matches.map((match) => ({
          path: match.path,
          line: match.lineNumber,
          column: (match.matchRanges[0]?.start ?? 0) + 1,
          preview: match.lineContent,
        })),
        truncated: search.success.truncated,
      });
    }

    if (op === "listFiles") {
      const query = typeof body.query === "string" ? body.query : "";
      const limit =
        typeof body.limit === "number" && body.limit > 0
          ? Math.min(200, Math.floor(body.limit))
          : 50;
      const entriesService = yield* WorkspaceEntries.WorkspaceEntries;
      const search = yield* entriesService
        .search({ cwd: canonicalCwd, query, limit })
        .pipe(Effect.result);
      if (search._tag === "Failure") {
        return jsonResponse({ error: String(search.failure) }, 400);
      }
      return jsonResponse({
        entries: search.success.entries.map((entry) => ({
          path: entry.path,
          kind: entry.kind,
        })),
        truncated: search.success.truncated,
      });
    }

    if (op === "exec") {
      const command = typeof body.command === "string" ? body.command.trim() : "";
      if (!command) return jsonResponse({ error: "Missing command." }, 400);
      const timeoutMs =
        typeof body.timeoutMs === "number" && body.timeoutMs > 0
          ? Math.min(120_000, Math.floor(body.timeoutMs))
          : 30_000;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const proc = ChildProcess.make("sh", ["-lc", command], {
        cwd: canonicalCwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      const result = yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(proc);
          const [stdout, stderr, exitCode] = yield* Effect.all(
            [
              collectCapped(handle.stdout, MAX_EXEC_OUTPUT_BYTES),
              collectCapped(handle.stderr, MAX_EXEC_OUTPUT_BYTES),
              handle.exitCode,
            ],
            { concurrency: "unbounded" },
          );
          return {
            exitCode: Number(exitCode),
            stdout: stdout.text,
            stderr: stderr.text,
            truncated: stdout.truncated || stderr.truncated,
          };
        }),
      ).pipe(
        Effect.timeoutOption(Duration.millis(timeoutMs)),
        Effect.orElseSucceed(() => null),
      );
      if (result === null) {
        return jsonResponse({ error: "Failed to spawn remote command." }, 500);
      }
      if (result._tag === "None") {
        return jsonResponse({ error: `Remote command timed out after ${timeoutMs}ms.` }, 408);
      }
      return jsonResponse(result.value);
    }

    if (op === "lsp") {
      const action = typeof body.action === "string" ? body.action : "";
      const file = typeof body.file === "string" ? body.file.trim() : undefined;
      const line = typeof body.line === "number" ? Math.max(0, Math.floor(body.line)) : 0;
      const character =
        typeof body.character === "number" ? Math.max(0, Math.floor(body.character)) : 0;
      const lsp = yield* LspManager.LspManager;

      if (action === "diagnostics") {
        const res = yield* lsp
          .diagnostics({ cwd: canonicalCwd, ...(file ? { path: file } : {}) })
          .pipe(Effect.result);
        if (res._tag === "Failure") return jsonResponse({ error: res.failure.message }, 400);
        return jsonResponse({
          summary: `${res.success.entries.length} file(s) with diagnostics`,
          data: res.success,
        });
      }

      if (!file) return jsonResponse({ error: "Missing file for LSP query." }, 400);
      const languageId = inferLspLanguage(file);
      if (!languageId) {
        return jsonResponse({ error: `Unsupported LSP file '${file}'.` }, 400);
      }
      if (action === "definition") {
        const res = yield* lsp
          .definition({ cwd: canonicalCwd, path: file, languageId, position: { line, character } })
          .pipe(Effect.result);
        if (res._tag === "Failure") return jsonResponse({ error: res.failure.message }, 400);
        return jsonResponse({
          summary: `${res.success.locations.length} definition(s)`,
          data: res.success,
        });
      }
      if (action === "references") {
        const res = yield* lsp
          .references({ cwd: canonicalCwd, path: file, languageId, position: { line, character } })
          .pipe(Effect.result);
        if (res._tag === "Failure") return jsonResponse({ error: res.failure.message }, 400);
        return jsonResponse({
          summary: `${res.success.locations.length} reference(s)`,
          data: res.success,
        });
      }
      if (action === "hover") {
        const res = yield* lsp
          .hover({ cwd: canonicalCwd, path: file, languageId, position: { line, character } })
          .pipe(Effect.result);
        if (res._tag === "Failure") return jsonResponse({ error: res.failure.message }, 400);
        return jsonResponse({
          summary: res.success.contents ? "Hover info available" : "No hover info",
          data: res.success,
        });
      }
      return jsonResponse({ error: `Unsupported LSP action '${action}'.` }, 400);
    }

    return jsonResponse({ error: `Unsupported op '${op}'.` }, 400);
  }),
);
