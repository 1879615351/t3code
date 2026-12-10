import type { EnvironmentId, HostProcessEntry } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ListIcon, RefreshCwIcon, SkullIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { toastManager } from "~/components/ui/toast";
import { cn } from "~/lib/utils";

import { runServerKillProcess, runServerListProcesses } from "./useIdeLsp";

export function IdeProcessManagerPopover(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [processes, setProcesses] = useState<readonly HostProcessEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [gpuOnly, setGpuOnly] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      const res = await runServerListProcesses(props.environmentId);
      if (res) setProcesses(res.processes);
    } finally {
      setLoading(false);
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads host process list while popover is open and refreshes every 4 seconds
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const poll = () => {
      void runServerListProcesses(props.environmentId).then((res) => {
        if (!cancelled && res) setProcesses(res.processes);
      });
    };
    poll();
    const timer = window.setInterval(poll, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [props.environmentId, open]);

  const trimmedFilter = filter.trim().toLowerCase();
  const visible = processes.filter((proc) => {
    if (gpuOnly && proc.gpuMemoryMiB === undefined) return false;
    if (!trimmedFilter) return true;
    return (
      proc.command.toLowerCase().includes(trimmedFilter) ||
      proc.user.toLowerCase().includes(trimmedFilter) ||
      String(proc.pid).includes(trimmedFilter)
    );
  });

  const handleKill = async (pid: number, signal: "SIGTERM" | "SIGKILL") => {
    const res = await runServerKillProcess(props.environmentId, pid, signal);
    if (res?.ok) {
      toastManager.add({
        type: "success",
        title: gt`Sent ${{ signal }} to PID ${{ pid }}`,
      });
      await refresh();
    } else {
      toastManager.add({
        type: "error",
        title: gt`Failed to signal PID ${{ pid }}`,
        description: res?.error ?? gt`Operation failed.`,
      });
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          />
        }
      >
        <ListIcon className="size-3 shrink-0" />
        <span>
          <T>Procs</T>
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" side="top" className="w-[30rem]">
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              <T>Remote / Host Processes</T>
            </span>
            <div className="flex items-center gap-1">
              <Button
                size="micro"
                variant={gpuOnly ? "secondary" : "ghost"}
                onClick={() => setGpuOnly((cur) => !cur)}
              >
                <T>GPU only</T>
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Refresh process list`}
                disabled={loading}
                onClick={() => void refresh()}
              >
                <RefreshCwIcon className={cn("size-3", loading && "motion-safe:animate-spin")} />
              </Button>
            </div>
          </div>

          <Input
            size="sm"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={gt`Filter by PID, user, or command…`}
          />

          <div className="max-h-72 overflow-y-auto">
            {visible.length === 0 ? (
              <p className="py-4 text-center text-3xs text-muted-foreground">
                <T>No matching processes.</T>
              </p>
            ) : (
              <ul className="space-y-1">
                {visible.map((proc) => (
                  <li
                    key={proc.pid}
                    className="flex items-center gap-2 rounded border border-border/50 bg-muted/20 px-2 py-1"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 font-mono text-3xs">
                        <span className="font-medium text-foreground">{proc.pid}</span>
                        <span className="text-muted-foreground">{proc.user}</span>
                        <span className="text-muted-foreground">
                          CPU {proc.cpuPercent.toFixed(1)}%
                        </span>
                        <span className="text-muted-foreground">{proc.rssMiB}M</span>
                        {proc.gpuMemoryMiB !== undefined ? (
                          <span className="rounded bg-primary/15 px-1 text-4xs text-primary">
                            VRAM {Math.round(proc.gpuMemoryMiB)}M
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate font-mono text-4xs text-muted-foreground">
                        {proc.command}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt`Terminate PID ${{ pid: proc.pid }}`}
                        onClick={() => void handleKill(proc.pid, "SIGTERM")}
                      >
                        <XIcon className="size-3" />
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt`Force kill PID ${{ pid: proc.pid }}`}
                        onClick={() => void handleKill(proc.pid, "SIGKILL")}
                      >
                        <SkullIcon className="size-3 text-destructive-foreground" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
