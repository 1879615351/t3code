import { T, useGT } from "gt-react";
import { CopyIcon, PlusIcon, TerminalSquareIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { toastManager } from "~/components/ui/toast";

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

export function IdeSnippetsPopover() {
  const gt = useGT();
  const [snippets, setSnippets] = useState<readonly CommandSnippet[]>(() =>
    loadSnippets([
      {
        id: "cmake-cc",
        label: gt`CMake compile_commands.json`,
        command: "cmake -S . -B build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON",
      },
      {
        id: "gpu-watch",
        label: gt`Watch GPU`,
        command: "watch -n 1 nvidia-smi",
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

  const handleCopy = (snippet: CommandSnippet) => {
    void navigator.clipboard?.writeText(snippet.command);
    toastManager.add({
      type: "success",
      title: gt`Copied command`,
      description: snippet.label,
    });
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
      <PopoverPopup align="end" side="top" className="w-96">
        <div className="space-y-2.5 text-xs">
          <div className="font-medium text-foreground">
            <T>SSH Command Snippets</T>
          </div>
          <ul className="max-h-56 space-y-1 overflow-y-auto">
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
