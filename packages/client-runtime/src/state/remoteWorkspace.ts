import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

export function createRemoteWorkspaceEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    registerTarget: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:remote-workspace:register-target",
      tag: WS_METHODS.remoteWorkspaceRegisterTarget,
    }),
    mintLocalAgentProxyToken: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:local-agent-proxy:mint-token",
      tag: WS_METHODS.localAgentProxyMintToken,
    }),
    registerLocalAgentProxy: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:local-agent-proxy:register",
      tag: WS_METHODS.localAgentProxyRegister,
    }),
  };
}
