import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";

import { getSshReverseProxyPort, subscribeSshReverseProxyPorts } from "~/connection/platform";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useEnvironmentPresentation } from "~/state/presentation";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { remoteWorkspaceEnvironment } from "~/state/remoteWorkspace";
import { serverEnvironment } from "~/state/server";
import { usePreparedConnection } from "~/state/session";

/**
 * When viewing an SSH environment that has an active reverse proxy tunnel back to the local
 * t3 server, registers the local server's ready providers with the remote t3 server so they
 * appear natively in the SSH thread's model picker as "(Local)" providers.
 */
export function useSshLocalAgentProxySync(environmentId: EnvironmentId | null): void {
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const primaryConfig = useAtomValue(serverEnvironment.configValueAtom(primaryEnvironmentId));
  const { presentation } = useEnvironmentPresentation(environmentId);
  const preparedOption = usePreparedConnection(environmentId);
  const reverseProxyPort = useSyncExternalStore(
    subscribeSshReverseProxyPorts,
    () => (environmentId ? getSshReverseProxyPort(environmentId) : null),
    () => null,
  );

  const primaryReadyProvidersKey = (primaryConfig?.providers ?? [])
    .filter(
      (provider) =>
        provider.enabled &&
        provider.installed &&
        (provider.status === "ready" ||
          (provider.status === "warning" && provider.models.length > 0)) &&
        !provider.instanceId.startsWith("local-proxy__"),
    )
    .map(
      (provider) =>
        `${provider.instanceId}:${provider.displayName ?? ""}:${provider.models.length}`,
    )
    .join(",");

  const ssh =
    presentation?.entry.profile._tag === "Some" &&
    presentation.entry.profile.value._tag === "SshConnectionProfile"
      ? presentation.entry.profile.value.target
      : null;
  const prepared = preparedOption._tag === "Some" ? preparedOption.value : null;
  const remoteHttpBaseUrl = prepared?.httpBaseUrl ?? null;
  const remoteBearerToken =
    prepared?.httpAuthorization?._tag === "Bearer" ? prepared.httpAuthorization.token : null;
  const isConnected = presentation?.connection.phase === "connected";
  const remoteLabel = ssh ? `SSH: ${ssh.alias || ssh.hostname}` : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs local ready providers over the SSH reverse tunnel into the remote SSH server's provider registry
  useEffect(() => {
    if (
      !environmentId ||
      !primaryEnvironmentId ||
      environmentId === primaryEnvironmentId ||
      !primaryReadyProvidersKey ||
      !ssh ||
      !isConnected ||
      reverseProxyPort === null
    ) {
      return;
    }
    let cancelled = false;
    let inFlight = false;
    const register = async () => {
      const minted = await runAtomCommand(
        appAtomRegistry,
        remoteWorkspaceEnvironment.mintLocalAgentProxyToken,
        {
          environmentId: primaryEnvironmentId,
          input: {},
        },
      );
      if (cancelled || minted._tag !== "Success" || minted.value.providers.length === 0) {
        return;
      }
      await runAtomCommand(appAtomRegistry, remoteWorkspaceEnvironment.registerLocalAgentProxy, {
        environmentId,
        input: {
          proxyBaseUrl: `http://127.0.0.1:${reverseProxyPort}`,
          proxyToken: minted.value.token,
          ...(remoteHttpBaseUrl ? { remoteHttpBaseUrl } : {}),
          ...(remoteBearerToken ? { remoteBearerToken } : {}),
          ...(remoteLabel ? { remoteLabel } : {}),
          providers: minted.value.providers,
        },
      });
    };
    const syncProxy = () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      return register().finally(() => {
        inFlight = false;
      });
    };
    void syncProxy();
    const handleResume = () => {
      void syncProxy();
    };
    window.addEventListener("focus", handleResume);
    window.addEventListener("online", handleResume);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", handleResume);
      window.removeEventListener("online", handleResume);
    };
  }, [
    environmentId,
    primaryEnvironmentId,
    primaryReadyProvidersKey,
    ssh,
    isConnected,
    reverseProxyPort,
    remoteHttpBaseUrl,
    remoteBearerToken,
    remoteLabel,
  ]);
}
