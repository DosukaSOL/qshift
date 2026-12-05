/**
 * Signer capability model for the future QSHIFT wallet. This file contains NO key
 * handling and no signing code. It only fixes, ahead of time, which signer modes may
 * be selected, so that an unsupported mode cannot be chosen by a user, a dApp or a
 * configuration mistake.
 */
import type { ClusterCapability } from "@qshift/schemas";
import { QshiftError } from "@qshift/core";

export type SignerMode = "watch-only" | "external-classical" | "local-classical" | "official-pq";

export interface SignerModeStatus {
  mode: SignerMode;
  selectable: boolean;
  reason: string;
}

export function signerModes(capability: ClusterCapability): SignerModeStatus[] {
  const pq = capability.features.pqSpendAuthorization;
  return [
    { mode: "watch-only", selectable: true, reason: "Public data only. No keys." },
    { mode: "external-classical", selectable: false, reason: "External wallet connection is not implemented in this release." },
    { mode: "local-classical", selectable: false, reason: "Local key handling requires a threat model, external audit and owner sign-off. None has happened." },
    { mode: "official-pq", selectable: false, reason: `Post-quantum signing is "${pq.state}" on ${capability.cluster}; no official interface exists.` },
  ];
}

/** Throws unless the mode is selectable. A signer is never substituted automatically. */
export function selectSignerMode(capability: ClusterCapability, requested: string): SignerMode {
  const status = signerModes(capability).find((s) => s.mode === requested);
  if (!status) throw new QshiftError("invalid-input", "unknown signer mode");
  if (!status.selectable) throw new QshiftError("unsupported", `Signer mode "${status.mode}" cannot be selected: ${status.reason}`);
  return status.mode;
}

/** A dApp request to change network or signer is refused unless the user asked for it in the wallet UI. */
export function authorizeModeChange(origin: "user" | "dapp", capability: ClusterCapability, requested: string): SignerMode {
  if (origin !== "user") throw new QshiftError("authorization", "only the user can change the signer or network");
  return selectSignerMode(capability, requested);
}
