import type { LspDiagnostic, LspDiagnosticsEntry } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  BotIcon,
  CheckCircle2Icon,
  InfoIcon,
} from "lucide-react";

import { Button } from "~/components/ui/button";
import { pathBaseName } from "./idePaths";

export interface IdeProblemsPanelProps {
  readonly diagnosticsByPath: Readonly<Record<string, LspDiagnosticsEntry>>;
  readonly onOpenLocation: (path: string, external: boolean, line: number) => void;
  readonly onFixWithAgent: (entry: LspDiagnosticsEntry) => void;
}

function SeverityIcon(props: { readonly severity: LspDiagnostic["severity"] }) {
  switch (props.severity) {
    case "error":
      return <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0 text-destructive-foreground" />;
    case "warning":
      return <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />;
    default:
      return <InfoIcon className="mt-0.5 size-3.5 shrink-0 text-info" />;
  }
}

export function IdeProblemsPanel(props: IdeProblemsPanelProps) {
  const gt = useGT();
  const entries = Object.values(props.diagnosticsByPath)
    .filter((entry) => entry.diagnostics.length > 0)
    .toSorted((a, b) => a.path.localeCompare(b.path));

  if (entries.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <CheckCircle2Icon className="size-5 text-success" />
        <p>
          <T>No problems detected in open files.</T>
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      <div className="space-y-3">
        {entries.map((entry) => (
          <div key={entry.path} className="space-y-1">
            <div className="flex items-center justify-between gap-1 px-1">
              <button
                type="button"
                className="min-w-0 truncate text-left text-xs font-medium text-foreground hover:underline"
                aria-label={entry.path}
                onClick={() => props.onOpenLocation(entry.path, entry.external, 1)}
              >
                {pathBaseName(entry.path)}
              </button>
              <div className="flex shrink-0 items-center gap-1">
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground tabular-nums">
                  {entry.diagnostics.length}
                </span>
                {!entry.external ? (
                  <Button
                    size="micro"
                    variant="ghost"
                    aria-label={gt`Ask the agent to fix these diagnostics`}
                    onClick={() => props.onFixWithAgent(entry)}
                  >
                    <BotIcon className="size-3" />
                    <T>Fix</T>
                  </Button>
                ) : null}
              </div>
            </div>
            <ul className="space-y-0.5">
              {entry.diagnostics.map((diag) => (
                <li
                  key={`${diag.range.start.line}:${diag.range.start.character}:${diag.range.end.line}:${diag.range.end.character}:${diag.severity}:${diag.message}`}
                >
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-start gap-1.5 rounded-sm px-1.5 py-1 text-left text-xs hover:bg-accent"
                    onClick={() =>
                      props.onOpenLocation(entry.path, entry.external, diag.range.start.line + 1)
                    }
                  >
                    <SeverityIcon severity={diag.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-foreground">{diag.message}</span>
                      <span className="block font-mono text-3xs text-muted-foreground">
                        <T>
                          Ln <Var>{diag.range.start.line + 1}</Var>, Col{" "}
                          <Var>{diag.range.start.character + 1}</Var>
                        </T>
                        {diag.source ? ` · ${diag.source}` : ""}
                        {diag.code ? ` (${diag.code})` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
