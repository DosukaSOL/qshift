/**
 * @qshift/schemas — versioned contracts shared by the engine, API, SDK, CLI and UI.
 *
 * Conventions that matter for reproducibility:
 *  - u64 values (lamports, token amounts, supply) are decimal strings, never JS numbers.
 *  - Numbers that do appear are safe integers (slots, counts, versions).
 *  - Timestamps are ISO-8601 strings in UTC.
 */

export const SCHEMA_VERSION = "qshift.manifest/1" as const;
export const ENGINE_NAME = "qshift-core" as const;
export const ENGINE_VERSION = "0.2.0" as const;

export const CLUSTERS = ["mainnet-beta", "devnet", "testnet", "localnet"] as const;
export type ClusterId = (typeof CLUSTERS)[number];
export type Commitment = "finalized" | "confirmed";

/** Typed error codes. Every failure surfaced by QSHIFT carries exactly one of these. */
export const ERROR_CODES = [
  "invalid-input",
  "unsupported",
  "unavailable",
  "stale",
  "malformed",
  "not-found",
  "authorization",
  "partial-coverage",
  "cluster-mismatch",
  "rate-limited",
  "too-large",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * Primary labels. These are the only cryptographic-status words the product uses.
 * "pq-authorization-verified" and "recovery-registered" can only be produced when the
 * capability manifest for the cluster says the corresponding native feature is
 * activated and verified. As of ruleset 2026.12.0 no cluster qualifies.
 */
export const LABELS = [
  "classical-authorization-observed",
  "recovery-registered",
  "pq-authorization-verified",
  "unknown",
  "not-applicable",
  "mixed-dependencies",
] as const;
export type Label = (typeof LABELS)[number];

export const LABEL_TEXT: Record<Label, string> = {
  "classical-authorization-observed": "Classical authorization observed",
  "recovery-registered": "Recovery registered",
  "pq-authorization-verified": "PQ authorization verified",
  unknown: "Unknown",
  "not-applicable": "Not applicable",
  "mixed-dependencies": "Mixed dependencies",
};

export type Severity = "info" | "notice" | "attention" | "high";
export type Dimension = "cryptographic-transition" | "admin-control" | "coverage";

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export interface AccountSnapshot {
  cluster: ClusterId;
  genesisHash: string;
  address: string;
  /** false when the RPC reported no account at this address. */
  exists: boolean;
  owner: string | null;
  executable: boolean;
  lamports: string;
  /** Retrieved bytes, base64. May be a prefix of the account (see dataTruncated). */
  dataBase64: string;
  /** Full on-chain data length as reported by the provider. */
  dataLength: number;
  /** true when only a prefix was retrieved because of the per-account byte bound. */
  dataTruncated: boolean;
  /** SHA-256 (hex) of the retrieved bytes, not of the full account when truncated. */
  dataSha256: string;
  /** Context slot of the RPC response this account came from. */
  slot: number;
  commitment: Commitment;
  retrievedAt: string;
}

export interface RpcCallRecord {
  method: string;
  ok: boolean;
  slot: number | null;
  /** Number of addresses requested, when applicable. */
  count: number;
  errorCode: ErrorCode | null;
  errorMessage: string | null;
}

export interface ScanBounds {
  maxDepth: number;
  maxNodes: number;
  maxAccountBytes: number;
  maxTotalBytes: number;
  maxInventoryAccounts: number;
}

export interface DerivedAddress {
  kind: "metaplex-metadata";
  for: string;
  address: string;
  bump: number;
}

export interface UnfetchedAddress {
  address: string;
  reason: "depth-bound" | "node-bound" | "byte-bound" | "provider-failure";
}

/**
 * Everything acquired from the network for one scan. This is the complete input to
 * the deterministic evaluation step; replaying it must reproduce the same findings.
 */
export interface SnapshotBundle {
  cluster: ClusterId;
  genesisHash: string;
  target: string;
  commitment: Commitment;
  bounds: ScanBounds;
  snapshots: AccountSnapshot[];
  derived: DerivedAddress[];
  unfetched: UnfetchedAddress[];
  /** Addresses of token accounts found by owner-inventory queries (wallet targets). */
  inventoryTokenAccounts: string[];
  inventoryStakeAccounts: string[];
  inventoryTruncated: boolean;
  rpcCalls: RpcCallRecord[];
  /** Slot range across all calls. A multi-call scan is NOT an atomic snapshot. */
  slotMin: number | null;
  slotMax: number | null;
  acquiredAt: string;
}

// ---------------------------------------------------------------------------
// Parsed accounts
// ---------------------------------------------------------------------------

export type TokenProgramName = "spl-token" | "token-2022";

export interface ExtensionAuthority {
  role: string;
  address: string | null;
}

export interface TokenExtension {
  type: number;
  name: string;
  /** false when QSHIFT has no decoder for this extension: treat as unknown. */
  supported: boolean;
  malformed: boolean;
  authorities: ExtensionAuthority[];
  details: Record<string, string | number | boolean | null>;
}

export type ParsedAccount =
  | {
      kind: "mint";
      program: TokenProgramName;
      initialized: boolean;
      mintAuthority: string | null;
      freezeAuthority: string | null;
      supply: string;
      decimals: number;
      extensions: TokenExtension[];
      extensionsTruncated: boolean;
    }
  | {
      kind: "token-account";
      program: TokenProgramName;
      mint: string;
      owner: string;
      amount: string;
      delegate: string | null;
      delegatedAmount: string;
      state: "uninitialized" | "initialized" | "frozen";
      isNative: boolean;
      closeAuthority: string | null;
      extensions: TokenExtension[];
      extensionsTruncated: boolean;
    }
  | { kind: "token-multisig"; program: TokenProgramName; m: number; n: number; signers: string[] }
  | { kind: "program"; loader: "upgradeable"; programData: string }
  | { kind: "program"; loader: "bpf-loader-2" | "bpf-loader-1" | "native"; programData: null }
  | { kind: "program-data"; lastDeploySlot: string; upgradeAuthority: string | null }
  | { kind: "program-buffer"; authority: string | null }
  | {
      kind: "stake";
      state: "initialized" | "delegated";
      staker: string;
      withdrawer: string;
      lockupCustodian: string;
      lockupEpoch: string;
      lockupUnixTimestamp: string;
    }
  | {
      kind: "metaplex-metadata";
      updateAuthority: string;
      mint: string;
      name: string;
      symbol: string;
      uri: string;
      isMutable: boolean | null;
    }
  /** System-owned, on-curve address: can be authorized by an Ed25519 signature. */
  | { kind: "wallet" }
  /** System-owned, off-curve address: no private key exists; a program controls it. */
  | { kind: "off-curve-system" }
  | { kind: "missing"; onCurve: boolean }
  | {
      kind: "unknown";
      reason: "unsupported-owner" | "unsupported-loader" | "malformed" | "uninitialized";
      detail: string;
    };

export type AssetKind = ParsedAccount["kind"];

// ---------------------------------------------------------------------------
// Graph, findings, coverage
// ---------------------------------------------------------------------------

export type EdgeType =
  | "mint-authority"
  | "freeze-authority"
  | "token-owner"
  | "token-mint"
  | "delegate"
  | "close-authority"
  | "multisig-signer"
  | "program-data"
  | "upgrade-authority"
  | "buffer-authority"
  | "extension-authority"
  | "transfer-hook-program"
  | "metadata-pointer"
  | "metaplex-metadata"
  | "metadata-update-authority"
  | "stake-staker"
  | "stake-withdrawer"
  | "stake-custodian";

export interface DependencyEdge {
  from: string;
  to: string;
  type: EdgeType;
  /** Human label for the role, e.g. "permanent delegate". */
  role: string;
  /**
   * observed: read directly from account bytes at `from`.
   * inferred / declared are reserved; ruleset 2026.12.0 emits only observed edges.
   */
  status: "observed" | "inferred" | "declared";
  /** Field in the source account the edge was read from. */
  field: string;
}

export interface EvidenceRef {
  address: string;
  field: string;
  value: string;
  slot: number | null;
  dataSha256: string | null;
}

export interface Finding {
  /** Stable within a report: `${ruleId}:${subject}:${discriminator}`. */
  id: string;
  ruleId: string;
  ruleVersion: number;
  dimension: Dimension;
  severity: Severity;
  state: Label;
  subject: string;
  title: string;
  rationale: string;
  prerequisites: string[];
  remediation: string;
  limits: string[];
  evidence: EvidenceRef[];
  /** Addresses from the scan target to the subject, inclusive. */
  dependencyPath: string[];
}

export interface Coverage {
  complete: boolean;
  nodesFetched: number;
  nodesUnfetched: number;
  unsupportedParsers: { address: string; owner: string | null; detail: string }[];
  truncatedAccounts: string[];
  providerFailures: { method: string; errorCode: ErrorCode | null; message: string | null }[];
  slotMin: number | null;
  slotMax: number | null;
  slotDrift: number | null;
  notes: string[];
}

export interface InventoryTokenAccount {
  address: string;
  program: TokenProgramName;
  mint: string;
  amount: string;
  delegate: string | null;
  delegatedAmount: string;
  closeAuthority: string | null;
  state: "uninitialized" | "initialized" | "frozen";
}

export interface Inventory {
  lamports: string;
  tokenAccounts: InventoryTokenAccount[];
  stakeAccounts: { address: string; staker: string; withdrawer: string; lamports: string }[];
  truncated: boolean;
  limits: string[];
}

export interface GraphNode {
  address: string;
  kind: AssetKind | "not-retrieved";
  /** Short human description, e.g. "Token-2022 mint". */
  description: string;
  owner: string | null;
  ownerLabel: string | null;
  depth: number | null;
}

export interface ScanReport {
  engine: { name: string; version: string; ruleset: string };
  cluster: ClusterId;
  genesisHash: string;
  target: string;
  targetKind: AssetKind | "not-retrieved";
  targetDescription: string;
  summary: { label: Label; text: string; labelCounts: Partial<Record<Label, number>> };
  nodes: GraphNode[];
  edges: DependencyEdge[];
  findings: Finding[];
  coverage: Coverage;
  inventory: Inventory | null;
  ruleVersions: Record<string, number>;
  capabilityManifestVersion: string;
}

// ---------------------------------------------------------------------------
// Capabilities
// ---------------------------------------------------------------------------

/**
 * Maturity of a protocol feature on one cluster. These are deliberately different
 * states: a proposal is not a test deployment, and neither is an activated feature.
 */
export type FeatureState =
  | "activated-verified"
  | "specified"
  | "proposal"
  | "experimental"
  | "announced"
  | "design-published"
  | "unknown";

export interface FeatureCapability {
  state: FeatureState;
  /** QSHIFT only enables behaviour for a feature when this is true. Default false. */
  enabled: boolean;
  summary: string;
  sourceIds: string[];
}

export interface ClusterCapability {
  manifestVersion: string;
  cluster: ClusterId;
  /** Date the sources were last checked by a maintainer. */
  sourcesVerifiedAt: string;
  /** Slot at which on-chain activation was last observed; null = not observed. */
  observedSlot: number | null;
  transactionSignatureSchemes: string[];
  features: {
    recoveryKeyRegistry: FeatureCapability;
    pqSpendAuthorization: FeatureCapability;
    ed25519Pokos: FeatureCapability;
    transactionV1: FeatureCapability;
    keccakP1600Syscall: FeatureCapability;
    quantumglowConsensus: FeatureCapability;
  };
  candidateSchemes: { name: string; family: string; publicKeyBytes: number; signatureBytes: number }[];
  walletCompatibility: FeatureCapability;
}

// ---------------------------------------------------------------------------
// Evidence manifest
// ---------------------------------------------------------------------------

export interface EvidenceManifest {
  schema: typeof SCHEMA_VERSION;
  createdAt: string;
  bundle: SnapshotBundle;
  capability: ClusterCapability;
  report: ScanReport;
  digest: {
    algorithm: "sha-256";
    canonicalization: "RFC8785-integers-only";
    /** Hex SHA-256 over the canonical form of this manifest with `digest` removed. */
    value: string;
  };
}

export type CheckStatus = "pass" | "fail" | "warn" | "skipped";

export interface VerificationCheck {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
}

/**
 * reproduced: intact, replayed identically by this engine, capability manifest known.
 * integrity-only: intact and replayed, but capability provenance was not checked.
 * inconclusive: intact, but something prevents a verdict (other engine version, unknown
 *   capability manifest, timestamp in the future).
 * failed: modified, malformed, or the evidence does not produce the report.
 */
export type VerificationOutcome = "reproduced" | "integrity-only" | "inconclusive" | "failed";

export interface VerificationResult {
  /** true only when outcome is "reproduced". Nothing weaker may be shown as verified. */
  ok: boolean;
  outcome: VerificationOutcome;
  mode: "local-replay";
  checks: VerificationCheck[];
  digest: string | null;
  stale: boolean;
  ageSeconds: number | null;
}

export interface LiveDiff {
  mode: "fresh-rpc-comparison";
  comparedAt: string;
  changedAccounts: { address: string; before: string | null; after: string | null }[];
  findingsAdded: { id: string; title: string }[];
  findingsRemoved: { id: string; title: string }[];
  findingsChanged: { id: string; title: string }[];
  identical: boolean;
  notes: string[];
}

// ---------------------------------------------------------------------------
// Migration planning (read-only) and registry adapter contract
// ---------------------------------------------------------------------------

export type StepState =
  | "planned"
  | "awaiting-approval"
  | "signed"
  | "submitted"
  | "confirmed"
  | "finalized"
  | "failed"
  | "expired"
  | "unknown"
  | "blocked-by-capability";

export interface MigrationStep {
  id: string;
  category: "classical-hygiene" | "preparation" | "pq-migration";
  audience: "owner" | "project-operator" | "custodian";
  subject: string | null;
  title: string;
  detail: string;
  state: StepState;
  /** Why the step cannot be executed in QSHIFT today, when blocked. */
  blockedBy: string | null;
  dependsOn: string[];
}

export interface AuthorityMatrixRow {
  account: string;
  accountKind: string;
  role: string;
  holder: string | null;
  holderKind: string;
  label: Label;
}

export interface MigrationPlan {
  schema: "qshift.plan/1";
  cluster: ClusterId;
  target: string;
  createdFromReportDigest: string | null;
  capabilityManifestVersion: string;
  /** Always true in this release: the plan never contains executable transactions. */
  readOnly: true;
  matrix: AuthorityMatrixRow[];
  steps: MigrationStep[];
  notes: string[];
}

/** A fully decoded, allowlisted description of a transaction QSHIFT would ask a wallet to sign. */
export interface TransactionIntent {
  cluster: ClusterId;
  programIds: string[];
  writableAccounts: string[];
  feePayer: string;
  humanReadableEffects: string[];
  estimatedFeeLamports: string | null;
}

export interface RegistrationObservation {
  cluster: ClusterId;
  account: string;
  scheme: string;
  slot: number;
  commitment: Commitment;
}

export interface PulseMetric {
  id: string;
  title: string;
  /** null value + a state other than "available" means: do not render a number. */
  value: number | null;
  state: "available" | "not-available" | "stale" | "unknown-denominator";
  denominator: string | null;
  asOf: string | null;
  sourceIds: string[];
  note: string;
}
