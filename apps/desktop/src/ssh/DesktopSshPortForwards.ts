// @effect-diagnostics nodeBuiltinImport:off
// @effect-diagnostics globalTimers:off
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";

import type {
  DesktopSshAddPortForwardInput,
  DesktopSshEnvironmentTarget,
  DesktopSshPortForward,
} from "@t3tools/contracts";
import { baseSshArgs, targetConnectionKey } from "@t3tools/ssh/command";

interface ActivePortForward {
  readonly entry: DesktopSshPortForward;
  readonly child: NodeChildProcess.ChildProcess;
}

const activeForwards = new Map<string, ActivePortForward>();

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = NodeNet.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close((err) => resolve(!err));
    });
  });
}

async function pickLocalPort(preferred: number): Promise<number> {
  if (await isPortAvailable(preferred)) return preferred;
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close((err) =>
        err || port <= 0 ? reject(err ?? new Error("No port")) : resolve(port),
      );
    });
  });
}

function hostSpecForTarget(target: DesktopSshEnvironmentTarget): string {
  const user = target.username?.trim();
  const host = target.hostname.trim();
  return user ? `${user}@${host}` : host;
}

export function listDesktopSshPortForwards(
  target: DesktopSshEnvironmentTarget,
): readonly DesktopSshPortForward[] {
  const key = targetConnectionKey(target);
  return [...activeForwards.values()]
    .filter((item) => item.entry.targetKey === key)
    .map((item) => item.entry);
}

export async function addDesktopSshPortForward(
  input: DesktopSshAddPortForwardInput,
): Promise<DesktopSshPortForward> {
  const targetKey = targetConnectionKey(input.target);
  const remoteHost = input.remoteHost?.trim() || "127.0.0.1";
  const remotePort = input.remotePort;
  const existing = [...activeForwards.values()].find(
    (item) =>
      item.entry.targetKey === targetKey &&
      item.entry.remotePort === remotePort &&
      item.entry.remoteHost === remoteHost,
  );
  if (existing) {
    return existing.entry;
  }

  const localPort = await pickLocalPort(input.localPort ?? remotePort);
  const id = `pf-${NodeCrypto.randomUUID().slice(0, 8)}`;
  // oxlint-disable-next-line t3code/no-global-process-runtime -- plain Node helper outside Effect runtime
  const sshBin = process.platform === "win32" ? "ssh.exe" : "ssh";
  const args = [
    ...baseSshArgs(input.target, { batchMode: "yes" }),
    "-N",
    "-T",
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    "-L",
    `127.0.0.1:${localPort}:${remoteHost}:${remotePort}`,
    hostSpecForTarget(input.target),
  ];

  const child = NodeChildProcess.spawn(sshBin, args, {
    stdio: ["ignore", "ignore", "pipe"],
  });

  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve();
    }, 600);
    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.once("exit", (code) => {
      activeForwards.delete(id);
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new Error(
          stderr.trim() || `SSH port forward exited immediately with code ${code ?? "unknown"}.`,
        ),
      );
    });
  });

  const entry: DesktopSshPortForward = {
    id,
    targetKey,
    localPort,
    remotePort,
    remoteHost,
    ...(input.label?.trim() ? { label: input.label.trim() } : {}),
  };
  activeForwards.set(id, { entry, child });
  child.once("exit", () => {
    activeForwards.delete(id);
  });
  return entry;
}

export function removeDesktopSshPortForward(id: string): void {
  const active = activeForwards.get(id);
  if (!active) return;
  activeForwards.delete(id);
  try {
    active.child.kill("SIGTERM");
  } catch {
    // Process already exited.
  }
}

process.once("exit", () => {
  for (const active of activeForwards.values()) {
    try {
      active.child.kill("SIGTERM");
    } catch {
      // Ignore cleanup errors on exit.
    }
  }
  activeForwards.clear();
});
