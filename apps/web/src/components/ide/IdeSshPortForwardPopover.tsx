import type { DesktopSshEnvironmentTarget, DesktopSshPortForward } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon, NetworkIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { toastManager } from "~/components/ui/toast";

export function IdeSshPortForwardPopover(props: { readonly target: DesktopSshEnvironmentTarget }) {
  const gt = useGT();
  const bridge = typeof window !== "undefined" ? window.desktopBridge : undefined;
  const [open, setOpen] = useState(false);
  const [forwards, setForwards] = useState<readonly DesktopSshPortForward[]>([]);
  const [remotePortInput, setRemotePortInput] = useState("");
  const [localPortInput, setLocalPortInput] = useState("");
  const [busy, setBusy] = useState(false);

  const presets = [
    { port: 6006, label: gt`TensorBoard` },
    { port: 8888, label: gt`Jupyter` },
    { port: 8000, label: gt`HTTP` },
  ] as const;

  const refresh = async () => {
    if (!bridge?.listSshPortForwards) return;
    try {
      const list = await bridge.listSshPortForwards(props.target);
      setForwards(list);
    } catch {
      // Ignore refresh errors when bridge is unavailable.
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads active desktop SSH port forwards for this target
  useEffect(() => {
    if (!bridge?.listSshPortForwards) return;
    let cancelled = false;
    void bridge
      .listSshPortForwards(props.target)
      .then((list) => {
        if (!cancelled) setForwards(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bridge, props.target]);

  if (!bridge?.addSshPortForward || !bridge?.removeSshPortForward) {
    return null;
  }

  const handleAdd = async (remotePort: number, localPort?: number, label?: string) => {
    if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535) return;
    setBusy(true);
    try {
      const created = await bridge.addSshPortForward!({
        target: props.target,
        remotePort,
        ...(localPort !== undefined &&
        Number.isInteger(localPort) &&
        localPort >= 1 &&
        localPort <= 65535
          ? { localPort }
          : {}),
        ...(label ? { label } : {}),
      });
      await refresh();
      setRemotePortInput("");
      setLocalPortInput("");
      toastManager.add({
        type: "success",
        title: gt`Port forwarded`,
        description: `127.0.0.1:${created.localPort} -> remote:${created.remotePort}`,
      });
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt`Port forward failed`,
        description: err instanceof Error ? err.message : String(err),
      });
    }
    setBusy(false);
  };

  const handleRemove = async (id: string) => {
    setBusy(true);
    try {
      await bridge.removeSshPortForward!(id);
      await refresh();
    } catch (err) {
      toastManager.add({
        type: "error",
        title: gt`Port forward failed`,
        description: err instanceof Error ? err.message : String(err),
      });
    }
    setBusy(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) void refresh();
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          />
        }
      >
        <NetworkIcon className="size-3 shrink-0" />
        <span>
          <T>Ports</T>
        </span>
        {forwards.length > 0 ? (
          <span className="rounded bg-primary/15 px-1 font-mono text-4xs text-primary">
            {forwards.length}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup align="end" side="top" className="w-80">
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">
              <T>SSH Port Forwarding</T>
            </span>
            <span className="font-mono text-3xs text-muted-foreground">
              {props.target.alias || props.target.hostname}
            </span>
          </div>

          <div className="flex flex-wrap gap-1">
            {presets.map((preset) => (
              <Button
                key={preset.port}
                size="micro"
                variant="outline"
                disabled={busy}
                onClick={() => void handleAdd(preset.port, preset.port, preset.label)}
              >
                <PlusIcon className="size-3" />
                {preset.label} ({preset.port})
              </Button>
            ))}
          </div>

          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              const remote = Number.parseInt(remotePortInput.trim(), 10);
              const local = localPortInput.trim()
                ? Number.parseInt(localPortInput.trim(), 10)
                : undefined;
              void handleAdd(remote, local);
            }}
          >
            <Input
              size="sm"
              type="number"
              min={1}
              max={65535}
              value={remotePortInput}
              onChange={(event) => setRemotePortInput(event.target.value)}
              placeholder={gt`Remote port`}
            />
            <Input
              size="sm"
              type="number"
              min={1}
              max={65535}
              value={localPortInput}
              onChange={(event) => setLocalPortInput(event.target.value)}
              placeholder={gt`Local (auto)`}
            />
            <Button type="submit" size="xs" disabled={busy || !remotePortInput.trim()}>
              <T>Forward</T>
            </Button>
          </form>

          {forwards.length === 0 ? (
            <p className="text-3xs text-muted-foreground">
              <T>No active forwarded ports.</T>
            </p>
          ) : (
            <ul className="space-y-1">
              {forwards.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded border border-border/60 bg-muted/30 px-2 py-1"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-3xs text-foreground">
                      localhost:{item.localPort} {"->"} :{item.remotePort}
                    </div>
                    {item.label ? (
                      <div className="truncate text-4xs text-muted-foreground">
                        <Var>{item.label}</Var>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`Open forwarded port in browser`}
                      onClick={() => {
                        void window.desktopBridge?.openExternal(
                          `http://127.0.0.1:${item.localPort}`,
                        );
                      }}
                    >
                      <ExternalLinkIcon className="size-3" />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={gt`Stop port forward`}
                      disabled={busy}
                      onClick={() => void handleRemove(item.id)}
                    >
                      <XIcon className="size-3" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
