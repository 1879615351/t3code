import {
  LspDiagnosticsResult,
  LspDocumentSymbolsResult,
  LspHoverResult,
  LspLanguageId,
  LspLocationsResult,
  NonBlankString,
  NonNegativeInt,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as LspManager from "../../../lsp/LspManager.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ProjectService.ProjectService,
  LspManager.LspManager,
];

const CodePositionParams = Schema.Struct({
  file: TrimmedNonEmptyString.annotate({
    description: "Workspace-relative path or absolute external header/library path.",
  }),
  line: NonNegativeInt.annotate({ description: "0-based line number." }),
  character: NonNegativeInt.annotate({ description: "0-based UTF-16 column." }),
  languageId: Schema.optional(LspLanguageId),
  cwd: Schema.optional(NonBlankString),
});

const CodeDefinitionTool = Tool.make("code_definition", {
  description:
    "Resolve symbol definition locations via the workspace language server (C++/CUDA/Python).",
  parameters: CodePositionParams,
  success: LspLocationsResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Go to symbol definition")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const CodeReferencesTool = Tool.make("code_references", {
  description:
    "Find workspace references to the symbol at a position via the language server (C++/CUDA/Python).",
  parameters: CodePositionParams,
  success: LspLocationsResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Find symbol references")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const CodeHoverTool = Tool.make("code_hover", {
  description:
    "Get type signature and documentation hover for the symbol at a position (C++/CUDA/Python).",
  parameters: CodePositionParams,
  success: LspHoverResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get symbol hover info")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const CodeDocumentSymbolsTool = Tool.make("code_document_symbols", {
  description: "List functions, classes, structs, and symbols in a file (C++/CUDA/Python).",
  parameters: Schema.Struct({
    file: TrimmedNonEmptyString,
    languageId: Schema.optional(LspLanguageId),
    cwd: Schema.optional(NonBlankString),
  }),
  success: LspDocumentSymbolsResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List document symbols")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const CodeDiagnosticsTool = Tool.make("code_diagnostics", {
  description:
    "Return current language server diagnostics (errors/warnings) for a file or the whole workspace.",
  parameters: Schema.Struct({
    file: Schema.optional(TrimmedNonEmptyString),
    cwd: Schema.optional(NonBlankString),
  }),
  success: LspDiagnosticsResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Get workspace diagnostics")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

export const CodeToolkit = Toolkit.make(
  CodeDefinitionTool,
  CodeReferencesTool,
  CodeHoverTool,
  CodeDocumentSymbolsTool,
  CodeDiagnosticsTool,
);
