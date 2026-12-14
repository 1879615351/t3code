import { useAtomValue } from "@effect/atom-react";
import {
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabelText,
  connectionRoutes,
  connectionStatusText,
  connectionStatusTitle,
} from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { WifiIcon, WifiOffIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { environmentCatalog } from "~/connection/catalog";
import { isDesktopLocalConnectionTarget } from "~/connection/desktopLocal";
import { cn } from "~/lib/utils";
import { useEnvironmentPresentation } from "~/state/presentation";
import { environmentSession, usePreparedConnection } from "~/state/session";
import { useEnvironmentShellStatus } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";

import { useSshStatusLabel } from "../desktop/SshProgress";
import { useVisiblePoll } from "./useVisiblePoll";

export function IdeConnectionStatus({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const sshStatus = useSshStatusLabel(presentation?.entry);
  const prepared = usePreparedConnection(environmentId);
  const shellStatus = useEnvironmentShellStatus(environmentId);
  const retry = useAtomCommand(environmentCatalog.retryNow);
  const state = useAtomValue(environmentCatalog.stateAtom(environmentId), (result) =>
    AsyncResult.getOrElse(result, () => null),
  );
  const session = useAtomValue(environmentSession.transportSessionAtom(environmentId), (result) =>
    result._tag === "Success" && result.value._tag === "Some" ? result.value.value : null,
  );
  const [sample, setSample] = useState<{ key: string; ms: number } | null>(null);
  const connected = presentation?.connection.phase === "connected";
  const target =
    connected && prepared._tag === "Some" ? prepared.value.target : presentation?.entry.target;
  const route =
    presentation && target
      ? connectionRoutes(presentation.entry).find(
          (candidate) => connectionRouteId(candidate.target) === connectionRouteId(target),
        )
      : undefined;
  const remote =
    route &&
    connectionRouteKind(route) !== "loopback" &&
    !isDesktopLocalConnectionTarget(route.target);
  const key =
    remote && connected && session && state?.phase === "connected"
      ? JSON.stringify([environmentId, state.generation])
      : null;
  useVisiblePoll(
    key,
    30_000,
    async (signal) => {
      if (!key || !session) return;
      const ms = await Effect.runPromise(
        session.probe.pipe(
          Effect.timeout("10 seconds"),
          Effect.timed,
          Effect.match({
            onSuccess: ([duration]) => Math.round(Duration.toMillis(duration)),
            onFailure: () => null,
          }),
        ),
        { signal },
      );
      if (!signal.aborted) setSample(ms === null ? null : { key, ms });
    },
    1_500,
  );

  if (!presentation || !remote) return null;

  const { connection, entry } = presentation;
  const syncing = connected && shellStatus === "synchronizing";
  const cached = connected && shellStatus === "cached";
  const status = !entry.enabled
    ? gt`Switched off`
    : syncing
      ? gt`Syncing…`
      : cached
        ? gt`Showing cached data`
        : (sshStatus ?? connectionStatusTitle(connection, messages));
  const latency = sample?.key === key ? gt`${{ ms: sample.ms }} ms` : null;
  const host = connectionRouteLabelText(route, messages);
  const waiting = connection.phase === "connecting" || connection.phase === "reconnecting";
  const canRetry =
    entry.enabled &&
    (connection.phase === "offline" ||
      connection.phase === "reconnecting" ||
      connection.phase === "error");
  const summary = connected && !syncing && !cached && latency !== null ? latency : status;
  return (
    <Popover>
      <PopoverTrigger
        aria-label={gt`Connection to ${{ host }} · ${{ summary }}`}
        render={
          <button
            type="button"
            className="flex shrink-0 cursor-pointer items-center gap-1 rounded px-1 py-0.5 tabular-nums hover:bg-accent hover:text-foreground"
          />
        }
      >
        {connected || waiting ? (
          <WifiIcon
            className={cn("size-3", waiting || syncing || cached ? "text-warning" : "text-success")}
          />
        ) : (
          <WifiOffIcon className="size-3 text-destructive" />
        )}
        <span className="max-w-40 truncate">{summary}</span>
      </PopoverTrigger>
      <PopoverPopup align="start" side="top" width="sm" padding="compact">
        <div className="space-y-1.5 text-xs">
          <div className="font-medium wrap-anywhere">{entry.target.label}</div>
          <div className="font-mono text-3xs wrap-anywhere text-muted-foreground">{host}</div>
          <div className="wrap-anywhere">
            {sshStatus ?? (connection.error ? connectionStatusText(connection, messages) : status)}
          </div>
          {latency !== null ? (
            <div className="flex justify-between gap-2 tabular-nums">
              <T>Round-trip time</T>
              <span>{latency}</span>
            </div>
          ) : null}
          {canRetry ? (
            <Button variant="outline" size="micro" onClick={() => void retry(environmentId)}>
              <T>Retry now</T>
            </Button>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
