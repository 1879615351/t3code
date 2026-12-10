import { createRemoteWorkspaceEnvironmentAtoms } from "@t3tools/client-runtime/state/remoteWorkspace";

import { connectionAtomRuntime } from "../connection/runtime";

export const remoteWorkspaceEnvironment =
  createRemoteWorkspaceEnvironmentAtoms(connectionAtomRuntime);
