import type { EnvironmentId, GpuStatsResult } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CpuIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { cn } from "~/lib/utils";

import { runServerGetGpuStats } from "./useIdeLsp";

function formatGiB(mib: number): string {
  return `${(mib / 1024).toFixed(1)}G`;
}

export function IdeGpuMonitorPopover(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<GpuStatsResult | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes remote/local nvidia-smi once on environment mount and polls while popover is open
  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      void runServerGetGpuStats(props.environmentId).then((res) => {
        if (!cancelled && res) setStats(res);
      });
    };
    poll();
    if (!open) {
      return () => {
        cancelled = true;
      };
    }
    const timer = window.setInterval(poll, 3_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [props.environmentId, open]);

  if (!stats?.available || stats.gpus.length === 0) {
    return null;
  }

  const peakUtil = Math.max(...stats.gpus.map((g) => g.utilizationPercent));
  const totalUsedMiB = stats.gpus.reduce((sum, g) => sum + g.memoryUsedMiB, 0);
  const totalMiB = stats.gpus.reduce((sum, g) => sum + g.memoryTotalMiB, 0);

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
        <CpuIcon className="size-3 shrink-0" />
        <span className="font-mono">
          GPU {stats.gpus.length}x · {Math.round(peakUtil)}% · {formatGiB(totalUsedMiB)}/
          {formatGiB(totalMiB)}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" side="top" className="w-80">
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">
              <T>GPU Monitor (nvidia-smi)</T>
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Refresh GPU stats`}
              disabled={refreshing}
              onClick={() => {
                setRefreshing(true);
                void runServerGetGpuStats(props.environmentId)
                  .then((res) => {
                    if (res) setStats(res);
                  })
                  .finally(() => setRefreshing(false));
              }}
            >
              <RefreshCwIcon className={cn("size-3", refreshing && "motion-safe:animate-spin")} />
            </Button>
          </div>
          <ul className="space-y-2">
            {stats.gpus.map((gpu) => {
              const memPct =
                gpu.memoryTotalMiB > 0
                  ? Math.min(100, Math.round((gpu.memoryUsedMiB / gpu.memoryTotalMiB) * 100))
                  : 0;
              return (
                <li
                  key={gpu.index}
                  className="space-y-1 rounded border border-border/60 bg-muted/25 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-medium text-foreground">
                      #{gpu.index} {gpu.name}
                    </span>
                    <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                      {Math.round(gpu.temperatureC)}°C
                      {gpu.powerDrawW !== undefined ? ` · ${Math.round(gpu.powerDrawW)}W` : ""}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-mono text-3xs text-muted-foreground">
                    <span>
                      <T>Util</T> {Math.round(gpu.utilizationPercent)}%
                    </span>
                    <span>
                      VRAM {formatGiB(gpu.memoryUsedMiB)} / {formatGiB(gpu.memoryTotalMiB)} (
                      {memPct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${memPct}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
