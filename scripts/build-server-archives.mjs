#!/usr/bin/env node
// Builds per-platform t3 server archives into apps/desktop/prod-resources/server-archives/
// so Desktop SSH uploads the matching runtime directly over SSH without GitHub access.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeURL from "node:url";
import * as NodeZlib from "node:zlib";

const scriptDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const repoRoot = NodePath.resolve(scriptDir, "..");
const serverPkgPath = NodePath.join(repoRoot, "apps", "server", "package.json");
const serverPkg = JSON.parse(NodeFS.readFileSync(serverPkgPath, "utf8"));
const version = serverPkg.version;
const outputDir = NodePath.join(repoRoot, "apps", "desktop", "prod-resources", "server-archives");

// oxlint-disable-next-line t3code/no-global-process-runtime -- standalone build script outside Effect runtime
const hostPlatform = NodeOS.platform();
// oxlint-disable-next-line t3code/no-global-process-runtime -- standalone build script outside Effect runtime
const hostArch = NodeOS.arch();

const defaultTarget = `${hostPlatform === "darwin" ? "darwin" : "linux"}-${hostArch === "arm64" ? "arm64" : "x64"}`;
const args = process.argv.slice(2);
const targetsFlag = args.indexOf("--targets");
const rawTargets =
  (targetsFlag >= 0 ? args[targetsFlag + 1] : null) ??
  process.env.T3CODE_SERVER_ARCHIVE_TARGETS ??
  defaultTarget;
const wslOutputFlag = args.indexOf("--wsl-output-dir");
const wslOutputDir = wslOutputFlag >= 0 ? args[wslOutputFlag + 1] : null;
const targets = rawTargets
  .split(",")
  .map((entry) => entry.trim())
  .filter(Boolean);

const TARGET_MAP = {
  "linux-x64": { cliTarget: "linux-x64", archivePlatform: "linux", archiveArch: "x64" },
  "linux-arm64": { cliTarget: "linux-arm64", archivePlatform: "linux", archiveArch: "arm64" },
  "darwin-arm64": { cliTarget: "darwin-arm64", archivePlatform: "mac", archiveArch: "arm64" },
  "darwin-x64": { cliTarget: "darwin-x64", archivePlatform: "mac", archiveArch: "x64" },
};

NodeFS.mkdirSync(outputDir, { recursive: true });

async function writeChecksum(archive) {
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(archive)) hash.update(chunk);
  NodeFS.writeFileSync(`${archive}.sha256`, `${hash.digest("hex")}\n`);
}

const resourceMonitorDstDir = NodePath.join(repoRoot, "apps", "server", "dist", "resource-monitor");
const resourceMonitorExe =
  hostPlatform === "win32" ? "t3-resource-monitor.exe" : "t3-resource-monitor";
const resourceMonitorSrc = NodePath.join(
  repoRoot,
  "native",
  "resource-monitor",
  "target",
  "release",
  resourceMonitorExe,
);
if (!NodeFS.existsSync(NodePath.join(resourceMonitorDstDir, resourceMonitorExe))) {
  if (!NodeFS.existsSync(resourceMonitorSrc)) {
    console.log("[build-server-archives] Building native resource-monitor...");
    NodeChildProcess.execFileSync(
      "cargo",
      ["build", "--locked", "--release", "--manifest-path", "native/resource-monitor/Cargo.toml"],
      { cwd: repoRoot, stdio: "inherit" },
    );
  }
  NodeFS.mkdirSync(resourceMonitorDstDir, { recursive: true });
  NodeFS.copyFileSync(resourceMonitorSrc, NodePath.join(resourceMonitorDstDir, resourceMonitorExe));
}

for (const targetKey of targets) {
  const spec = TARGET_MAP[targetKey];
  if (!spec) {
    console.error(
      `[build-server-archives] Unsupported target '${targetKey}'. Supported: ${Object.keys(TARGET_MAP).join(", ")}`,
    );
    process.exit(1);
  }
  console.log(`[build-server-archives] Building t3 ${version} for ${targetKey}...`);
  NodeChildProcess.execFileSync(
    process.execPath,
    [
      NodePath.join(repoRoot, "apps", "server", "scripts", "cli.ts"),
      "build-exe",
      "--target",
      spec.cliTarget,
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );
  NodeChildProcess.execFileSync(
    process.execPath,
    [
      NodePath.join(repoRoot, "scripts", "build-cli-archive.ts"),
      "--platform",
      spec.archivePlatform,
      "--arch",
      spec.archiveArch,
      "--version",
      version,
      "--output-dir",
      outputDir,
      "--ssh-runtime",
      "--zstd",
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );

  const zstArchive = NodePath.join(outputDir, `t3-${version}-${targetKey}.tar.zst`);
  await writeChecksum(zstArchive);
  // Remove superseded gzip archive so desktop builds never package both copies.
  const legacyGzArchive = NodePath.join(outputDir, `t3-${version}-${targetKey}.tar.gz`);
  NodeFS.rmSync(legacyGzArchive, { force: true });
  NodeFS.rmSync(`${legacyGzArchive}.sha256`, { force: true });

  if (wslOutputDir && targetKey === "linux-x64") {
    NodeFS.mkdirSync(wslOutputDir, { recursive: true });
    console.log(
      `[build-server-archives] Building compact WSL runtime archive into ${wslOutputDir}...`,
    );
    NodeChildProcess.execFileSync(
      process.execPath,
      [
        NodePath.join(repoRoot, "scripts", "build-cli-archive.ts"),
        "--platform",
        spec.archivePlatform,
        "--arch",
        spec.archiveArch,
        "--version",
        version,
        "--output-dir",
        wslOutputDir,
        "--wsl-runtime",
      ],
      { cwd: repoRoot, stdio: "inherit" },
    );
    await writeChecksum(NodePath.join(wslOutputDir, `t3-${version}-${targetKey}.tar.gz`));
  }
}

// basedpyright is JavaScript run by the remote t3 executable. Never label the
// build host's native clangd as a binary for a different SSH target.
async function packLsp(serverKey, source, archiveStem) {
  if (!NodeFS.existsSync(source)) return false;
  const archiveName = `${archiveStem}.tar.zst`;
  const archive = NodePath.join(outputDir, archiveName);
  const stageRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-lsp-archive-"));
  try {
    const toolDir = NodePath.join(stageRoot, "bundled-lsp", serverKey);
    NodeFS.cpSync(NodeFS.realpathSync(source), toolDir, {
      recursive: true,
      filter: (path) => !path.endsWith(".map") && NodePath.basename(path) !== "node_modules",
    });
    if (serverKey === "clangd" && hostPlatform === "linux") {
      // Only strip the staged Linux ELF. The macOS executable has a code signature.
      const clangd = NodePath.join(toolDir, "bin", "clangd");
      NodeChildProcess.execFileSync("strip", ["--strip-all", clangd]);
      NodeChildProcess.execFileSync(clangd, ["--version"], { stdio: "inherit" });
    }
    console.log(`[build-server-archives] Packing ${archiveName}...`);
    const rawTar = NodePath.join(stageRoot, `${archiveStem}.tar`);
    NodeChildProcess.execFileSync(
      "tar",
      [
        ...(hostPlatform === "linux"
          ? ["--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner"]
          : []),
        "-cf",
        rawTar,
        "-C",
        stageRoot,
        "bundled-lsp",
      ],
      { cwd: repoRoot, stdio: "inherit" },
    );
    const zstdCli = NodeChildProcess.spawnSync(
      "zstd",
      ["-T0", "-19", "--force", "-q", "-o", archive, rawTar],
      { cwd: repoRoot, stdio: "inherit" },
    );
    if (zstdCli.status !== 0) {
      // Single-threaded fallback avoids Node 26's multi-worker ZstdCompress EOF stream race.
      await NodeStreamPromises.pipeline(
        NodeFS.createReadStream(rawTar),
        NodeZlib.createZstdCompress({
          params: {
            [NodeZlib.constants.ZSTD_c_compressionLevel]: 19,
          },
        }),
        NodeFS.createWriteStream(archive),
      );
    }
    await writeChecksum(archive);
    const legacyGz = NodePath.join(outputDir, `${archiveStem}.tar.gz`);
    NodeFS.rmSync(legacyGz, { force: true });
    NodeFS.rmSync(`${legacyGz}.sha256`, { force: true });
    return true;
  } finally {
    NodeFS.rmSync(stageRoot, { recursive: true, force: true });
  }
}

const serverDir = NodePath.join(repoRoot, "apps", "server");
const hasPython = await packLsp(
  "basedpyright",
  NodePath.join(serverDir, "node_modules", "basedpyright"),
  "t3-lsp-basedpyright",
);
const hostTarget = `${hostPlatform}-${hostArch}`;
if (targets.includes(hostTarget)) {
  const hasClangd = await packLsp(
    "clangd",
    NodePath.join(serverDir, "bundled-lsp", "clangd"),
    `t3-lsp-clangd-${hostTarget}`,
  );
  if (hasPython && hasClangd) {
    // Incremental desktop builds copy this entire directory into the installer.
    for (const ext of ["tar.gz", "tar.zst"]) {
      const legacy = NodePath.join(outputDir, `t3-lsp-${hostTarget}.${ext}`);
      NodeFS.rmSync(legacy, { force: true });
      NodeFS.rmSync(`${legacy}.sha256`, { force: true });
    }
  }
}

console.log(`[build-server-archives] Ready in ${outputDir}`);
