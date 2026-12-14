import type { DesktopSshEnvironmentBootstrap, DesktopSshProgress } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { ensureWithProgress } from "~/connection/sshProgress";
import { SshProgress } from "./SshProgress";

it("shows transfer bytes for the chosen host only and drops the meter after transfer", async () => {
  const target = { alias: "dev", hostname: "dev", username: null, port: null };
  const pending = Promise.withResolvers<DesktopSshEnvironmentBootstrap>();
  let report!: (progress: DesktopSshProgress) => void;
  const request = ensureWithProgress(
    {
      ensureSshEnvironment: (_target, _options, notify) => {
        report = notify!;
        return pending.promise;
      },
    },
    target,
    {},
  );
  await using screen = await render(<SshProgress target={target} />, { router: false });
  await expect.element(page.getByRole("status")).toHaveTextContent("Resolving SSH host…");
  await act(async () => report({ phase: "uploading", sent: 524288, total: 2097152 }));
  await expect.element(page.getByRole("status")).toHaveTextContent("Uploading server · 25%");
  await expect.element(page.getByText("0.5 / 2.0 MiB")).toBeVisible();
  await expect.element(page.getByRole("progressbar")).toHaveAttribute("value", "524288");
  await screen.rerender(<SshProgress target={{ ...target, port: 2222 }} />);
  await expect.element(page.getByRole("progressbar")).not.toHaveAttribute("value");
  await screen.rerender(<SshProgress target={target} />);
  await act(async () => report({ phase: "installing" }));
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Verifying and installing server…");
  await expect.element(page.getByRole("progressbar")).not.toHaveAttribute("value");
  await act(async () => {
    pending.resolve({
      target,
      httpBaseUrl: "http://127.0.0.1:3001/",
      wsBaseUrl: "ws://127.0.0.1:3001/",
      pairingToken: null,
    });
    await request;
  });
  await expect.element(page.getByRole("status")).toHaveTextContent("Connecting to environment…");
});
