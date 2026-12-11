import type { EnvironmentId, GpuStatsResult } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CpuIcon, MemoryStickIcon, RefreshCwIcon } from "lucide-react";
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
  const [scopedStats, setScopedStats] = useState<{
    readonly environmentId: EnvironmentId;
    readonly result: GpuStatsResult;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const stats =
    scopedStats && scopedStats.environmentId === props.environmentId ? scopedStats.result : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls remote/local nvidia-smi periodically while GPU is available or environment is still connecting
  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    const schedule = (delayMs: number) => {
      if (cancelled) return;
      timer = window.setTimeout(() => {
        void poll();
      }, delayMs);
    };
    const poll = async () => {
      const res = await runServerGetGpuStats(props.environmentId);
      if (cancelled) return;
      if (res) {
        setScopedStats({ environmentId: props.environmentId, result: res });
        if (res.available && res.gpus.length > 0) {
          schedule(open ? 3_000 : 10_000);
        }
      } else {
        schedule(5_000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    };
  }, [props.environmentId, open]);

  if (!stats?.available || stats.gpus.length === 0) {
    return null;
  }

  const gpuCount = stats.gpus.length;
  const peakUtil = Math.round(Math.max(...stats.gpus.map((g) => g.utilizationPercent)));
  const totalUsedMiB = stats.gpus.reduce((sum, g) => sum + g.memoryUsedMiB, 0);
  const totalMiB = stats.gpus.reduce((sum, g) => sum + g.memoryTotalMiB, 0);
  const totalMemPct = totalMiB > 0 ? Math.min(100, Math.round((totalUsedMiB / totalMiB) * 100)) : 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded px-0.5 py-0.5 text-muted-foreground hover:text-foreground"
            aria-label={gt`GPU monitor`}
          />
        }
      >
        <span className="flex shrink-0 items-center gap-1 rounded bg-muted/40 px-1.5 py-0.5 font-mono hover:bg-accent">
          <CpuIcon className="size-3 shrink-0" />
          <span>
            {gpuCount > 1
              ? gt`GPU ${{ count: gpuCount }}x ${{ util: peakUtil }}%`
              : gt`GPU ${{ util: peakUtil }}%`}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 rounded bg-muted/40 px-1.5 py-0.5 font-mono hover:bg-accent">
          <MemoryStickIcon className="size-3 shrink-0" />
          <span>
            VRAM {formatGiB(totalUsedMiB)}/{formatGiB(totalMiB)} ({totalMemPct}%)
          </span>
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
                    if (res) {
                      setScopedStats({ environmentId: props.environmentId, result: res });
                    }
                  })
                  .finally(() => setRefreshing(false));
              }}
            >
              <RefreshCwIcon className={cn("size-3", refreshing && "motion-safe:animate-spin")} />
            </Button>
          </div>
          <ul className="space-y-2">
            {stats.gpus.map((gpu) => {
              const utilPct = Math.min(100, Math.max(0, Math.round(gpu.utilizationPercent)));
              const memPct =
                gpu.memoryTotalMiB > 0
                  ? Math.min(100, Math.round((gpu.memoryUsedMiB / gpu.memoryTotalMiB) * 100))
                  : 0;
              const tempLabel = gpu.temperatureC > 0 ? `${Math.round(gpu.temperatureC)}°C` : null;
              const powerLabel =
                gpu.powerDrawW !== undefined ? `${Math.round(gpu.powerDrawW)}W` : null;
              const telemetryLabel = [tempLabel, powerLabel].filter(Boolean).join(" · ");
              return (
                <li
                  key={gpu.index}
                  className="space-y-2 rounded border border-border/60 bg-muted/25 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-medium text-foreground">
                      #{gpu.index} {gpu.name}
                    </span>
                    {telemetryLabel ? (
                      <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                        {telemetryLabel}
                      </span>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between font-mono text-3xs text-muted-foreground">
                      <span>
                        <T>GPU Util</T>
                      </span>
                      <span>{utilPct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${utilPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between font-mono text-3xs text-muted-foreground">
                      <span>
                        <T>VRAM</T>
                      </span>
                      <span>
                        {formatGiB(gpu.memoryUsedMiB)} / {formatGiB(gpu.memoryTotalMiB)} ({memPct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${memPct}%` }}
                      />
                    </div>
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
