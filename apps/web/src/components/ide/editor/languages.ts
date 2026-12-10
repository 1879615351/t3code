import { StreamLanguage, type StreamParser } from "@codemirror/language";
import type { Extension } from "@codemirror/state";

export type IdeLanguageId =
  | "cpp"
  | "cuda"
  | "python"
  | "javascript"
  | "jsx"
  | "typescript"
  | "tsx"
  | "json"
  | "markdown"
  | "yaml"
  | "shell"
  | "cmake"
  | "dockerfile"
  | "toml"
  | "rust"
  | "go"
  | "diff"
  | "protobuf"
  | "sql"
  | "xml"
  | "html"
  | "css"
  | "plaintext";

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, IdeLanguageId>> = {
  c: "cpp",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  "c++": "cpp",
  h: "cpp",
  hh: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  "h++": "cpp",
  inl: "cpp",
  ipp: "cpp",
  tpp: "cpp",
  cu: "cuda",
  cuh: "cuda",
  py: "python",
  pyi: "python",
  pyw: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  json: "json",
  jsonc: "json",
  json5: "json",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  yaml: "yaml",
  yml: "yaml",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  cmake: "cmake",
  toml: "toml",
  rs: "rust",
  go: "go",
  diff: "diff",
  patch: "diff",
  proto: "protobuf",
  sql: "sql",
  xml: "xml",
  html: "html",
  htm: "html",
  svg: "xml",
  css: "css",
  scss: "css",
};

const LANGUAGE_BY_FILE_NAME: Readonly<Record<string, IdeLanguageId>> = {
  "cmakelists.txt": "cmake",
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  ".bashrc": "shell",
  ".zshrc": "shell",
  ".profile": "shell",
};

export function ideLanguageForPath(path: string): IdeLanguageId {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const byName = LANGUAGE_BY_FILE_NAME[name];
  if (byName !== undefined) return byName;
  if (name.startsWith("dockerfile.")) return "dockerfile";
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? LANGUAGE_BY_EXTENSION[name.slice(dot + 1)] : undefined) ?? "plaintext";
}

const legacy = (parser: StreamParser<unknown>): Extension => StreamLanguage.define(parser);

/** Each language loads on first use, so a file type nobody opens costs nothing. */
export async function loadIdeLanguage(language: IdeLanguageId): Promise<Extension> {
  switch (language) {
    case "cpp":
      return (await import("@codemirror/lang-cpp")).cpp();
    case "cuda":
      return (await import("./cudaLanguage")).cuda();
    case "python":
      return (await import("@codemirror/lang-python")).python();
    case "javascript":
    case "jsx":
    case "typescript":
    case "tsx": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return javascript({
        typescript: language === "typescript" || language === "tsx",
        jsx: language === "jsx" || language === "tsx",
      });
    }
    case "json":
      return (await import("@codemirror/lang-json")).json();
    case "markdown":
      return (await import("@codemirror/lang-markdown")).markdown();
    case "yaml":
      return (await import("@codemirror/lang-yaml")).yaml();
    case "shell":
      return legacy((await import("@codemirror/legacy-modes/mode/shell")).shell);
    case "cmake":
      return legacy((await import("@codemirror/legacy-modes/mode/cmake")).cmake);
    case "dockerfile":
      return legacy((await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile);
    case "toml":
      return legacy((await import("@codemirror/legacy-modes/mode/toml")).toml);
    case "rust":
      return legacy((await import("@codemirror/legacy-modes/mode/rust")).rust);
    case "go":
      return legacy((await import("@codemirror/legacy-modes/mode/go")).go);
    case "diff":
      return legacy((await import("@codemirror/legacy-modes/mode/diff")).diff);
    case "protobuf":
      return legacy((await import("@codemirror/legacy-modes/mode/protobuf")).protobuf);
    case "sql":
      return legacy((await import("@codemirror/legacy-modes/mode/sql")).standardSQL);
    case "xml":
      return legacy((await import("@codemirror/legacy-modes/mode/xml")).xml);
    case "html":
      return legacy((await import("@codemirror/legacy-modes/mode/xml")).html);
    case "css":
      return legacy((await import("@codemirror/legacy-modes/mode/css")).css);
    case "plaintext":
      return [];
  }
}

/** Status bar names; product names, so they stay untranslated. */
export const IDE_LANGUAGE_LABELS: Readonly<Record<IdeLanguageId, string>> = {
  cpp: "C++",
  cuda: "CUDA",
  python: "Python",
  javascript: "JavaScript",
  jsx: "JavaScript JSX",
  typescript: "TypeScript",
  tsx: "TypeScript JSX",
  json: "JSON",
  markdown: "Markdown",
  yaml: "YAML",
  shell: "Shell",
  cmake: "CMake",
  dockerfile: "Dockerfile",
  toml: "TOML",
  rust: "Rust",
  go: "Go",
  diff: "Diff",
  protobuf: "Protocol Buffers",
  sql: "SQL",
  xml: "XML",
  html: "HTML",
  css: "CSS",
  plaintext: "Plain Text",
};
