import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { CornerDownLeftIcon, FileCode2Icon, HashIcon, SearchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Dialog, DialogPopup } from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import type { IdeTabSpec } from "~/ideWorkspaceStore";
import { cn } from "~/lib/utils";
import { useProjectPathSearch } from "~/state/queries";

import { pathBaseName } from "./idePaths";

export interface IdeQuickOpenDialogProps {
  readonly open: boolean;
  readonly initialQuery?: string;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly activeFilePath: string | null;
  readonly openTabs: ReadonlyArray<IdeTabSpec>;
  readonly onOpenChange: (open: boolean) => void;
  readonly onOpenFile: (relativePath: string, line?: number) => void;
  readonly onGoToLine: (line: number) => void;
}

interface ParsedQuickOpenQuery {
  readonly mode: "line" | "file";
  readonly fileQuery: string;
  readonly line: number | undefined;
}

function parentDirOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash <= 0 ? "" : path.slice(0, slash);
}

function parseQuickOpenQuery(raw: string): ParsedQuickOpenQuery {
  const trimmed = raw.trim();
  if (trimmed.startsWith(":")) {
    const num = Number.parseInt(trimmed.slice(1).trim(), 10);
    return {
      mode: "line",
      fileQuery: "",
      line: Number.isFinite(num) && num > 0 ? num : undefined,
    };
  }
  const match = /^(.*?):(\d+)$/u.exec(trimmed);
  if (match) {
    const num = Number.parseInt(match[2] ?? "", 10);
    return {
      mode: "file",
      fileQuery: (match[1] ?? "").trim(),
      line: Number.isFinite(num) && num > 0 ? num : undefined,
    };
  }
  return { mode: "file", fileQuery: trimmed, line: undefined };
}

function IdeQuickOpenBody(props: Omit<IdeQuickOpenDialogProps, "open">) {
  const gt = useGT();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState(props.initialQuery ?? "");
  const [selectedIndex, setSelectedIndex] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the search input DOM element on mount
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const parsed = parseQuickOpenQuery(query);
  const search = useProjectPathSearch(
    {
      environmentId: parsed.mode === "file" ? props.environmentId : null,
      cwd: parsed.mode === "file" ? props.cwd : null,
      query: parsed.mode === "file" ? parsed.fileQuery : null,
      kind: "file",
    },
    50,
    { allowEmptyQuery: true },
  );

  const openFilePaths = props.openTabs
    .filter((tab): tab is Extract<IdeTabSpec, { kind: "file" }> => tab.kind === "file")
    .map((tab) => tab.relativePath);

  const items: ReadonlyArray<{ readonly path: string; readonly isOpen: boolean }> = (() => {
    if (parsed.mode !== "file") return [];
    const seen = new Set<string>();
    const result: Array<{ readonly path: string; readonly isOpen: boolean }> = [];
    if (parsed.fileQuery.length === 0) {
      for (const path of openFilePaths) {
        if (!seen.has(path)) {
          seen.add(path);
          result.push({ path, isOpen: true });
        }
      }
    }
    const openSet = new Set(openFilePaths);
    for (const entry of search.entries) {
      if (entry.kind !== "file" || seen.has(entry.path)) continue;
      seen.add(entry.path);
      result.push({ path: entry.path, isOpen: openSet.has(entry.path) });
    }
    return result;
  })();

  const clampedIndex = items.length === 0 ? 0 : Math.min(selectedIndex, items.length - 1);

  const submit = (index = clampedIndex) => {
    if (parsed.mode === "line") {
      if (parsed.line !== undefined && props.activeFilePath !== null) {
        props.onGoToLine(parsed.line);
        props.onOpenChange(false);
      }
      return;
    }
    const chosen = items[index];
    if (!chosen) return;
    props.onOpenFile(chosen.path, parsed.line);
    props.onOpenChange(false);
  };

  return (
    <div className="flex flex-col overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
        {parsed.mode === "line" ? (
          <HashIcon className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        )}
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelectedIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setSelectedIndex((current) =>
                items.length === 0 ? 0 : (current + 1) % items.length,
              );
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setSelectedIndex((current) =>
                items.length === 0 ? 0 : (current - 1 + items.length) % items.length,
              );
            } else if (event.key === "Enter") {
              event.preventDefault();
              submit();
            } else if (event.key === "Escape") {
              event.preventDefault();
              props.onOpenChange(false);
            }
          }}
          placeholder={gt`Search files by name, or type :line to jump…`}
          className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        />
        {search.isPending && parsed.mode === "file" ? <Spinner className="size-3.5" /> : null}
      </div>
      <div className="max-h-80 overflow-y-auto p-1.5">
        {parsed.mode === "line" ? (
          <div className="flex items-center justify-between gap-2 rounded-md bg-accent/60 px-3 py-2 text-xs">
            <span className="text-foreground">
              {props.activeFilePath === null ? (
                <T>Open a file first to jump to a line.</T>
              ) : parsed.line !== undefined ? (
                <T>
                  Go to line <Var>{parsed.line}</Var> in{" "}
                  <span className="font-mono">
                    <Var>{pathBaseName(props.activeFilePath)}</Var>
                  </span>
                </T>
              ) : (
                <T>
                  Type a line number in{" "}
                  <span className="font-mono">
                    <Var>{pathBaseName(props.activeFilePath)}</Var>
                  </span>
                </T>
              )}
            </span>
            {parsed.line !== undefined && props.activeFilePath !== null ? (
              <CornerDownLeftIcon className="size-3.5 shrink-0 text-muted-foreground" />
            ) : null}
          </div>
        ) : items.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            {search.isPending ? <T>Searching files…</T> : <T>No matching files.</T>}
          </div>
        ) : (
          <ul className="space-y-0.5">
            {items.map((item, idx) => {
              const dir = parentDirOf(item.path);
              const selected = idx === clampedIndex;
              return (
                <li key={item.path}>
                  <button
                    type="button"
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-left text-xs",
                      selected
                        ? "bg-accent text-foreground"
                        : "text-foreground/90 hover:bg-accent/60",
                    )}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => submit(idx)}
                  >
                    <FileCode2Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="shrink-0 font-medium">{pathBaseName(item.path)}</span>
                    {dir ? (
                      <span className="min-w-0 flex-1 truncate font-mono text-3xs text-muted-foreground">
                        {dir}
                      </span>
                    ) : (
                      <span className="flex-1" />
                    )}
                    {item.isOpen ? (
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-4xs text-muted-foreground">
                        <T>Open</T>
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export function IdeQuickOpenDialog(props: IdeQuickOpenDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-xl overflow-hidden" showCloseButton={false}>
        {props.open ? (
          <IdeQuickOpenBody
            environmentId={props.environmentId}
            cwd={props.cwd}
            activeFilePath={props.activeFilePath}
            openTabs={props.openTabs}
            onOpenChange={props.onOpenChange}
            onOpenFile={props.onOpenFile}
            onGoToLine={props.onGoToLine}
            {...(props.initialQuery === undefined ? {} : { initialQuery: props.initialQuery })}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
