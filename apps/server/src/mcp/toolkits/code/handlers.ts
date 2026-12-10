import { type LspLanguageId, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as LspManager from "../../../lsp/LspManager.ts";
import * as Project from "../../../project/ProjectService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readThread, unavailable } from "../../threadAccess.ts";
import { CodeToolkit } from "./tools.ts";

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
    lower.endsWith(".hxx") ||
    lower.endsWith(".inl") ||
    lower.endsWith(".ipp") ||
    lower.endsWith(".tpp")
  ) {
    return "cpp";
  }
  return null;
}

const resolveWorkspaceCwd = Effect.fn("CodeToolkit.resolveWorkspaceCwd")(function* (
  explicitCwd: string | undefined,
) {
  if (explicitCwd) return explicitCwd;
  const {
    projection: { thread },
  } = yield* readThread(undefined);
  if (thread.worktreePath) return thread.worktreePath;
  const projects = yield* Project.ProjectService;
  const project = yield* projects.getById(thread.projectId).pipe(Effect.mapError(unavailable));
  if (Option.isNone(project)) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Workspace could not be resolved; pass `cwd` explicitly.",
    });
  }
  return project.value.workspaceRoot;
});

const resolveLanguageId = Effect.fn("CodeToolkit.resolveLanguageId")(function* (
  file: string,
  explicitLanguageId: LspLanguageId | undefined,
) {
  const resolved = explicitLanguageId ?? inferLspLanguage(file);
  if (resolved) return resolved;
  return yield* new OrchestratorMcpFailure({
    code: "invalid_request",
    message: `Unsupported language for '${file}'. Supported: cpp, cuda, python.`,
  });
});

const handlers = {
  code_definition: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const languageId = yield* resolveLanguageId(input.file, input.languageId);
      const lsp = yield* LspManager.LspManager;
      return yield* lsp
        .definition({
          cwd,
          path: input.file,
          languageId,
          position: { line: input.line, character: input.character },
        })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
  code_references: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const languageId = yield* resolveLanguageId(input.file, input.languageId);
      const lsp = yield* LspManager.LspManager;
      return yield* lsp
        .references({
          cwd,
          path: input.file,
          languageId,
          position: { line: input.line, character: input.character },
        })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
  code_hover: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const languageId = yield* resolveLanguageId(input.file, input.languageId);
      const lsp = yield* LspManager.LspManager;
      return yield* lsp
        .hover({
          cwd,
          path: input.file,
          languageId,
          position: { line: input.line, character: input.character },
        })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
  code_document_symbols: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const languageId = yield* resolveLanguageId(input.file, input.languageId);
      const lsp = yield* LspManager.LspManager;
      return yield* lsp
        .documentSymbols({
          cwd,
          path: input.file,
          languageId,
        })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
  code_diagnostics: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const cwd = yield* resolveWorkspaceCwd(input.cwd);
      const lsp = yield* LspManager.LspManager;
      return yield* lsp
        .diagnostics({
          cwd,
          ...(input.file ? { path: input.file } : {}),
        })
        .pipe(Effect.mapError(unavailable));
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof CodeToolkit.tools>;

export const layer = McpToolAccess.toLayer(CodeToolkit, handlers);
