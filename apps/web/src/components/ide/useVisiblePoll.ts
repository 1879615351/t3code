import { useEffect, useEffectEvent } from "react";
import { useOwnerWindow } from "~/lib/ownerWindow";

// Schedule from completion so a slow SSH connection can't accumulate outstanding reads.
// Returning false stops the loop for this scope, e.g. a host without a GPU.
export function useVisiblePoll(
  key: string | null,
  delay: number,
  read: (signal: AbortSignal) => void | Promise<void | false>,
  initialDelayMs = 0,
) {
  const owner = useOwnerWindow();
  const run = useEffectEvent(read);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- own the timer and visibility listener for the currently displayed resource
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let running = false;
    let stopped = false;
    const poll = async () => {
      if (signal.aborted || owner.document.hidden || running || stopped) return;
      running = true;
      try {
        stopped = (await run(signal)) === false;
      } catch {
        // A temporary disconnect should not permanently disable the monitor.
      }
      running = false;
      if (!signal.aborted && !owner.document.hidden && !stopped)
        timer = owner.setTimeout(() => void poll(), delay);
    };
    const resume = () => {
      owner.clearTimeout(timer);
      void poll();
    };
    owner.document.addEventListener("visibilitychange", resume);
    if (initialDelayMs > 0) {
      timer = owner.setTimeout(() => void poll(), initialDelayMs);
    } else {
      void poll();
    }
    return () => {
      controller.abort();
      owner.clearTimeout(timer);
      owner.document.removeEventListener("visibilitychange", resume);
    };
  }, [owner, key, delay, initialDelayMs]);
}
