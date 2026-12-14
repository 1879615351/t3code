import { sshTargetKey } from "@t3tools/client-runtime/connection";
import type {
  DesktopBridge,
  DesktopSshEnvironmentTarget,
  DesktopSshEnvironmentEnsureOptions,
  DesktopSshProgress,
} from "@t3tools/contracts";

type SshAttempt = {
  readonly progress: DesktopSshProgress;
};

const active = new Map<string, SshAttempt>();
const listeners = new Set<() => void>();

export function readSshProgress(target: DesktopSshEnvironmentTarget | null) {
  return target ? active.get(sshTargetKey(target)) : undefined;
}

export function subscribeSshProgress(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function ensureWithProgress(
  bridge: Pick<DesktopBridge, "ensureSshEnvironment">,
  target: DesktopSshEnvironmentTarget,
  options: DesktopSshEnvironmentEnsureOptions,
) {
  const key = sshTargetKey(target);
  let attempt: SshAttempt = { progress: { phase: "resolving" } };
  const publish = () => {
    active.set(key, attempt);
    for (const notify of listeners) notify();
  };
  publish();
  try {
    return await bridge.ensureSshEnvironment(target, options, (progress) => {
      // An interrupted IPC call may complete after a retry to the same host.
      if (active.get(key) !== attempt) return;
      attempt = { progress };
      publish();
    });
  } finally {
    if (active.get(key) === attempt) {
      active.delete(key);
      for (const notify of listeners) notify();
    }
  }
}
