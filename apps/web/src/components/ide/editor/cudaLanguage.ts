import { cpp } from "@codemirror/lang-cpp";
import { syntaxTree } from "@codemirror/language";
import { Prec, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

const CUDA_QUALIFIERS = [
  "__global__",
  "__device__",
  "__host__",
  "__shared__",
  "__constant__",
  "__managed__",
  "__grid_constant__",
  "__launch_bounds__",
  "__restrict__",
  "__forceinline__",
  "__noinline__",
];

const CUDA_BUILTINS = [
  "threadIdx",
  "blockIdx",
  "blockDim",
  "gridDim",
  "warpSize",
  "dim3",
  "cudaError_t",
  "cudaStream_t",
  "cudaEvent_t",
  "half",
  "half2",
  "__half",
  "__half2",
  "__nv_bfloat16",
  "__nv_bfloat162",
  "__syncthreads",
  "__syncwarp",
  "__threadfence",
  "__shfl_sync",
  "__shfl_up_sync",
  "__shfl_down_sync",
  "__shfl_xor_sync",
  "__ballot_sync",
  "__any_sync",
  "__all_sync",
  "__ldg",
  "atomicAdd",
  "atomicSub",
  "atomicMax",
  "atomicMin",
  "atomicExch",
  "atomicCAS",
  "atomicAnd",
  "atomicOr",
  "atomicXor",
];

const VECTOR_TYPES = String.raw`(?:u?char|u?short|u?int|u?long|u?longlong|float|double)[1-4]`;

const CUDA_TOKEN = new RegExp(
  String.raw`\b(${CUDA_QUALIFIERS.join("|")})\b|\b(${CUDA_BUILTINS.join("|")}|${VECTOR_TYPES})\b|(<<<|>>>)`,
  "g",
);

const qualifierMark = Decoration.mark({ class: "cm-cuda-qualifier" });
const builtinMark = Decoration.mark({ class: "cm-cuda-builtin" });
const launchMark = Decoration.mark({ class: "cm-cuda-launch" });

const cudaTokens = new MatchDecorator({
  regexp: CUDA_TOKEN,
  decorate: (add, from, to, match, view) => {
    // Comments and strings stay as written; `<<<` there is prose, not a launch.
    const node = syntaxTree(view.state).resolveInner(from, 1);
    if (/Comment|String|Char/.test(node.name)) return;
    add(from, to, match[1] ? qualifierMark : match[2] ? builtinMark : launchMark);
  },
});

const cudaHighlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = cudaTokens.createDeco(view);
    }
    update(update: ViewUpdate) {
      this.decorations = cudaTokens.updateDeco(update, this.decorations);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const cudaTheme = EditorView.baseTheme({
  "&light .cm-cuda-qualifier": { color: "#a626a4", fontWeight: "600" },
  "&dark .cm-cuda-qualifier": { color: "#e394dc", fontWeight: "600" },
  "&light .cm-cuda-builtin": { color: "#0e7490" },
  "&dark .cm-cuda-builtin": { color: "#67e8f9" },
  "&light .cm-cuda-launch": { color: "#c2410c", fontWeight: "700" },
  "&dark .cm-cuda-launch": { color: "#fdba74", fontWeight: "700" },
});

/** C++ plus CUDA execution-space qualifiers, built-ins and `<<<…>>>` kernel launches. */
export function cuda(): Extension {
  // Higher precedence draws the CUDA marks inside the syntax highlighting, so their color wins.
  return [cpp(), Prec.high(cudaHighlighter), cudaTheme];
}
