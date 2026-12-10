// @effect-diagnostics nodeBuiltinImport:off - os.cpus/homedir and url fileURLToPath/pathToFileURL have no Effect Platform equivalents
import * as NodeOS from "node:os";
import * as NodeSea from "node:sea";
import * as NodeURL from "node:url";

import type {
  LspDetectedEnvironment,
  LspLanguageId,
  LspListEnvironmentsResult,
  LspPythonEnvironmentCandidate,
  LspServerKey,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

const encoder = new TextEncoder();

export const LSP_SERVER_LANGUAGES: Readonly<Record<LspServerKey, ReadonlyArray<LspLanguageId>>> = {
  clangd: ["cpp", "cuda"],
  basedpyright: ["python"],
};

export function serverKeyForLanguage(languageId: LspLanguageId): LspServerKey {
  switch (languageId) {
    case "cpp":
    case "cuda":
      return "clangd";
    case "python":
      return "basedpyright";
  }
}

export function lspWireLanguageId(languageId: LspLanguageId): string {
  switch (languageId) {
    case "cuda":
      return "cuda-cpp";
    case "cpp":
      return "cpp";
    case "python":
      return "python";
  }
}

export function pathToFileUri(absolutePath: string): string {
  return NodeURL.pathToFileURL(absolutePath).toString();
}

export function fileUriToPath(uri: string): string | null {
  if (!uri.startsWith("file://")) return null;
  try {
    return NodeURL.fileURLToPath(uri);
  } catch {
    return null;
  }
}

export function defaultLspStorageRoot(homeDir = NodeOS.homedir()): string {
  return `${homeDir}/.t3/lsp`;
}

const COMPILE_COMMANDS_CANDIDATE_DIRS = [
  ".",
  "build",
  "build-debug",
  "build-release",
  "cmake-build-debug",
  "cmake-build-release",
  "out",
  ".build",
] as const;

export const discoverCompileCommandsDirs = Effect.fn("LspRegistry.discoverCompileCommandsDirs")(
  function* (cwd: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const found: Array<{ readonly dir: string; readonly mtimeMs: number }> = [];
    for (const rel of COMPILE_COMMANDS_CANDIDATE_DIRS) {
      const candidateDir = rel === "." ? cwd : path.join(cwd, rel);
      const file = path.join(candidateDir, "compile_commands.json");
      const stat = yield* fs.stat(file).pipe(Effect.option);
      if (Option.isSome(stat) && stat.value.type === "File") {
        const mtimeMs = Option.match(stat.value.mtime, {
          onNone: () => 0,
          onSome: (date) => date.getTime(),
        });
        found.push({ dir: candidateDir, mtimeMs });
      }
    }
    found.sort((a, b) => {
      if (a.dir === cwd) return -1;
      if (b.dir === cwd) return 1;
      return b.mtimeMs - a.mtimeMs;
    });
    return found.map((entry) => entry.dir);
  },
);

export const discoverCudaPath = Effect.fn("LspRegistry.discoverCudaPath")(function* (
  env: NodeJS.ProcessEnv,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const candidates = [env.CUDA_HOME?.trim(), env.CUDA_PATH?.trim(), "/usr/local/cuda"].filter(
    (value): value is string => Boolean(value),
  );

  for (const candidate of candidates) {
    const header = path.join(candidate, "include", "cuda_runtime.h");
    const exists = yield* fs.exists(header).pipe(Effect.orElseSucceed(() => false));
    if (exists) return candidate;
  }

  const pathEntries = (env.PATH ?? "").split(path.sep === "\\" ? ";" : ":").filter(Boolean);
  for (const binDir of pathEntries) {
    const nvcc = path.join(binDir, "nvcc");
    const exists = yield* fs.exists(nvcc).pipe(Effect.orElseSucceed(() => false));
    if (!exists) continue;
    const resolved = yield* fs.realPath(nvcc).pipe(Effect.orElseSucceed(() => nvcc));
    const root = path.dirname(path.dirname(resolved));
    const header = path.join(root, "include", "cuda_runtime.h");
    if (yield* fs.exists(header).pipe(Effect.orElseSucceed(() => false))) {
      return root;
    }
  }
  return null;
});

const CONDA_ROOT_CANDIDATES = (homeDir: string) => [
  `${homeDir}/miniconda3/envs`,
  `${homeDir}/anaconda3/envs`,
  `${homeDir}/mambaforge/envs`,
  `${homeDir}/miniforge3/envs`,
  "/opt/conda/envs",
];

export const discoverPythonInterpreters = Effect.fn("LspRegistry.discoverPythonInterpreters")(
  function* (cwd: string, env: NodeJS.ProcessEnv, homeDir = NodeOS.homedir()) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const seen = new Set<string>();
    const results: LspPythonEnvironmentCandidate[] = [];

    const addIfExists = Effect.fnUntraced(function* (candidatePath: string, label: string) {
      if (seen.has(candidatePath)) return;
      const exists = yield* fs.exists(candidatePath).pipe(Effect.orElseSucceed(() => false));
      if (!exists) return;
      seen.add(candidatePath);
      results.push({ path: candidatePath, label });
    });

    const platform = yield* HostProcess.Platform;
    const pyName = platform === "win32" ? "python.exe" : "python";
    const binSub = platform === "win32" ? "Scripts" : "bin";

    yield* addIfExists(path.join(cwd, ".venv", binSub, pyName), ".venv");
    yield* addIfExists(path.join(cwd, "venv", binSub, pyName), "venv");

    if (env.VIRTUAL_ENV?.trim()) {
      const venvDir = env.VIRTUAL_ENV.trim();
      yield* addIfExists(path.join(venvDir, binSub, pyName), `venv:${path.basename(venvDir)}`);
    }
    if (env.CONDA_PREFIX?.trim()) {
      const condaDir = env.CONDA_PREFIX.trim();
      yield* addIfExists(path.join(condaDir, binSub, pyName), `conda:${path.basename(condaDir)}`);
    }

    for (const envsDir of CONDA_ROOT_CANDIDATES(homeDir)) {
      const entries = yield* fs
        .readDirectory(envsDir)
        .pipe(Effect.orElseSucceed(() => [] as string[]));
      for (const name of entries.slice(0, 32)) {
        yield* addIfExists(path.join(envsDir, name, binSub, pyName), `conda:${name}`);
      }
    }

    const pathEntries = (env.PATH ?? "").split(path.sep === "\\" ? ";" : ":").filter(Boolean);
    for (const binDir of pathEntries) {
      const candidate = path.join(binDir, platform === "win32" ? "python.exe" : "python3");
      if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
        yield* addIfExists(candidate, "system");
        break;
      }
    }

    return results;
  },
);

export const discoverWorkspaceEnvironments = Effect.fn("LspRegistry.discoverWorkspaceEnvironments")(
  function* (
    cwd: string,
    env: NodeJS.ProcessEnv,
  ): Effect.fn.Return<LspListEnvironmentsResult, never, FileSystem.FileSystem | Path.Path> {
    const [pythonInterpreters, compileCommandsDirs, cudaPath] = yield* Effect.all([
      discoverPythonInterpreters(cwd, env),
      discoverCompileCommandsDirs(cwd),
      discoverCudaPath(env),
    ]);
    return { pythonInterpreters, compileCommandsDirs, cudaPath };
  },
);

/**
 * Generates an out-of-tree clangd config stripping nvcc flags clangd rejects and pointing it at
 * the discovered CUDA SDK, leaving the user's repository untouched.
 */
export const ensureManagedClangdConfigDir = Effect.fn("LspRegistry.ensureManagedClangdConfigDir")(
  function* (input: {
    readonly lspRoot: string;
    readonly cwd: string;
    readonly cudaPath: string | null;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const digest = yield* Digest.Digest;

    // Respect the repository's own .clangd if the author configured one.
    const repoConfig = path.join(input.cwd, ".clangd");
    if (yield* fs.exists(repoConfig).pipe(Effect.orElseSucceed(() => false))) {
      return null;
    }

    const cwdHash = Hex.encode(
      yield* digest.digest(Digest.sha256, encoder.encode(input.cwd)),
    ).slice(0, 16);
    const xdgConfigHome = path.join(input.lspRoot, "clangd-configs", cwdHash);
    const clangdDir = path.join(xdgConfigHome, "clangd");
    yield* fs.makeDirectory(clangdDir, { recursive: true }).pipe(Effect.ignore);

    const addFlags = input.cudaPath
      ? [`"--cuda-path=${input.cudaPath}"`, `"-I${input.cudaPath}/include"`]
      : [];
    const removeFlags = [
      '"-forward-unknown-to-host-compiler"',
      '"--generate-code*"',
      '"-gencode*"',
      '"--options-file*"',
      '"-Xcompiler*"',
      '"--expt-relaxed-constexpr"',
      '"--expt-extended-lambda"',
      '"--extended-lambda"',
      '"-ccbin*"',
      '"--diag_suppress*"',
      '"-rdc=*"',
      '"--relocatable-device-code=*"',
    ];

    const yamlLines = [
      "CompileFlags:",
      ...(addFlags.length > 0 ? ["  Add:", ...addFlags.map((flag) => `    - ${flag}`)] : []),
      "  Remove:",
      ...removeFlags.map((flag) => `    - ${flag}`),
      ...(input.cudaPath
        ? [
            "---",
            "If:",
            '  PathMatch: ".*\\.cuh?$"',
            "CompileFlags:",
            "  Add:",
            '    - "-xcuda"',
            '    - "--cuda-gpu-arch=sm_80"',
          ]
        : []),
      "",
    ];
    yield* fs
      .writeFileString(path.join(clangdDir, "config.yaml"), yamlLines.join("\n"))
      .pipe(Effect.ignore);
    return xdgConfigHome;
  },
);

export function buildClangdLaunchSpec(input: {
  readonly binaryPath: string;
  readonly compileCommandsDir: string | null;
  readonly xdgConfigHome: string | null;
  readonly env: NodeJS.ProcessEnv;
}): {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
} {
  const workers = Math.min(4, Math.max(1, Math.floor(NodeOS.cpus().length / 2)));
  const args = [
    "--background-index",
    "--pch-storage=memory",
    "--header-insertion=never",
    "--completion-style=detailed",
    `--query-driver=/usr/bin/g++,/usr/bin/clang++,**/nvcc`,
    `-j=${workers}`,
    ...(input.compileCommandsDir ? [`--compile-commands-dir=${input.compileCommandsDir}`] : []),
  ];
  return {
    command: input.binaryPath,
    args,
    env: {
      ...input.env,
      ...(input.xdgConfigHome ? { XDG_CONFIG_HOME: input.xdgConfigHome } : {}),
    },
  };
}

export function buildBasedpyrightLaunchSpec(input: {
  readonly binaryPath: string;
  readonly env: NodeJS.ProcessEnv;
}): {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: NodeJS.ProcessEnv;
} {
  if (/\.(?:c|m)?js$/iu.test(input.binaryPath)) {
    return {
      command: process.execPath,
      args: NodeSea.isSea()
        ? ["__exec-js", input.binaryPath, "--stdio"]
        : [input.binaryPath, "--stdio"],
      env: { ...input.env },
    };
  }
  return {
    command: input.binaryPath,
    args: ["--stdio"],
    env: { ...input.env },
  };
}

export function buildBasedpyrightWorkspaceSettings(detected: LspDetectedEnvironment) {
  return {
    python: {
      ...(detected.pythonInterpreter ? { pythonPath: detected.pythonInterpreter } : {}),
      analysis: {
        autoSearchPaths: true,
        useLibraryCodeForTypes: true,
        diagnosticMode: "openFilesOnly",
      },
    },
  };
}
