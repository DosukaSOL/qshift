/**
 * @qshift/protocol-adapters — capability manifests, their sources, and the boundary
 * to Solana's future native recovery-key registry.
 *
 * Everything protocol-specific is OFF unless a capability manifest marks the feature
 * "activated-verified" AND enabled. As of manifest 2026-12-05.1 that is true of
 * nothing: no program ID, instruction layout, proof format or registry account
 * structure has been published, so this package contains none. Unsupported
 * operations throw a typed `unsupported` error; they never return a fake success.
 */
import type {
  ClusterCapability,
  ClusterId,
  FeatureCapability,
  PulseMetric,
  RegistrationObservation,
  TransactionIntent,
} from "@qshift/schemas";
import { QshiftError, unavailableRegistryMetrics } from "@qshift/core";

export const CAPABILITY_MANIFEST_VERSION = "2026-12-05.1" as const;

export interface ProtocolSource {
  id: string;
  title: string;
  publisher: string;
  url: string;
  published: string | null;
  /** How QSHIFT maintainers last checked the source, and what could not be checked. */
  verification: string;
}

export const SOURCES: readonly ProtocolSource[] = [
  { id: "sf-pq-announcement", title: "Solana Is Going Post-Quantum", publisher: "Solana Foundation", url: "https://solana.com/news/solana-is-going-post-quantum", published: "2026-12-03", verification: "Read 2026-12-05." },
  { id: "anza-quantumglow", title: "Quantumglow: will Solana's performance survive quantum computing?", publisher: "Anza", url: "https://www.anza.xyz/blog/quantumglow-will-solana%E2%80%99s-performance-survive-quantum-computing", published: "2026-07-30", verification: "Read 2026-12-05. Describes a design; gives no Ax parameters or activation plan." },
  { id: "simd-0385", title: "SIMD-0385: Transaction V1 Format", publisher: "Solana Improvement Documents", url: "https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md", published: "2025-10-24", verification: "Read 2026-12-05. Header status: Activated; feature key field is a placeholder and no cluster is named. Commit hash not retrieved." },
  { id: "simd-0579", title: "SIMD-0579: Keccak-p[1600] Syscall", publisher: "Solana Improvement Documents", url: "https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0579-keccak-p1600-syscall.md", published: "2026-07-08", verification: "Read 2026-12-05. Header status: Idea; no feature key. Commit hash not retrieved." },
  { id: "anza-ed25519-pokos", title: "Ed25519-PoKoS (experimental)", publisher: "Anza", url: "https://github.com/anza-xyz/cryptography/tree/master/experimental/ed25519-pokos", published: null, verification: "NOT read: the page could not be fetched from the build environment on 2026-12-05. License, commit and API are unverified." },
  { id: "blueshift-falcon512", title: "solana-falcon512", publisher: "Blueshift", url: "https://github.com/blueshift-gg/solana-falcon512", published: null, verification: "README read 2026-12-05. MIT; states it is not audited; no program ID given; compressed Falcon-512 signatures only. Commit hash not retrieved." },
  { id: "fips-204", title: "FIPS 204: Module-Lattice-Based Digital Signature Standard (ML-DSA)", publisher: "NIST", url: "https://csrc.nist.gov/pubs/fips/204/final", published: "2024-08-13", verification: "Reference standard. Not re-read on 2026-12-05." },
  { id: "fips-205", title: "FIPS 205: Stateless Hash-Based Digital Signature Standard (SLH-DSA)", publisher: "NIST", url: "https://csrc.nist.gov/pubs/fips/205/final", published: "2024-08-13", verification: "Reference standard. Not re-read on 2026-12-05." },
  { id: "solana-pda-docs", title: "Program Derived Addresses: derivation", publisher: "Solana documentation", url: "https://solana.com/developers/docs/core/pda/pda-derivation", published: null, verification: "Read 2026-12-05. Source of the PDA test vectors in packages/core/test." },
];

const off = (state: FeatureCapability["state"], summary: string, sourceIds: string[]): FeatureCapability => ({
  state,
  enabled: false,
  summary,
  sourceIds,
});

function capabilityFor(cluster: ClusterId): ClusterCapability {
  return {
    manifestVersion: CAPABILITY_MANIFEST_VERSION,
    cluster,
    sourcesVerifiedAt: "2026-12-05",
    observedSlot: null,
    transactionSignatureSchemes: ["Ed25519"],
    features: {
      recoveryKeyRegistry: off(
        "announced",
        "A native recovery-key program is announced with a Q1 2027 target. No program ID, interface or network has been published.",
        ["sf-pq-announcement"],
      ),
      pqSpendAuthorization: off(
        "announced",
        "Ordinary transaction signing with a post-quantum scheme is not available. A registered recovery key would not by itself change ordinary signing.",
        ["sf-pq-announcement"],
      ),
      ed25519Pokos: off(
        "experimental",
        "Anza's proof of Ed25519 key ownership for seed-derived keys exists as an experimental repository. The path for keys imported without a seed is described as to be detailed.",
        ["sf-pq-announcement", "anza-ed25519-pokos"],
      ),
      transactionV1: off(
        "specified",
        "The Foundation post reports the v1 transaction format (4,096-byte maximum) live since 15 September 2026 and the SIMD header says Activated. QSHIFT has not observed the feature on this cluster, and the SIMD specifies 64-byte Ed25519 signatures, so it does not imply any post-quantum signature fits in a transaction.",
        ["sf-pq-announcement", "simd-0385"],
      ),
      keccakP1600Syscall: off(
        "proposal",
        "SIMD-0579 is at status Idea with no feature key. The Foundation post targets Q1 2027.",
        ["simd-0579", "sf-pq-announcement"],
      ),
      quantumglowConsensus: off(
        "design-published",
        "Quantumglow replaces BLS12-381 consensus signatures with a hash-based scheme (Ax). A design is published; the mainnet target is end of 2027. Independent of asset recovery.",
        ["anza-quantumglow", "sf-pq-announcement"],
      ),
    },
    candidateSchemes: [
      { name: "Falcon-512 (FN-DSA)", family: "lattice", publicKeyBytes: 897, signatureBytes: 666 },
      { name: "ML-DSA-44 (Dilithium2)", family: "lattice", publicKeyBytes: 1312, signatureBytes: 2420 },
      { name: "SLH-DSA-128s", family: "hash-based", publicKeyBytes: 32, signatureBytes: 7856 },
    ],
    walletCompatibility: off("unknown", "No wallet has been verified by QSHIFT to support recovery-key registration.", []),
  };
}

const CAPABILITIES: Record<ClusterId, ClusterCapability> = {
  "mainnet-beta": capabilityFor("mainnet-beta"),
  devnet: capabilityFor("devnet"),
  testnet: capabilityFor("testnet"),
  localnet: capabilityFor("localnet"),
};

export function getCapability(cluster: ClusterId): ClusterCapability {
  const c = CAPABILITIES[cluster];
  if (!c) throw new QshiftError("invalid-input", "unknown cluster");
  return structuredClone(c);
}

export function allCapabilities(): ClusterCapability[] {
  return Object.values(CAPABILITIES).map((c) => structuredClone(c));
}

// --- milestones (Pulse) ---------------------------------------------------------

export interface Milestone {
  date: string;
  /** "done" = reported as having happened by the source; "target" = announced goal. */
  kind: "done" | "target";
  title: string;
  who: string | null;
  sourceIds: string[];
  note: string | null;
}

/** Every entry restates the cited source. Targets are goals, not promises. */
export const MILESTONES: readonly Milestone[] = [
  { date: "2026-04-08", kind: "done", title: "Ed25519-PoKoS created: a proof of Ed25519 key ownership usable after a curve break", who: "Anza", sourceIds: ["sf-pq-announcement"], note: null },
  { date: "2026-05-02", kind: "done", title: "Falcon implementation for on-chain programs published", who: "Blueshift", sourceIds: ["sf-pq-announcement", "blueshift-falcon512"], note: "The repository states it is not audited." },
  { date: "2026-07-09", kind: "done", title: "SIMD-0579 (Keccak-p[1600] syscall) written", who: null, sourceIds: ["sf-pq-announcement", "simd-0579"], note: "SIMD status: Idea." },
  { date: "2026-07-30", kind: "done", title: "Quantumglow design published", who: "Anza", sourceIds: ["sf-pq-announcement", "anza-quantumglow"], note: null },
  { date: "2026-07-30", kind: "done", title: "Preprint on an efficient Falcon implementation published", who: "Firedancer", sourceIds: ["sf-pq-announcement"], note: null },
  { date: "2026-09-13", kind: "done", title: "ML-DSA added to Vector", who: "Blueshift", sourceIds: ["sf-pq-announcement"], note: null },
  { date: "2026-09-15", kind: "done", title: "Transaction v1 format reported live (maximum size 1,232 → 4,096 bytes)", who: null, sourceIds: ["sf-pq-announcement", "simd-0385"], note: "Not independently observed by QSHIFT." },
  { date: "2026-10-11", kind: "done", title: "Prototype cluster ran with post-quantum signatures", who: null, sourceIds: ["sf-pq-announcement"], note: "Throughput figure is the source's claim for a prototype, not a mainnet measurement." },
  { date: "2026-10-13", kind: "done", title: "Post-quantum signatures added in a test", who: "Squads", sourceIds: ["sf-pq-announcement"], note: null },
  { date: "2026-12-03", kind: "done", title: "Solana Foundation publishes the post-quantum roadmap", who: "Solana Foundation", sourceIds: ["sf-pq-announcement"], note: null },
  { date: "2027-03-31", kind: "target", title: "Recovery-key native program and SIMD-0579 syscall (Q1 2027)", who: null, sourceIds: ["sf-pq-announcement"], note: "The source leaves the networks unresolved." },
  { date: "2027-03-31", kind: "target", title: "Asset holders able to secure assets with post-quantum cryptography on mainnet", who: null, sourceIds: ["sf-pq-announcement"], note: "A target, not a promise." },
  { date: "2027-12-31", kind: "target", title: "Quantumglow (post-quantum consensus) on mainnet", who: "Anza", sourceIds: ["sf-pq-announcement"], note: "End of 2027; a target, not a promise." },
];

export function pulseMetrics(cluster: ClusterId): PulseMetric[] {
  const cap = getCapability(cluster);
  const reg = cap.features.recoveryKeyRegistry;
  if (reg.enabled && reg.state === "activated-verified") {
    throw new QshiftError("unsupported", "registry indexing is not implemented in this build");
  }
  return unavailableRegistryMetrics(reg.sourceIds, `The recovery-key registry is "${reg.state}" on ${cluster}; there is nothing to count yet. This is not zero.`);
}

// --- registry adapter contract ------------------------------------------------------

export interface RegistrationRequest {
  account: string;
  scheme: string;
  feePayer: string;
}

export interface SimulationResult {
  ok: boolean;
  logs: string[];
  unitsConsumed: number | null;
}

/**
 * Contract every registry integration must implement. An official adapter may only
 * be added once the specification, deployment and activation are verified and the
 * write path has passed independent security review (docs/activation-checklist.md).
 */
export interface RegistryAdapter {
  readonly id: string;
  readonly cluster: ClusterId;
  readonly kind: "unavailable" | "mock" | "official";
  discover(): Promise<FeatureCapability>;
  readRegistration(account: string): Promise<RegistrationObservation[]>;
  buildRegistrationIntent(request: RegistrationRequest): Promise<TransactionIntent>;
  simulate(intent: TransactionIntent): Promise<SimulationResult>;
  observeConfirmation(signature: string): Promise<{ state: "confirmed" | "finalized" | "failed" | "unknown"; slot: number | null }>;
  verifyReceipt(receipt: { cluster: ClusterId; account: string; slot: number }): Promise<{ ok: boolean; detail: string }>;
}

function unsupported(cluster: ClusterId, operation: string): never {
  throw new QshiftError(
    "unsupported",
    `${operation} is not available: the recovery-key registry is not activated and verified on ${cluster} (capability manifest ${CAPABILITY_MANIFEST_VERSION}).`,
    { cluster, operation },
  );
}

/** The only registry adapter production code can obtain in this release. */
export class UnavailableRegistryAdapter implements RegistryAdapter {
  readonly id = "unavailable";
  readonly kind = "unavailable" as const;
  readonly cluster: ClusterId;
  constructor(cluster: ClusterId) {
    this.cluster = cluster;
  }
  async discover(): Promise<FeatureCapability> {
    return getCapability(this.cluster).features.recoveryKeyRegistry;
  }
  async readRegistration(_account: string): Promise<RegistrationObservation[]> {
    return unsupported(this.cluster, "readRegistration");
  }
  async buildRegistrationIntent(_request: RegistrationRequest): Promise<TransactionIntent> {
    return unsupported(this.cluster, "buildRegistrationIntent");
  }
  async simulate(_intent: TransactionIntent): Promise<SimulationResult> {
    return unsupported(this.cluster, "simulate");
  }
  async observeConfirmation(_signature: string): Promise<{ state: "confirmed" | "finalized" | "failed" | "unknown"; slot: number | null }> {
    return unsupported(this.cluster, "observeConfirmation");
  }
  async verifyReceipt(_receipt: { cluster: ClusterId; account: string; slot: number }): Promise<{ ok: boolean; detail: string }> {
    return unsupported(this.cluster, "verifyReceipt");
  }
}

/**
 * Production entry point. There is no code path here that returns a mock, and no
 * official adapter exists yet, so every cluster gets the unavailable adapter.
 */
export function registryAdapterFor(cluster: ClusterId): RegistryAdapter {
  const reg = getCapability(cluster).features.recoveryKeyRegistry;
  if (reg.enabled && reg.state === "activated-verified") {
    throw new QshiftError("unsupported", "the registry is marked activated but this build ships no official adapter");
  }
  return new UnavailableRegistryAdapter(cluster);
}

/**
 * Global write gate (kill switch). Hard-coded false in this release: no capability
 * manifest, flag or environment variable can turn writes on. Enabling it is a code
 * change that must go through docs/activation-checklist.md.
 */
export function writesEnabled(_cluster: ClusterId): boolean {
  return false;
}
