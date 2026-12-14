import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as LspInstaller from "./LspInstaller.ts";
import * as LspManager from "./LspManager.ts";
import { ensureManagedClangdConfigDir } from "./LspRegistry.ts";

const FAKE_LSP_SERVER_JS = `
const path = require("node:path");
const { pathToFileURL } = require("node:url");
let buf = Buffer.alloc(0);
function send(msg) {
  const body = Buffer.from(JSON.stringify(msg), "utf8");
  process.stdout.write("Content-Length: " + body.length + "\\r\\n\\r\\n");
  process.stdout.write(body);
}
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  while (true) {
    const idx = buf.indexOf("\\r\\n\\r\\n");
    if (idx === -1) break;
    const header = buf.slice(0, idx).toString("utf8");
    const match = /content-length:\\s*(\\d+)/i.exec(header);
    const len = match ? Number(match[1]) : 0;
    if (buf.length < idx + 4 + len) break;
    const msg = JSON.parse(buf.slice(idx + 4, idx + 4 + len).toString("utf8"));
    buf = buf.slice(idx + 4 + len);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { capabilities: { hoverProvider: true, definitionProvider: true, documentSymbolProvider: true } } });
    } else if (msg.method === "textDocument/didOpen") {
      send({
        jsonrpc: "2.0",
        method: "textDocument/publishDiagnostics",
        params: {
          uri: msg.params.textDocument.uri,
          diagnostics: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 6 } }, severity: 1, source: "fake-lsp", message: "kernel syntax check" }],
        },
      });
    } else if (msg.method === "textDocument/definition") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: [
          { uri: msg.params.textDocument.uri, range: { start: { line: 2, character: 0 }, end: { line: 2, character: 10 } } },
          { uri: pathToFileURL("/usr/local/cuda/include/cuda_runtime.h").toString(), range: { start: { line: 10, character: 0 }, end: { line: 10, character: 12 } } },
        ],
      });
    } else if (msg.method === "textDocument/hover") {
      send({ jsonrpc: "2.0", id: msg.id, result: { contents: { kind: "markdown", value: "\`\`\`cuda\\n__global__ void matmul()\\n\`\`\`" } } });
    } else if (msg.method === "textDocument/documentSymbol") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: [
          {
            name: "matmul",
            kind: 12,
            range: { start: { line: 0, character: 0 }, end: { line: 5, character: 1 } },
            selectionRange: { start: { line: 0, character: 16 }, end: { line: 0, character: 22 } },
          },
        ],
      });
    } else if (msg.method === "shutdown") {
      send({ jsonrpc: "2.0", id: msg.id, result: null });
    } else if (msg.method === "exit") {
      process.exit(0);
    }
  }
});
`;

describe("LspManager", () => {
  it.live("finds a Python bundle added after SSH startup and keeps the workspace override", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lsp-ssh-" });
      const dir = path.join(cwd, "bundled-lsp");
      const config = ConfigProvider.layer(
        ConfigProvider.fromUnknown({ T3CODE_BUNDLED_LSP_DIR: dir }),
      );
      const installer = yield* Effect.provide(
        LspInstaller.LspInstaller,
        LspInstaller.layer.pipe(Layer.provide(config)),
      );
      const python = installer.probe({ cwd, serverKey: "basedpyright" });
      const bundled = path.join(dir, "basedpyright", "langserver.index.js");
      yield* fs.makeDirectory(path.dirname(bundled), { recursive: true });
      yield* fs.writeFileString(bundled, "");
      assert.strictEqual((yield* python)?.binaryPath, bundled);
      const workspace = path.join(cwd, ".venv", "bin", "pyright-langserver");
      yield* fs.makeDirectory(path.dirname(workspace), { recursive: true });
      yield* fs.writeFileString(workspace, "");
      assert.strictEqual((yield* python)?.binaryPath, workspace);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    "enforces manual install gate, runs stdio LSP queries, and maps external read-only locations",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-lsp-test-" });
          const workspaceDir = path.join(root, "workspace");
          const lspRoot = path.join(root, "lsp");
          const fakeScript = path.join(root, "fake-lsp.cjs");
          const fakeBin = path.join(root, "fake-clangd.sh");
          yield* fs.makeDirectory(workspaceDir, { recursive: true });
          yield* fs.writeFileString(
            path.join(workspaceDir, "kernel.cu"),
            "__global__ void matmul() {}\n",
          );
          yield* fs.writeFileString(fakeScript, FAKE_LSP_SERVER_JS);
          yield* fs.writeFileString(
            fakeBin,
            `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fakeScript)}\n`,
          );
          yield* fs.chmod(fakeBin, 0o755);

          let installed = false;
          const installerLayer = Layer.succeed(
            LspInstaller.LspInstaller,
            LspInstaller.LspInstaller.of({
              storageRoot: lspRoot,
              probe: () =>
                Effect.succeed(installed ? { binaryPath: fakeBin, version: "19.1.2" } : null),
              installHint: () => "Install clangd 19.1.2",
              install: ({ onProgress }) =>
                Effect.gen(function* () {
                  yield* onProgress({ stage: "downloading", message: "Downloading…" });
                  installed = true;
                  return { binaryPath: fakeBin, version: "19.1.2" };
                }),
            }),
          );

          const configLayer = ServerConfig.ServerConfig.layerTest(workspaceDir, root);
          const knownWorkspacesLayer = Layer.succeed(
            KnownWorkspaces.KnownWorkspaces,
            KnownWorkspaces.KnownWorkspaces.of({
              contains: () => Effect.succeed(false),
              assertContains: () => Effect.void,
            }),
          );
          const lspLayer = LspManager.layerWithoutDependencies.pipe(
            Layer.provide(installerLayer),
            Layer.provide(configLayer),
            Layer.provide(knownWorkspacesLayer),
          );

          const manager = yield* Effect.provide(LspManager.LspManager, lspLayer);

          const [snapshot, simultaneous, otherWorkspace] = yield* Effect.all(
            [
              manager.getSystemStats({ cwd: workspaceDir }),
              manager.getSystemStats({ cwd: workspaceDir }),
              manager.getSystemStats({ cwd: root }),
            ],
            { concurrency: "unbounded" },
          );
          assert.strictEqual(snapshot, simultaneous);
          assert.notStrictEqual(snapshot, otherWorkspace);

          // 1. D4: ensureServer must NOT auto-install when binary is absent.
          const probed = yield* manager.ensureServer({ cwd: workspaceDir, languageId: "cuda" });
          assert.strictEqual(probed.phase, "needs_install");
          assert.isFalse(installed);

          // 2. Explicit user installServer installs and transitions to ready.
          const ready = yield* manager.installServer({ cwd: workspaceDir, serverKey: "clangd" });
          assert.strictEqual(ready.phase, "ready");
          assert.isTrue(installed);

          // 3. Open document and query definition (workspace + external CUDA header), hover, symbols.
          yield* manager.syncDocument({
            cwd: workspaceDir,
            path: "kernel.cu",
            languageId: "cuda",
            action: "open",
            version: 1,
            text: "__global__ void matmul() {}\n",
          });

          const def = yield* manager.definition({
            cwd: workspaceDir,
            path: "kernel.cu",
            languageId: "cuda",
            position: { line: 0, character: 16 },
          });
          assert.strictEqual(def.locations.length, 2);
          assert.strictEqual(def.locations[0]?.path, "kernel.cu");
          assert.isFalse(def.locations[0]?.external);
          assert.strictEqual(def.locations[1]?.path, "/usr/local/cuda/include/cuda_runtime.h");
          assert.isTrue(def.locations[1]?.external);

          const hover = yield* manager.hover({
            cwd: workspaceDir,
            path: "kernel.cu",
            languageId: "cuda",
            position: { line: 0, character: 16 },
          });
          assert.include(hover.contents ?? "", "__global__ void matmul");

          const symbols = yield* manager.documentSymbols({
            cwd: workspaceDir,
            path: "kernel.cu",
            languageId: "cuda",
          });
          assert.strictEqual(symbols.symbols[0]?.name, "matmul");
          assert.strictEqual(symbols.symbols[0]?.kind, "function");

          // 4. Managed clangd config strips nvcc flags out-of-tree without touching repo.
          const configDir = yield* ensureManagedClangdConfigDir({
            lspRoot,
            cwd: workspaceDir,
            cudaPath: "/usr/local/cuda",
          });
          assert.isNotNull(configDir);
          const yaml = yield* fs.readFileString(path.join(configDir!, "clangd", "config.yaml"));
          assert.include(yaml, "--cuda-path=/usr/local/cuda");
          assert.include(yaml, "-forward-unknown-to-host-compiler");
          assert.isFalse(yield* fs.exists(path.join(workspaceDir, ".clangd")));
        }),
      ).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
  );
});
