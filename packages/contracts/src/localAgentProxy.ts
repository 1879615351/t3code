import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ServerProvider } from "./server.ts";

export const LocalAgentProxyRegisterInput = Schema.Struct({
  proxyBaseUrl: TrimmedNonEmptyString,
  proxyToken: TrimmedNonEmptyString,
  remoteHttpBaseUrl: Schema.optional(TrimmedNonEmptyString),
  remoteBearerToken: Schema.optional(TrimmedNonEmptyString),
  remoteLabel: Schema.optional(TrimmedNonEmptyString),
  providers: Schema.Array(ServerProvider),
});
export type LocalAgentProxyRegisterInput = typeof LocalAgentProxyRegisterInput.Type;

export const LocalAgentProxyRegisterResult = Schema.Struct({
  registeredCount: NonNegativeInt,
});
export type LocalAgentProxyRegisterResult = typeof LocalAgentProxyRegisterResult.Type;

export const LocalAgentProxyMintTokenResult = Schema.Struct({
  token: TrimmedNonEmptyString,
  providers: Schema.Array(ServerProvider),
});
export type LocalAgentProxyMintTokenResult = typeof LocalAgentProxyMintTokenResult.Type;

export class LocalAgentProxyError extends Schema.TaggedError<LocalAgentProxyError>()(
  "LocalAgentProxyError",
  {
    operation: TrimmedNonEmptyString,
    reason: TrimmedNonEmptyString,
  },
) {
  override get message(): string {
    return `${this.operation}: ${this.reason}`;
  }
}
