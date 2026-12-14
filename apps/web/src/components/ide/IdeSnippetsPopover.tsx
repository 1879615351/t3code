import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CopyIcon, PlayIcon, PlusIcon, TerminalSquareIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { toastManager } from "~/components/ui/toast";

import { runServerSnippet } from "./useIdeLsp";

interface CommandSnippet {
  readonly id: string;
  readonly label: string;
  readonly command: string;
}

const STORAGE_KEY = "t3code:ide-ssh-snippets:v1";

function loadSnippets(defaults: readonly CommandSnippet[]): readonly CommandSnippet[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return defaults;
    return parsed.filter(
      (item): item is CommandSnippet =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as CommandSnippet).id === "string" &&
        typeof (item as CommandSnippet).label === "string" &&
        typeof (item as CommandSnippet).command === "string",
    );
  } catch {
    return defaults;
  }
}

function saveSnippets(items: readonly CommandSnippet[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors.
  }
}

export function IdeSnippetsPopover(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}) {
  const gt = useGT();
  const [snippets, setSnippets] = useState<readonly CommandSnippet[]>(() =>
    loadSnippets([
      {
        id: "cmake-cc",
        label: gt`CMake compile_commands.json`,
        command: "cmake -S . -B build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON",
      },
      {
        id: "gpu-info",
        label: gt`GPU summary`,
        command:
          "nvidia-smi --query-gpu=index,name,memory.used,memory.total,utilization.gpu --format=csv",
      },
      {
        id: "disk-top",
        label: gt`Disk usage top 20`,
        command: "df -h && du -sh * 2>/dev/null | sort -hr | head -n 20",
      },
      {
        id: "cmake-build",
        label: gt`CMake parallel build`,
        command: "cmake --build build -j$(nproc)",
      },
    ]),
  );
  const [label, setLabel] = useState("");
  const [command, setCommand] = useState("");
  const [runningId, setRunningId] = useState<string | null>(null);
  const [lastOutput, setLastOutput] = useState<{
    readonly label: string;
    readonly exitCode: number;
    readonly text: string;
  } | null>(null);

  const handleCopy = (snippet: CommandSnippet) => {
    void navigator.clipboard?.writeText(snippet.command);
    toastManager.add({
      type: "success",
      title: gt`Copied command`,
      description: snippet.label,
    });
  };

  const handleRun = async (snippet: CommandSnippet) => {
    if (runningId !== null) return;
    setRunningId(snippet.id);
    const perform = async () => {
      const res = await runServerSnippet(props.environmentId, props.cwd, snippet.command);
      if (!res) {
        toastManager.add({ type: "error", title: gt`Failed to run snippet` });
        return;
      }
      const combined = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join("\n");
      setLastOutput({
        label: snippet.label,
        exitCode: res.exitCode,
        text: combined || gt`(no output)`,
      });
    };
    await perform().finally(() => setRunningId(null));
  };

  const handleAdd = () => {
    const trimmedLabel = label.trim();
    const trimmedCmd = command.trim();
    if (!trimmedLabel || !trimmedCmd) return;
    const next: CommandSnippet[] = [
      ...snippets,
      { id: `snip-${Date.now()}`, label: trimmedLabel, command: trimmedCmd },
    ];
    setSnippets(next);
    saveSnippets(next);
    setLabel("");
    setCommand("");
  };

  const handleDelete = (id: string) => {
    const next = snippets.filter((item) => item.id !== id);
    setSnippets(next);
    saveSnippets(next);
  };

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          />
        }
      >
        <TerminalSquareIcon className="size-3 shrink-0" />
        <span>
          <T>Snippets</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" side="top" className="w-[26rem]">
        <div className="space-y-2.5 text-xs">
          <div className="font-medium text-foreground">
            <T>SSH Command Snippets</T>
          </div>
          <ul className="max-h-52 space-y-1 overflow-y-auto">
            {snippets.map((snippet) => (
              <li
                key={snippet.id}
                className="flex items-center justify-between gap-2 rounded border border-border/50 bg-muted/20 px-2 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-foreground">{snippet.label}</div>
                  <div className="truncate font-mono text-4xs text-muted-foreground">
                    {snippet.command}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Run snippet`}
                    disabled={runningId !== null}
                    onClick={() => void handleRun(snippet)}
                  >
                    <PlayIcon className="size-3" />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Copy snippet`}
                    onClick={() => handleCopy(snippet)}
                  >
                    <CopyIcon className="size-3" />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Delete snippet`}
                    onClick={() => handleDelete(snippet.id)}
                  >
                    <Trash2Icon className="size-3" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {lastOutput ? (
            <div className="space-y-1 rounded border border-border/60 bg-muted/30 p-2">
              <div className="flex items-center justify-between text-3xs">
                <span className="font-medium text-foreground">{lastOutput.label}</span>
                <span
                  className={
                    lastOutput.exitCode === 0
                      ? "font-mono text-success"
                      : "font-mono text-destructive-foreground"
                  }
                >
                  exit {lastOutput.exitCode}
                </span>
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-4xs text-muted-foreground">
                {lastOutput.text}
              </pre>
            </div>
          ) : null}
          <form
            className="space-y-1.5 border-t border-border/60 pt-2"
            onSubmit={(event) => {
              event.preventDefault();
              handleAdd();
            }}
          >
            <Input
              size="sm"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={gt`Label (e.g. Build CUDA kernel)`}
            />
            <div className="flex items-center gap-1.5">
              <Input
                size="sm"
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                placeholder={gt`Shell command…`}
              />
              <Button type="submit" size="xs" disabled={!label.trim() || !command.trim()}>
                <PlusIcon className="size-3" />
                <T>Add</T>
              </Button>
            </div>
          </form>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
