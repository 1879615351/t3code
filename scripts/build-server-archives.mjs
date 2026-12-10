#!/usr/bin/env node
// Builds per-platform t3 server archives into apps/desktop/prod-resources/server-archives/
// so Desktop SSH uploads the matching runtime directly over SSH without GitHub access.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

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
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );

  // Build standalone bundled-lsp archive once per matching host target so SSH server upgrades
  // only re-upload the lightweight t3 binary when clangd/basedpyright have not changed.
  if (targetKey === defaultTarget) {
    const lspArchivePath = NodePath.join(outputDir, `t3-lsp-${targetKey}.tar.gz`);
    const basedpyrightSrc = NodePath.join(
      repoRoot,
      "apps",
      "server",
      "node_modules",
      "basedpyright",
    );
    const clangdSrc = NodePath.join(repoRoot, "apps", "server", "bundled-lsp", "clangd");
    if (NodeFS.existsSync(basedpyrightSrc) || NodeFS.existsSync(clangdSrc)) {
      const stageRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-lsp-archive-"));
      try {
        const bundleDir = NodePath.join(stageRoot, "bundled-lsp");
        NodeFS.mkdirSync(bundleDir, { recursive: true });
        if (NodeFS.existsSync(basedpyrightSrc)) {
          NodeFS.cpSync(
            NodeFS.realpathSync(basedpyrightSrc),
            NodePath.join(bundleDir, "basedpyright"),
            {
              recursive: true,
            },
          );
        }
        if (NodeFS.existsSync(clangdSrc)) {
          NodeFS.cpSync(clangdSrc, NodePath.join(bundleDir, "clangd"), { recursive: true });
        }
        console.log(
          `[build-server-archives] Packing standalone LSP archive ${NodePath.basename(lspArchivePath)}...`,
        );
        NodeChildProcess.execFileSync(
          "tar",
          ["-czf", lspArchivePath, "-C", stageRoot, "bundled-lsp"],
          { cwd: repoRoot, stdio: "inherit" },
        );
      } finally {
        NodeFS.rmSync(stageRoot, { recursive: true, force: true });
      }
    }
  }
}

console.log(`[build-server-archives] Ready in ${outputDir}`);
