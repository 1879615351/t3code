#!/usr/bin/env node
/**
 * Stages a bundled clangd binary into apps/server/bundled-lsp/clangd/bin/clangd
 * for C++ / CUDA built-in LSP support.
 *
 * Usage:
 *   node apps/server/scripts/bundle-clangd.mjs [--version 19.1.2] [--mirror-url <url>]
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const DEFAULT_VERSION = "19.1.2";
const args = process.argv.slice(2);
const versionFlag = args.indexOf("--version");
const version = (versionFlag >= 0 ? args[versionFlag + 1] : null) ?? DEFAULT_VERSION;
const mirrorFlag = args.indexOf("--mirror-url");
const mirrorUrl =
  (mirrorFlag >= 0 ? args[mirrorFlag + 1] : null) ?? process.env.T3CODE_LSP_MIRROR_URL ?? "";

// oxlint-disable-next-line t3code/no-global-process-runtime -- standalone build script outside Effect runtime
const hostPlatform = NodeOS.platform();
// oxlint-disable-next-line t3code/no-global-process-runtime -- standalone build script outside Effect runtime
const hostArch = NodeOS.arch();
const scriptDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const serverDir = NodePath.resolve(scriptDir, "..");
const targetDir = NodePath.join(serverDir, "bundled-lsp", "clangd");
const exeName = hostPlatform === "win32" ? "clangd.exe" : "clangd";
const targetBin = NodePath.join(targetDir, "bin", exeName);

if (NodeFS.existsSync(targetBin)) {
  console.log(`[bundle-clangd] already staged at ${targetBin}`);
  process.exit(0);
}

function archiveAssetName() {
  if (hostPlatform === "linux" && hostArch === "x64") {
    return `clangd-linux-${version}.zip`;
  }
  if (hostPlatform === "darwin" && (hostArch === "arm64" || hostArch === "x64")) {
    return `clangd-mac-${version}.zip`;
  }
  if (hostPlatform === "win32" && hostArch === "x64") {
    return `clangd-windows-${version}.zip`;
  }
  return null;
}

const asset = archiveAssetName();
if (!asset) {
  console.error(`[bundle-clangd] unsupported platform/arch: ${hostPlatform}/${hostArch}`);
  process.exit(1);
}

const baseUrl = mirrorUrl
  ? mirrorUrl.replace(/\/+$/u, "")
  : `https://github.com/clangd/clangd/releases/download/${version}`;
const url = `${baseUrl}/${asset}`;

const stagingDir = NodePath.join(serverDir, "bundled-lsp", `.staging-${Date.now()}`);
const zipPath = NodePath.join(stagingDir, asset);
const extractDir = NodePath.join(stagingDir, "extract");

NodeFS.mkdirSync(extractDir, { recursive: true });
try {
  console.log(`[bundle-clangd] downloading ${url}`);
  NodeChildProcess.execFileSync("curl", ["-fSL", "--retry", "2", "-o", zipPath, url], {
    stdio: "inherit",
  });
  NodeChildProcess.execFileSync("unzip", ["-oq", zipPath, "-d", extractDir], {
    stdio: "inherit",
  });
  const topEntries = NodeFS.readdirSync(extractDir);
  const extractedRoot =
    topEntries.length === 1 &&
    NodeFS.statSync(NodePath.join(extractDir, topEntries[0])).isDirectory()
      ? NodePath.join(extractDir, topEntries[0])
      : extractDir;
  NodeFS.rmSync(targetDir, { recursive: true, force: true });
  NodeFS.renameSync(extractedRoot, targetDir);
  if (hostPlatform !== "win32") {
    NodeFS.chmodSync(targetBin, 0o755);
  }
  console.log(`[bundle-clangd] staged ${targetBin}`);
} finally {
  NodeFS.rmSync(stagingDir, { recursive: true, force: true });
}
