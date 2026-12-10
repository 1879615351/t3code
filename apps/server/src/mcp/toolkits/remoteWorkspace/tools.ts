import {
  NonNegativeInt,
  OrchestratorMcpFailure,
  RemoteWorkspaceCodeIntelResult,
  RemoteWorkspaceEditFileResult,
  RemoteWorkspaceExecResult,
  RemoteWorkspaceListFilesResult,
  RemoteWorkspaceReadFileResult,
  RemoteWorkspaceSearchCodeResult,
  RemoteWorkspaceWriteFileResult,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as RemoteWorkspaceBridge from "../../../remoteWorkspace/RemoteWorkspaceBridge.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  RemoteWorkspaceBridge.RemoteWorkspaceBridge,
];

const RemoteReadFileTool = Tool.make("remote_read_file", {
  description:
    "Read a file from the active linked remote SSH workspace (optional 1-based line range).",
  parameters: Schema.Struct({
    path: TrimmedNonEmptyString,
    startLine: Schema.optional(NonNegativeInt),
    endLine: Schema.optional(NonNegativeInt),
    targetId: Schema.optional(TrimmedNonEmptyString),
  }),
  success: RemoteWorkspaceReadFileResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Read remote SSH file")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const RemoteWriteFileTool = Tool.make("remote_write_file", {
  description: "Write full file contents to a path in the active linked remote SSH workspace.",
  parameters: Schema.Struct({
    path: TrimmedNonEmptyString,
    contents: Schema.String,
    targetId: Schema.optional(TrimmedNonEmptyString),
  }),
  success: RemoteWorkspaceWriteFileResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Write remote SSH file")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const RemoteListFilesTool = Tool.make("remote_list_files", {
  description: "Search or list files in the active linked remote SSH workspace.",
  parameters: Schema.Struct({
    query: Schema.optional(Schema.String),
    limit: Schema.optional(NonNegativeInt),
    targetId: Schema.optional(TrimmedNonEmptyString),
  }),
  success: RemoteWorkspaceListFilesResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "List remote SSH files")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const RemoteExecTool = Tool.make("remote_exec", {
  description:
    "Run a shell command in the active linked remote SSH workspace (e.g. build, test, git, nvidia-smi).",
  parameters: Schema.Struct({
    command: TrimmedNonEmptyString,
    timeoutMs: Schema.optional(NonNegativeInt),
    targetId: Schema.optional(TrimmedNonEmptyString),
  }),
  success: RemoteWorkspaceExecResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Run command on remote SSH host")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true);

const RemoteCodeIntelTool = Tool.make("remote_code_intel", {
  description:
    "Query the remote SSH server's C++/CUDA/Python LSP (definition, references, hover, or diagnostics).",
  parameters: Schema.Struct({
    action: Schema.Literals(["definition", "references", "hover", "diagnostics"]),
    file: Schema.optional(TrimmedNonEmptyString),
    line: Schema.optional(NonNegativeInt),
    character: Schema.optional(NonNegativeInt),
    targetId: Schema.optional(TrimmedNonEmptyString),
  }),
  success: RemoteWorkspaceCodeIntelResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Query remote SSH LSP")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const RemoteEditFileTool = Tool.make("remote_edit_file", {
  description:
    "Replace an exact string in a file inside the active linked remote SSH workspace without rewriting the whole file.",
  parameters: Schema.Struct({
    path: TrimmedNonEmptyString,
    oldString: TrimmedNonEmptyString,
    newString: Schema.String,
    replaceAll: Schema.optional(Schema.Boolean),
    targetId: Schema.optional(TrimmedNonEmptyString),
  }),
  success: RemoteWorkspaceEditFileResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Edit remote SSH file")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, false);

const RemoteSearchCodeTool = Tool.make("remote_search_code", {
  description: "Search code contents across the active linked remote SSH workspace.",
  parameters: Schema.Struct({
    query: TrimmedNonEmptyString,
    limit: Schema.optional(NonNegativeInt),
    targetId: Schema.optional(TrimmedNonEmptyString),
  }),
  success: RemoteWorkspaceSearchCodeResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "Search remote SSH code")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

export const RemoteWorkspaceToolkit = Toolkit.make(
  RemoteReadFileTool,
  RemoteWriteFileTool,
  RemoteEditFileTool,
  RemoteListFilesTool,
  RemoteSearchCodeTool,
  RemoteExecTool,
  RemoteCodeIntelTool,
);
