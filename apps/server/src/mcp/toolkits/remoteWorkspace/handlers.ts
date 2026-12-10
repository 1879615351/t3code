import * as Effect from "effect/Effect";

import * as RemoteWorkspaceBridge from "../../../remoteWorkspace/RemoteWorkspaceBridge.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { RemoteWorkspaceToolkit } from "./tools.ts";

const handlers = {
  remote_read_file: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const bridge = yield* RemoteWorkspaceBridge.RemoteWorkspaceBridge;
      return yield* bridge.readFile(input).pipe(Effect.mapError(unavailable));
    }),
  ),
  remote_write_file: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const bridge = yield* RemoteWorkspaceBridge.RemoteWorkspaceBridge;
      return yield* bridge.writeFile(input).pipe(Effect.mapError(unavailable));
    }),
  ),
  remote_edit_file: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const bridge = yield* RemoteWorkspaceBridge.RemoteWorkspaceBridge;
      return yield* bridge.editFile(input).pipe(Effect.mapError(unavailable));
    }),
  ),
  remote_list_files: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const bridge = yield* RemoteWorkspaceBridge.RemoteWorkspaceBridge;
      return yield* bridge.listFiles(input).pipe(Effect.mapError(unavailable));
    }),
  ),
  remote_search_code: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const bridge = yield* RemoteWorkspaceBridge.RemoteWorkspaceBridge;
      return yield* bridge.searchCode(input).pipe(Effect.mapError(unavailable));
    }),
  ),
  remote_exec: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const bridge = yield* RemoteWorkspaceBridge.RemoteWorkspaceBridge;
      return yield* bridge.exec(input).pipe(Effect.mapError(unavailable));
    }),
  ),
  remote_code_intel: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const bridge = yield* RemoteWorkspaceBridge.RemoteWorkspaceBridge;
      return yield* bridge.codeIntel(input).pipe(Effect.mapError(unavailable));
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof RemoteWorkspaceToolkit.tools>;

export const layer = McpToolAccess.toLayer(RemoteWorkspaceToolkit, handlers);
