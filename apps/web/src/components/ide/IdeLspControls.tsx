import type {
  LspLanguageId,
  LspListEnvironmentsResult,
  LspLocation,
  LspServerKey,
  LspServerStatus,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  DownloadIcon,
  LockIcon,
  RefreshCwIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

import { pathBaseName } from "./idePaths";
import { lspServerDisplayName, lspServerKeyForLanguage } from "./useIdeLsp";

export function IdeLspInstallBanner(props: {
  readonly languageId: LspLanguageId;
  readonly status: LspServerStatus;
  readonly onInstall: (serverKey: LspServerKey) => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const { status } = props;
  const serverName = lspServerDisplayName(status.serverKey);
  const langLabel = status.serverKey === "clangd" ? "C++ / CUDA" : "Python";

  if (status.phase === "installing") {
    return (
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border/60 bg-muted/40 px-3 text-xs text-muted-foreground">
        <Spinner className="size-3.5" />
        <span className="min-w-0 truncate">
          {status.installProgress?.message ?? gt`Installing ${serverName}…`}
        </span>
      </div>
    );
  }

  if (status.phase !== "needs_install") return null;

  return (
    <div className="flex min-h-8 shrink-0 items-center gap-2 border-b border-border/60 bg-warning-surface px-3 py-1 text-xs">
      <DownloadIcon className="size-3.5 shrink-0 text-warning" />
      <span className="min-w-0 flex-1 truncate text-foreground">
        <T>
          Language intelligence for <Var>{langLabel}</Var> requires{" "}
          <span className="font-mono font-medium">
            <Var>{serverName}</Var>
          </span>
          .
        </T>
      </span>
      <Button
        size="micro"
        variant="default"
        className="shrink-0"
        onClick={() => props.onInstall(status.serverKey)}
      >
        <DownloadIcon className="size-3" />
        <T>
          Install <Var>{serverName}</Var>
        </T>
      </Button>
      <Button size="icon-micro" variant="ghost" aria-label={gt`Dismiss`} onClick={props.onDismiss}>
        <XIcon className="size-3" />
      </Button>
    </div>
  );
}

export function IdeLspStatusControl(props: {
  readonly activeLanguageId: LspLanguageId | null;
  readonly statusesByServer: Readonly<Partial<Record<LspServerKey, LspServerStatus>>>;
  readonly environments: LspListEnvironmentsResult | null;
  readonly onInstall: (serverKey: LspServerKey) => void;
  readonly onRestart: (
    serverKey: LspServerKey,
    overrides?: {
      readonly pythonInterpreter?: string | undefined;
      readonly compileCommandsDir?: string | undefined;
    },
  ) => void;
  readonly onGenerateCompileCommands?: () => Promise<void>;
}) {
  const gt = useGT();
  const [generatingDb, setGeneratingDb] = useState(false);
  const activeKey: LspServerKey | null = props.activeLanguageId
    ? lspServerKeyForLanguage(props.activeLanguageId)
    : null;
  if (!activeKey) return null;

  const status = props.statusesByServer[activeKey];
  const serverName = lspServerDisplayName(activeKey);
  const phase = status?.phase ?? "stopped";

  if (phase === "needs_install") {
    return (
      <button
        type="button"
        className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-warning hover:bg-accent"
        aria-label={status?.installHint ?? gt`Click to install ${serverName}`}
        onClick={() => props.onInstall(activeKey)}
      >
        <DownloadIcon className="size-3" />
        <span>{gt`Install ${serverName}`}</span>
      </button>
    );
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={cn(
              "flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent",
              phase === "ready" && "text-foreground",
              phase === "failed" && "text-destructive-foreground",
            )}
          />
        }
      >
        {phase === "installing" || phase === "starting" || phase === "probing" ? (
          <Spinner className="size-2.5" />
        ) : phase === "ready" ? (
          <CheckCircle2Icon className="size-3 text-success" />
        ) : phase === "failed" ? (
          <AlertCircleIcon className="size-3 text-destructive-foreground" />
        ) : null}
        <span className="font-mono">
          {phase === "installing"
            ? (status?.installProgress?.message ?? `${serverName}…`)
            : serverName}
        </span>
      </PopoverTrigger>
      <PopoverPopup side="top" align="end" className="w-72">
        <div className="space-y-2.5 p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-mono font-medium text-foreground">
                {serverName}
                {status?.version ? ` v${status.version}` : ""}
              </div>
              <div className="text-3xs text-muted-foreground capitalize">{phase}</div>
            </div>
            <Button size="micro" variant="outline" onClick={() => props.onRestart(activeKey)}>
              <RefreshCwIcon className="size-3" />
              <T>Restart</T>
            </Button>
          </div>

          {status?.errorMessage ? (
            <div className="rounded border border-destructive/40 bg-destructive/10 p-1.5 text-3xs text-destructive-foreground">
              {status.errorMessage}
            </div>
          ) : null}

          {activeKey === "basedpyright" && props.environments ? (
            <div className="space-y-1">
              <div className="text-3xs font-medium text-muted-foreground">
                <T>Python interpreter</T>
              </div>
              {props.environments.pythonInterpreters.length === 0 ? (
                <div className="text-3xs text-muted-foreground">
                  <T>No Python interpreters discovered.</T>
                </div>
              ) : (
                <div className="max-h-36 space-y-0.5 overflow-y-auto">
                  {props.environments.pythonInterpreters.map((candidate) => {
                    const selected =
                      status?.detectedEnvironment?.pythonInterpreter === candidate.path;
                    return (
                      <button
                        key={candidate.path}
                        type="button"
                        className={cn(
                          "flex w-full cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-3xs hover:bg-accent",
                          selected && "bg-accent font-medium text-foreground",
                        )}
                        aria-label={candidate.path}
                        onClick={() =>
                          props.onRestart("basedpyright", {
                            pythonInterpreter: candidate.path,
                          })
                        }
                      >
                        <span className="truncate font-mono">{candidate.label}</span>
                        {selected ? (
                          <CheckCircle2Icon className="size-3 shrink-0 text-success" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}

          {activeKey === "clangd" && props.environments ? (
            <div className="space-y-2">
              <div className="space-y-1">
                <div className="text-3xs font-medium text-muted-foreground">
                  <T>Compilation database (compile_commands.json)</T>
                </div>
                {props.environments.compileCommandsDirs.length === 0 ? (
                  <div className="space-y-1.5">
                    <div className="text-3xs text-muted-foreground">
                      <T>None found. Using auto-discovered include paths.</T>
                    </div>
                    {props.onGenerateCompileCommands ? (
                      <Button
                        size="micro"
                        variant="outline"
                        disabled={generatingDb}
                        onClick={() => {
                          setGeneratingDb(true);
                          void props
                            .onGenerateCompileCommands?.()
                            .finally(() => setGeneratingDb(false));
                        }}
                      >
                        <WrenchIcon className="size-3" />
                        {generatingDb ? <T>Generating…</T> : <T>Generate compile_commands.json</T>}
                      </Button>
                    ) : null}
                  </div>
                ) : (
                  <div className="max-h-28 space-y-0.5 overflow-y-auto">
                    {props.environments.compileCommandsDirs.map((dir) => {
                      const selected = status?.detectedEnvironment?.compileCommandsDir === dir;
                      return (
                        <button
                          key={dir}
                          type="button"
                          className={cn(
                            "flex w-full cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-3xs hover:bg-accent",
                            selected && "bg-accent font-medium text-foreground",
                          )}
                          aria-label={dir}
                          onClick={() => props.onRestart("clangd", { compileCommandsDir: dir })}
                        >
                          <span className="truncate font-mono">{dir}</span>
                          {selected ? (
                            <CheckCircle2Icon className="size-3 shrink-0 text-success" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              {props.environments.cudaPath ? (
                <div className="text-3xs text-muted-foreground">
                  <T>
                    CUDA SDK:{" "}
                    <span className="font-mono text-foreground">
                      <Var>{props.environments.cudaPath}</Var>
                    </span>
                  </T>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function IdeReferencesDrawer(props: {
  readonly title: string;
  readonly locations: ReadonlyArray<LspLocation>;
  readonly onSelect: (location: LspLocation) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex max-h-48 shrink-0 flex-col border-t border-border/60 bg-background">
      <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/60 px-2.5 text-3xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {props.title} ({props.locations.length})
        </span>
        <Button size="icon-micro" variant="ghost" aria-label={gt`Close`} onClick={props.onClose}>
          <XIcon className="size-3" />
        </Button>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto p-1">
        {props.locations.map((loc) => (
          <li
            key={`${loc.path}:${loc.range.start.line}:${loc.range.start.character}:${loc.range.end.line}:${loc.range.end.character}`}
          >
            <button
              type="button"
              className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-xs hover:bg-accent"
              onClick={() => props.onSelect(loc)}
            >
              {loc.external ? <LockIcon className="size-3 shrink-0 text-muted-foreground" /> : null}
              <span className="shrink-0 font-medium text-foreground">{pathBaseName(loc.path)}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-3xs text-muted-foreground">
                {loc.path}
              </span>
              <span className="shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                :{loc.range.start.line + 1}:{loc.range.start.character + 1}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
