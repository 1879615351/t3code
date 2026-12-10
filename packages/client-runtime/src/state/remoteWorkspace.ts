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
  };
}
