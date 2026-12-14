import type { DesktopSshEnvironmentTarget } from "@t3tools/contracts";
import type { ConnectionCatalogEntry } from "@t3tools/client-runtime/connection";
import { useGT } from "gt-react";
import { useState, useSyncExternalStore } from "react";
import { useNowSecond } from "~/hooks/useNowSecond";
import { readSshProgress, subscribeSshProgress } from "~/connection/sshProgress";

function useAttempt(target: DesktopSshEnvironmentTarget | null) {
  return useSyncExternalStore(
    subscribeSshProgress,
    () => readSshProgress(target),
    () => undefined,
  );
}

function useProgressLabel(target: DesktopSshEnvironmentTarget | null) {
  const gt = useGT();
  const attempt = useAttempt(target);
  const progress = attempt?.progress;
  const label = (() => {
    switch (progress?.phase) {
      case "resolving":
        return gt`Resolving SSH host…`;
      case "checking":
        return gt`Checking remote runtime…`;
      case "preparing":
        return gt`Preparing server archive…`;
      case "uploading":
        return gt`Uploading server · ${{ percent: Math.floor((100 * progress.sent) / Math.max(1, progress.total)) }}%`;
      case "installing":
        return gt`Verifying and installing server…`;
      case "starting":
        return gt`Starting remote server…`;
      case "forwarding":
        return gt`Opening SSH tunnel…`;
      case "verifying":
        return gt`Checking tunnel connection…`;
      case "pairing":
        return gt`Pairing environment…`;
      default:
        return null;
    }
  })();
  return { attempt, label };
}

export function useSshStatusLabel(entry?: ConnectionCatalogEntry) {
  const profile = entry?.profile;
  return useProgressLabel(
    profile?._tag === "Some" && profile.value._tag === "SshConnectionProfile"
      ? profile.value.target
      : null,
  ).label;
}

export function SshProgress({ target }: { target: DesktopSshEnvironmentTarget | null }) {
  const gt = useGT();
  const { label, attempt } = useProgressLabel(target);
  const [opened] = useState(Date.now);
  const seconds = Math.max(0, Math.floor((useNowSecond() - opened) / 1000));
  const transfer = attempt?.progress.phase === "uploading" ? attempt.progress : null;
  return (
    <div className="space-y-2 rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <div className="flex items-center justify-between gap-2">
        <span role="status">
          {label ?? (target ? gt`Connecting to environment…` : gt`Resolving SSH host…`)}
        </span>
        <span className="shrink-0 tabular-nums">{gt`${{ seconds }} s`}</span>
      </div>
      {transfer && transfer.total > 0 ? (
        <div className="flex items-center gap-2">
          <progress
            className="h-1.5 min-w-0 flex-1 accent-primary"
            aria-label={label ?? undefined}
            max={transfer.total}
            value={transfer.sent}
          />
          <span className="shrink-0 text-3xs tabular-nums">
            {(transfer.sent / 1048576).toFixed(1)} / {(transfer.total / 1048576).toFixed(1)} MiB
          </span>
        </div>
      ) : (
        <progress
          className="block h-1 w-full accent-primary"
          aria-label={label ?? gt`Connecting…`}
        />
      )}
    </div>
  );
}
