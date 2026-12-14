import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

import { LspError, type LspInstallProgress, type LspServerKey } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { defaultLspStorageRoot } from "./LspRegistry.ts";

const CLANGD_VERSION = "19.1.2";
const BASEDPYRIGHT_VERSION = "1.29.1";
const INSTALL_TIMEOUT = Duration.minutes(8);
const VERSION_TIMEOUT = Duration.seconds(15);

export interface LspProbedBinary {
  readonly binaryPath: string;
  readonly version: string | null;
}

export class LspInstaller extends Context.Service<
  LspInstaller,
  {
    readonly storageRoot: string;
    readonly probe: (input: {
      readonly serverKey: LspServerKey;
      readonly cwd: string;
      readonly pythonInterpreter?: string | undefined;
    }) => Effect.Effect<LspProbedBinary | null>;
    readonly installHint: (serverKey: LspServerKey) => string;
    readonly install: (input: {
      readonly serverKey: LspServerKey;
      readonly onProgress: (progress: LspInstallProgress) => Effect.Effect<void>;
    }) => Effect.Effect<LspProbedBinary, LspError>;
  }
>()("t3/lsp/LspInstaller") {}

function extractVersionString(output: string): string | null {
  const match = /\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/u.exec(output);
  return match?.[0] ?? null;
}

function clangdArchiveSpec(
  platform: NodeJS.Platform,
  arch: string,
  mirrorBaseUrl: string | undefined,
): {
  readonly url: string;
  readonly archiveName: string;
  readonly format: "zip" | "tar.xz";
} | null {
  const base = (
    mirrorBaseUrl?.trim() || `https://github.com/clangd/clangd/releases/download/${CLANGD_VERSION}`
  ).replace(/\/$/u, "");
  if (platform === "linux" && (arch === "x64" || arch === "amd64")) {
    const archiveName = `clangd-linux-${CLANGD_VERSION}.zip`;
    return { url: `${base}/${archiveName}`, archiveName, format: "zip" };
  }
  if (platform === "darwin" && (arch === "arm64" || arch === "x64")) {
    const archiveName = `clangd-mac-${CLANGD_VERSION}.zip`;
    return { url: `${base}/${archiveName}`, archiveName, format: "zip" };
  }
  if (platform === "linux" && arch === "arm64") {
    const llvmBase = (
      mirrorBaseUrl?.trim() ||
      `https://github.com/llvm/llvm-project/releases/download/llvmorg-${CLANGD_VERSION}`
    ).replace(/\/$/u, "");
    const archiveName = `LLVM-${CLANGD_VERSION}-Linux-ARM64.tar.xz`;
    return { url: `${llvmBase}/${archiveName}`, archiveName, format: "tar.xz" };
  }
  return null;
}

export interface LspInstallerOptions {
  readonly storageRoot?: string;
}

const make = Effect.fn("LspInstaller.make")(function* (options: LspInstallerOptions = {}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const storageRoot = options.storageRoot ?? defaultLspStorageRoot();
  const locks = new Map<LspServerKey, Semaphore.Semaphore>();

  const lockFor = (key: LspServerKey) => {
    let sem = locks.get(key);
    if (!sem) {
      sem = Semaphore.makeUnsafe(1);
      locks.set(key, sem);
    }
    return sem;
  };

  const runCapture = Effect.fn("LspInstaller.runCapture")(function* (
    command: string,
    args: ReadonlyArray<string>,
    timeout: Duration.Duration,
    env?: NodeJS.ProcessEnv,
  ) {
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const proc = yield* spawner.spawn(
          ChildProcess.make(command, args, {
            ...(env === undefined ? {} : { env }),
            extendEnv: env === undefined,
            forceKillAfter: "2 seconds",
          }),
        );
        const [stdoutChunks, stderrChunks, exitCode] = yield* Effect.all(
          [
            proc.stdout.pipe(Stream.decodeText(), Stream.runCollect),
            proc.stderr.pipe(Stream.decodeText(), Stream.runCollect),
            proc.exitCode.pipe(Effect.map(Number)),
          ],
          { concurrency: "unbounded" },
        );
        return {
          stdout: Array.from(stdoutChunks).join(""),
          stderr: Array.from(stderrChunks).join(""),
          exitCode,
        };
      }),
    ).pipe(
      Effect.timeoutOption(timeout),
      Effect.mapError(
        (cause) =>
          new LspError({
            operation: "lsp.install.exec",
            reason: `Failed to execute '${command}'.`,
            cause,
          }),
      ),
      Effect.flatMap((opt) =>
        opt._tag === "Some"
          ? Effect.succeed(opt.value)
          : Effect.fail(
              new LspError({
                operation: "lsp.install.exec",
                reason: `Command '${command}' timed out.`,
              }),
            ),
      ),
    );
  });

  const verifyBinary = Effect.fn("LspInstaller.verifyBinary")(function* (
    binaryPath: string,
  ): Effect.fn.Return<LspProbedBinary | null> {
    if (!(yield* fs.exists(binaryPath).pipe(Effect.orElseSucceed(() => false)))) {
      return null;
    }
    const baseName = path.basename(binaryPath).toLowerCase();
    const isJsScript = /\.(?:c|m)?js$/iu.test(binaryPath);
    if (isJsScript || baseName.includes("pyright-langserver")) {
      // basedpyright-langserver rejects --version without an LSP transport flag (--stdio).
      const pkgPath = path.join(path.dirname(binaryPath), "package.json");
      const version = yield* fs.readFileString(pkgPath).pipe(
        Effect.map((raw) => {
          try {
            const parsed = JSON.parse(raw) as { version?: unknown };
            return typeof parsed.version === "string" ? parsed.version : null;
          } catch {
            return null;
          }
        }),
        Effect.orElseSucceed(() => null),
      );
      return { binaryPath, version };
    }
    const result = yield* runCapture(binaryPath, ["--version"], VERSION_TIMEOUT).pipe(
      Effect.orElseSucceed(() => null),
    );
    if (result === null || result.exitCode !== 0) return null;
    return {
      binaryPath,
      version: extractVersionString(`${result.stdout}\n${result.stderr}`),
    };
  });

  const bundledDir = yield* Config.String("T3CODE_BUNDLED_LSP_DIR").pipe(
    Config.withDefault(""),
    Effect.orElseSucceed(() => ""),
    Effect.map((value) => value.trim()),
  );

  const resolveBuiltinBasedpyrightCandidates = (): ReadonlyArray<string> => {
    const candidates: string[] = [];
    if (bundledDir) {
      candidates.push(path.join(bundledDir, "basedpyright", "langserver.index.js"));
    }
    const execDir = path.dirname(process.execPath);
    candidates.push(
      path.join(execDir, "bundled-lsp", "basedpyright", "langserver.index.js"),
      path.resolve(execDir, "..", "..", "bundled-lsp", "basedpyright", "langserver.index.js"),
    );
    const resourcesPath = (process as { readonly resourcesPath?: string }).resourcesPath;
    if (typeof resourcesPath === "string" && resourcesPath.length > 0) {
      candidates.push(path.join(resourcesPath, "lsp", "basedpyright", "langserver.index.js"));
    }
    try {
      const require = NodeModule.createRequire(import.meta.url);
      candidates.push(require.resolve("basedpyright/langserver.index.js"));
    } catch {
      // Fall back to adjacent bundled-lsp paths when running inside a SEA binary.
    }
    return candidates;
  };

  const resolveBundledClangdCandidates = Effect.fn("LspInstaller.resolveBundledClangdCandidates")(
    function* () {
      const platform = yield* HostProcess.Platform;
      const exeName = platform === "win32" ? "clangd.exe" : "clangd";
      const candidates: string[] = [];
      if (bundledDir) {
        candidates.push(path.join(bundledDir, "clangd", "bin", exeName));
      }
      const execDir = path.dirname(process.execPath);
      candidates.push(
        path.join(execDir, "bundled-lsp", "clangd", "bin", exeName),
        path.resolve(execDir, "..", "..", "bundled-lsp", "clangd", "bin", exeName),
      );
      const resourcesPath = (process as { readonly resourcesPath?: string }).resourcesPath;
      if (typeof resourcesPath === "string" && resourcesPath.length > 0) {
        candidates.push(path.join(resourcesPath, "lsp", "clangd", "bin", exeName));
      }
      const moduleDir = path.dirname(NodeURL.fileURLToPath(import.meta.url));
      candidates.push(
        path.resolve(moduleDir, "..", "..", "bundled-lsp", "clangd", "bin", exeName),
        path.resolve(moduleDir, "..", "bundled-lsp", "clangd", "bin", exeName),
      );
      return candidates;
    },
  );

  const findOnPath = Effect.fn("LspInstaller.findOnPath")(function* (names: ReadonlyArray<string>) {
    const platform = yield* HostProcess.Platform;
    const sep = platform === "win32" ? ";" : ":";
    const pathEnv = yield* Config.String("PATH").pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    );
    const dirs = pathEnv.split(sep).filter(Boolean);
    for (const name of names) {
      for (const dir of dirs) {
        const candidate = path.join(dir, name);
        const verified = yield* verifyBinary(candidate);
        if (verified !== null) return verified;
      }
    }
    return null;
  });

  const managedClangdDir = path.join(storageRoot, "clangd", CLANGD_VERSION);
  const managedClangdBin = path.join(managedClangdDir, "bin", "clangd");
  const managedPyrightUvBin = path.join(
    storageRoot,
    "python",
    "tools",
    "bin",
    "basedpyright-langserver",
  );
  const managedPyrightNpmBin = path.join(
    storageRoot,
    "python",
    BASEDPYRIGHT_VERSION,
    "node_modules",
    ".bin",
    "basedpyright-langserver",
  );

  const probe: LspInstaller["Service"]["probe"] = Effect.fn("LspInstaller.probe")(
    function* (input) {
      if (input.serverKey === "clangd") {
        const bundledCandidates = yield* resolveBundledClangdCandidates();
        for (const candidate of bundledCandidates) {
          const verified = yield* verifyBinary(candidate);
          if (verified !== null) return verified;
        }
        const fromPath = yield* findOnPath(["clangd", "clangd-19", "clangd-18", "clangd-17"]);
        if (fromPath !== null) return fromPath;
        return yield* verifyBinary(managedClangdBin);
      }

      // Python: prefer active workspace venv if it provides basedpyright, then built-in basedpyright,
      // then managed isolated installs and PATH.
      const candidates: string[] = [];
      if (input.pythonInterpreter) {
        const envBinDir = path.dirname(input.pythonInterpreter);
        candidates.push(
          path.join(envBinDir, "basedpyright-langserver"),
          path.join(envBinDir, "pyright-langserver"),
        );
      }
      candidates.push(
        path.join(input.cwd, ".venv", "bin", "basedpyright-langserver"),
        path.join(input.cwd, ".venv", "bin", "pyright-langserver"),
      );
      candidates.push(...resolveBuiltinBasedpyrightCandidates());
      candidates.push(managedPyrightUvBin, managedPyrightNpmBin);
      for (const candidate of candidates) {
        const verified = yield* verifyBinary(candidate);
        if (verified !== null) return verified;
      }
      return yield* findOnPath(["basedpyright-langserver", "pyright-langserver"]);
    },
  );

  const installHint: LspInstaller["Service"]["installHint"] = (serverKey) =>
    serverKey === "clangd"
      ? `Install clangd ${CLANGD_VERSION} into ~/.t3/lsp/clangd (for C++ & CUDA)`
      : `Install basedpyright ${BASEDPYRIGHT_VERSION} into ~/.t3/lsp/python (for Python)`;

  const installClangd = Effect.fn("LspInstaller.installClangd")(function* (
    onProgress: (progress: LspInstallProgress) => Effect.Effect<void>,
  ) {
    const existing = yield* verifyBinary(managedClangdBin);
    if (existing !== null) return existing;

    const platform = yield* HostProcess.Platform;
    const arch = yield* HostProcess.Architecture;
    const mirrorBaseUrl = yield* Config.String("T3CODE_LSP_MIRROR_URL").pipe(
      Config.option,
      Effect.orElseSucceed(() => undefined),
      Effect.map((opt) => (opt && opt._tag === "Some" ? opt.value : undefined)),
    );
    const spec = clangdArchiveSpec(platform, arch, mirrorBaseUrl);
    if (spec === null) {
      return yield* new LspError({
        operation: "lsp.install.clangd",
        reason: `No prebuilt clangd archive for ${platform} ${arch}. Install clangd with your system package manager.`,
      });
    }

    const parentDir = path.join(storageRoot, "clangd");
    yield* fs.makeDirectory(parentDir, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new LspError({
            operation: "lsp.install.clangd",
            reason: "Failed to create ~/.t3/lsp/clangd directory.",
            cause,
          }),
      ),
    );
    const now = yield* Clock.currentTimeMillis;
    const stagingDir = path.join(parentDir, `.staging-${now}`);
    const archivePath = path.join(stagingDir, spec.archiveName);
    const cleanup = fs.remove(stagingDir, { recursive: true, force: true }).pipe(Effect.ignore);

    return yield* Effect.gen(function* () {
      yield* fs.makeDirectory(stagingDir, { recursive: true }).pipe(
        Effect.mapError(
          (cause) =>
            new LspError({
              operation: "lsp.install.clangd",
              reason: "Failed to prepare staging directory.",
              cause,
            }),
        ),
      );
      yield* onProgress({ stage: "downloading", message: `Downloading ${spec.archiveName}…` });
      const dlScript = `if command -v curl >/dev/null 2>&1; then curl -fsSL --connect-timeout 30 "$1" -o "$2"; elif command -v wget >/dev/null 2>&1; then wget -q --timeout=30 "$1" -O "$2"; else echo "curl or wget is required" >&2; exit 1; fi`;
      const dl = yield* runCapture(
        "sh",
        ["-c", dlScript, "_", spec.url, archivePath],
        INSTALL_TIMEOUT,
      );
      if (dl.exitCode !== 0) {
        return yield* new LspError({
          operation: "lsp.install.clangd",
          reason: `Could not download ${spec.archiveName}. Set T3CODE_LSP_MIRROR_URL or install clangd manually.`,
        });
      }

      yield* onProgress({ stage: "extracting", message: `Extracting ${spec.archiveName}…` });
      const extractDir = path.join(stagingDir, "unpacked");
      yield* fs.makeDirectory(extractDir, { recursive: true }).pipe(Effect.ignore);
      if (spec.format === "zip") {
        const unzipScript = `if command -v unzip >/dev/null 2>&1; then unzip -q "$1" -d "$2"; elif command -v python3 >/dev/null 2>&1; then python3 -m zipfile -e "$1" "$2"; else echo "unzip or python3 is required" >&2; exit 1; fi`;
        const ex = yield* runCapture(
          "sh",
          ["-c", unzipScript, "_", archivePath, extractDir],
          INSTALL_TIMEOUT,
        );
        if (ex.exitCode !== 0) {
          return yield* new LspError({
            operation: "lsp.install.clangd",
            reason: `Could not extract ${spec.archiveName}.`,
          });
        }
      } else {
        const ex = yield* runCapture(
          "tar",
          ["-xJf", archivePath, "-C", extractDir],
          INSTALL_TIMEOUT,
        );
        if (ex.exitCode !== 0) {
          return yield* new LspError({
            operation: "lsp.install.clangd",
            reason: `Could not extract ${spec.archiveName}.`,
          });
        }
      }

      // Releases unpack into a single versioned top-level directory (e.g. clangd_19.1.2/bin/clangd).
      const entries = yield* fs
        .readDirectory(extractDir)
        .pipe(Effect.orElseSucceed(() => [] as string[]));
      const topDir = entries.length === 1 ? path.join(extractDir, entries[0]!) : extractDir;
      const stagedBin = path.join(topDir, "bin", "clangd");
      yield* fs.chmod(stagedBin, 0o755).pipe(Effect.ignore);

      yield* onProgress({ stage: "testing", message: "Verifying clangd binary…" });
      const tested = yield* verifyBinary(stagedBin);
      if (tested === null) {
        return yield* new LspError({
          operation: "lsp.install.clangd",
          reason: "Installed clangd binary failed its --version check on this host.",
        });
      }

      yield* fs.remove(managedClangdDir, { recursive: true, force: true }).pipe(Effect.ignore);
      yield* fs.rename(topDir, managedClangdDir).pipe(
        Effect.mapError(
          (cause) =>
            new LspError({
              operation: "lsp.install.clangd",
              reason: "Failed to move clangd into ~/.t3/lsp/clangd.",
              cause,
            }),
        ),
      );
      yield* fs
        .writeFileString(path.join(managedClangdDir, ".install-complete"), `${CLANGD_VERSION}\n`)
        .pipe(Effect.ignore);
      return { binaryPath: managedClangdBin, version: tested.version };
    }).pipe(Effect.ensuring(cleanup));
  });

  const installBasedpyright = Effect.fn("LspInstaller.installBasedpyright")(function* (
    onProgress: (progress: LspInstallProgress) => Effect.Effect<void>,
  ) {
    const existingUv = yield* verifyBinary(managedPyrightUvBin);
    if (existingUv !== null) return existingUv;
    const existingNpm = yield* verifyBinary(managedPyrightNpmBin);
    if (existingNpm !== null) return existingNpm;

    const pyRoot = path.join(storageRoot, "python");
    yield* fs.makeDirectory(pyRoot, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new LspError({
            operation: "lsp.install.basedpyright",
            reason: "Failed to create ~/.t3/lsp/python directory.",
            cause,
          }),
      ),
    );

    // Preferred path: isolated uv tool install into ~/.t3/lsp/python/tools
    const uvPath = (yield* findOnPath(["uv"]))?.binaryPath ?? null;
    if (uvPath !== null) {
      yield* onProgress({
        stage: "downloading",
        message: `Installing basedpyright ${BASEDPYRIGHT_VERSION} with uv…`,
      });
      const toolsDir = path.join(pyRoot, "tools");
      const binDir = path.join(toolsDir, "bin");
      yield* fs.makeDirectory(binDir, { recursive: true }).pipe(Effect.ignore);
      const res = yield* runCapture(
        uvPath,
        ["tool", "install", "--force", `basedpyright==${BASEDPYRIGHT_VERSION}`],
        INSTALL_TIMEOUT,
        {
          ...process.env,
          UV_TOOL_DIR: toolsDir,
          UV_TOOL_BIN_DIR: binDir,
        },
      );
      if (res.exitCode === 0) {
        yield* onProgress({ stage: "testing", message: "Verifying basedpyright-langserver…" });
        const verified = yield* verifyBinary(managedPyrightUvBin);
        if (verified !== null) return verified;
      }
    }

    // Fallback: isolated npm prefix install into ~/.t3/lsp/python/<version>
    const npmPath = (yield* findOnPath(["npm"]))?.binaryPath ?? null;
    if (npmPath !== null) {
      yield* onProgress({
        stage: "downloading",
        message: `Installing basedpyright ${BASEDPYRIGHT_VERSION} with npm…`,
      });
      const npmPrefix = path.join(pyRoot, BASEDPYRIGHT_VERSION);
      yield* fs.makeDirectory(npmPrefix, { recursive: true }).pipe(Effect.ignore);
      const res = yield* runCapture(
        npmPath,
        [
          "install",
          "--prefix",
          npmPrefix,
          "--no-audit",
          "--no-fund",
          `basedpyright@${BASEDPYRIGHT_VERSION}`,
        ],
        INSTALL_TIMEOUT,
      );
      if (res.exitCode === 0) {
        yield* onProgress({ stage: "testing", message: "Verifying basedpyright-langserver…" });
        const verified = yield* verifyBinary(managedPyrightNpmBin);
        if (verified !== null) return verified;
      }
    }

    return yield* new LspError({
      operation: "lsp.install.basedpyright",
      reason: "Could not install basedpyright (requires uv or npm on the host).",
    });
  });

  const install: LspInstaller["Service"]["install"] = Effect.fn("LspInstaller.install")(
    function* (input) {
      return yield* lockFor(input.serverKey).withPermits(1)(
        input.serverKey === "clangd"
          ? installClangd(input.onProgress)
          : installBasedpyright(input.onProgress),
      );
    },
  );

  return LspInstaller.of({
    storageRoot,
    probe,
    installHint,
    install,
  });
});

export const layer = Layer.effect(LspInstaller, make());
