import type { EnvironmentId, SystemStatsResult } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ActivityIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { cn } from "~/lib/utils";

import { runServerGetSystemStats } from "./useIdeLsp";

function formatGiBFromMiB(mib: number): string {
  return `${(mib / 1024).toFixed(1)}G`;
}

export function IdeSystemMonitorPopover(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<SystemStatsResult | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls host CPU, memory, and workspace disk stats periodically
  useEffect(() => {
    let cancelled = false;
    const poll = () => {
      void runServerGetSystemStats(props.environmentId, props.cwd).then((res) => {
        if (!cancelled && res) setStats(res);
      });
    };
    poll();
    const intervalMs = open ? 3_000 : 15_000;
    const timer = window.setInterval(poll, intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [props.environmentId, props.cwd, open]);

  if (!stats) return null;

  const memPct =
    stats.memoryTotalMiB > 0
      ? Math.min(100, Math.round((stats.memoryUsedMiB / stats.memoryTotalMiB) * 100))
      : 0;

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
        <ActivityIcon className="size-3 shrink-0" />
        <span className="font-mono">
          {stats.disk
            ? gt`CPU ${{ cpu: stats.cpuPercent }}% · RAM ${{ mem: memPct }}% · Disk ${{ disk: stats.disk.usePercent }}%`
            : gt`CPU ${{ cpu: stats.cpuPercent }}% · RAM ${{ mem: memPct }}%`}
        </span>
      </PopoverTrigger>
      <PopoverPopup align="end" side="top" className="w-80">
        <div className="space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">
              <T>System Resources</T>
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Refresh system stats`}
              disabled={refreshing}
              onClick={() => {
                setRefreshing(true);
                void runServerGetSystemStats(props.environmentId, props.cwd)
                  .then((res) => {
                    if (res) setStats(res);
                  })
                  .finally(() => setRefreshing(false));
              }}
            >
              <RefreshCwIcon className={cn("size-3", refreshing && "motion-safe:animate-spin")} />
            </Button>
          </div>

          <div className="space-y-2">
            <div className="space-y-1 rounded border border-border/60 bg-muted/25 px-2.5 py-2">
              <div className="flex items-center justify-between font-mono text-3xs">
                <span className="font-medium text-foreground">
                  <T>
                    CPU (<Var>{stats.cpuCores}</Var> cores)
                  </T>
                </span>
                <span className="text-muted-foreground">
                  <T>
                    <Var>{stats.cpuPercent}</Var>% · load <Var>{stats.loadAvg1m.toFixed(2)}</Var>
                  </T>
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${stats.cpuPercent}%` }}
                />
              </div>
            </div>

            <div className="space-y-1 rounded border border-border/60 bg-muted/25 px-2.5 py-2">
              <div className="flex items-center justify-between font-mono text-3xs">
                <span className="font-medium text-foreground">
                  <T>Memory</T>
                </span>
                <span className="text-muted-foreground">
                  {formatGiBFromMiB(stats.memoryUsedMiB)} / {formatGiBFromMiB(stats.memoryTotalMiB)}{" "}
                  ({memPct}%)
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all"
                  style={{ width: `${memPct}%` }}
                />
              </div>
            </div>

            {stats.disk ? (
              <div className="space-y-1 rounded border border-border/60 bg-muted/25 px-2.5 py-2">
                <div className="flex items-center justify-between gap-2 font-mono text-3xs">
                  <span className="min-w-0 truncate font-medium text-foreground">
                    <T>Disk</T> ({stats.disk.mountPath})
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {stats.disk.usedGiB}G / {stats.disk.totalGiB}G ({stats.disk.usePercent}%)
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${stats.disk.usePercent}%` }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
