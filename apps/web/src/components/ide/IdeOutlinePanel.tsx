import type { EnvironmentId, LspDocumentSymbol, LspSymbolKind } from "@t3tools/contracts";
import { selectEnvironmentQueryData } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import {
  BoxIcon,
  BracesIcon,
  CodeIcon,
  FunctionSquareIcon,
  HashIcon,
  ListTreeIcon,
  PackageIcon,
  VariableIcon,
} from "lucide-react";
import { useState } from "react";

import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { lspEnvironment } from "~/state/lsp";

import { lspLanguageForPath } from "./useIdeLsp";

export interface IdeOutlinePanelProps {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly activeFilePath: string | null;
  readonly onRevealLine: (line: number) => void;
}

function SymbolKindIcon(props: { readonly kind: LspSymbolKind }) {
  switch (props.kind) {
    case "class":
    case "struct":
    case "interface":
      return <BoxIcon className="size-3.5 shrink-0 text-warning" />;
    case "function":
    case "method":
    case "constructor":
      return <FunctionSquareIcon className="size-3.5 shrink-0 text-info" />;
    case "namespace":
    case "module":
      return <PackageIcon className="size-3.5 shrink-0 text-primary" />;
    case "enum":
      return <BracesIcon className="size-3.5 shrink-0 text-success" />;
    case "constant":
      return <HashIcon className="size-3.5 shrink-0 text-warning" />;
    case "variable":
    case "field":
    case "property":
      return <VariableIcon className="size-3.5 shrink-0 text-info" />;
    default:
      return <CodeIcon className="size-3.5 shrink-0 text-muted-foreground" />;
  }
}

function IdeOutlineSymbolsList(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly path: string;
  readonly languageId: "cpp" | "cuda" | "python";
  readonly onRevealLine: (line: number) => void;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState("");
  const result = useAtomValue(
    lspEnvironment.documentSymbols({
      environmentId: props.environmentId,
      input: { cwd: props.cwd, path: props.path, languageId: props.languageId },
    }),
  );
  const data = selectEnvironmentQueryData(result);
  const isPending = result._tag === "Initial" || (result.waiting && data === null);
  const symbols: ReadonlyArray<LspDocumentSymbol> = data?.symbols ?? [];
  const normalizedFilter = filter.trim().toLowerCase();
  const filtered = normalizedFilter
    ? symbols.filter(
        (sym) =>
          sym.name.toLowerCase().includes(normalizedFilter) ||
          (sym.detail?.toLowerCase().includes(normalizedFilter) ?? false),
      )
    : symbols;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-border/60 p-2">
        <Input
          size="sm"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={gt`Filter symbols…`}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {isPending ? (
          <div className="flex h-24 items-center justify-center">
            <Spinner />
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            {symbols.length === 0 ? (
              <T>No symbols reported yet. Make sure the language server is running.</T>
            ) : (
              <T>No matching symbols.</T>
            )}
          </div>
        ) : (
          <ul className="space-y-0.5">
            {filtered.map((sym) => (
              <li
                key={`${sym.kind}:${sym.name}:${sym.range.start.line}:${sym.range.start.character}:${sym.range.end.line}:${sym.depth}`}
              >
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1 text-left text-xs hover:bg-accent"
                  style={{ paddingLeft: `${8 + Math.min(sym.depth, 6) * 12}px` }}
                  onClick={() => props.onRevealLine(sym.selectionRange.start.line + 1)}
                >
                  <SymbolKindIcon kind={sym.kind} />
                  <span className="min-w-0 flex-1 truncate text-foreground">{sym.name}</span>
                  <span className="shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                    :{sym.selectionRange.start.line + 1}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function IdeOutlinePanel(props: IdeOutlinePanelProps) {
  const languageId = props.activeFilePath ? lspLanguageForPath(props.activeFilePath) : null;
  if (!props.activeFilePath || !languageId) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <ListTreeIcon className="size-5 opacity-50" />
        <p>
          <T>Open a C++, CUDA, or Python file to browse its symbol outline.</T>
        </p>
      </div>
    );
  }
  return (
    <IdeOutlineSymbolsList
      environmentId={props.environmentId}
      cwd={props.cwd}
      path={props.activeFilePath}
      languageId={languageId}
      onRevealLine={props.onRevealLine}
    />
  );
}
