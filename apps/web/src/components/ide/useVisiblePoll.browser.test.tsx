import { describe, expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";
import { useVisiblePoll } from "./useVisiblePoll";

function Probe(props: { read: (signal: AbortSignal) => Promise<void>; scope: string | null }) {
  useVisiblePoll(props.scope, 1000, props.read);
  return null;
}

describe("IDE monitor polling", () => {
  it("waits for slow reads, pauses in the background and cancels on scope changes", async () => {
    using _timers = fakeTimers({ now: 1_000_000 });
    using hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const pending = Promise.withResolvers<void>();
    const read = vi.fn((_signal: AbortSignal) => pending.promise);
    await using screen = await render(<Probe scope="a" read={read} />, { router: false });
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve();
      await pending.promise;
    });
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(read).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(read).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(read).toHaveBeenCalledTimes(3);
    await screen.rerender(<Probe scope={null} read={read} />);
    expect(read.mock.calls[2]?.[0].aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(read).toHaveBeenCalledTimes(3);
  });
});
