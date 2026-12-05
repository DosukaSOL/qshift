/**
 * @qshift/tx-planner — planning only. This package handles no secrets, builds no
 * transactions and signs nothing. It turns a scan report into a read-only migration
 * plan, and validates a token launch configuration into a plain-language dry run.
 */
import {
  type AuthorityMatrixRow,
  type ClusterCapability,
  type EvidenceManifest,
  type Label,
  type MigrationPlan,
  type MigrationStep,
} from "@qshift/schemas";
import { QshiftError, isValidAddress } from "@qshift/core";

const STRUCTURAL = new Set(["token-mint", "program-data", "transfer-hook-program", "metadata-pointer", "metaplex-metadata"]);

export interface PlanOptions {
  /**
   * What the user says about how their keys were created. Recorded as an unverified
   * statement; it is never inferred from an address and never changes a label.
   */
  statedKeyOrigin?: "seed-phrase" | "imported-without-seed" | "hardware" | "custodial" | "unsure";
}

export function buildMigrationPlan(manifest: EvidenceManifest, capability: ClusterCapability, opts: PlanOptions = {}): MigrationPlan {
  const { report } = manifest;
  if (capability.cluster !== report.cluster) throw new QshiftError("cluster-mismatch", "capability manifest is for a different cluster");
  const kindOf = new Map(report.nodes.map((n) => [n.address, n.description]));
  const labelOf = new Map<string, Label>();
  for (const f of report.findings) {
    if (f.dimension === "cryptographic-transition" && f.ruleId !== "QS-REG-001") labelOf.set(`${f.subject}|${f.id.split(":").slice(2).join(":")}`, f.state);
  }

  const matrix: AuthorityMatrixRow[] = report.edges
    .filter((e) => !STRUCTURAL.has(e.type))
    .map((e) => ({
      account: e.from,
      accountKind: kindOf.get(e.from) ?? "Unknown",
      role: e.role,
      holder: e.to,
      holderKind: kindOf.get(e.to) ?? "Not retrieved",
      label: labelOf.get(`${e.to}|${e.from}:${e.role}`) ?? "unknown",
    }));

  const registry = capability.features.recoveryKeyRegistry;
  const registryReady = registry.enabled && registry.state === "activated-verified";
  const blocked = `Recovery-key registry is "${registry.state}" on ${capability.cluster} (capability manifest ${capability.manifestVersion}).`;
  const steps: MigrationStep[] = [];
  const step = (s: Omit<MigrationStep, "blockedBy" | "dependsOn"> & Partial<Pick<MigrationStep, "blockedBy" | "dependsOn">>) =>
    steps.push({ blockedBy: null, dependsOn: [], ...s });

  // 1. Optional classical hygiene — useful today, explicitly not PQ migration.
  for (const f of report.findings) {
    if (f.ruleId === "QS-ACC-001") {
      step({ id: `hygiene:${f.subject}:delegate`, category: "classical-hygiene", audience: "owner", subject: f.subject, title: "Review the delegated allowance on this token account", detail: `${f.rationale} Revoke it from your wallet if you no longer need it. Optional; not a post-quantum step.`, state: "planned" });
    }
    if (f.ruleId === "QS-TOK-001" || f.ruleId === "QS-TOK-003" || f.ruleId === "QS-PRG-001" || f.ruleId === "QS-T22-001") {
      step({ id: `hygiene:${f.subject}:${f.ruleId}`, category: "classical-hygiene", audience: "project-operator", subject: f.subject, title: `Decide whether this role is still needed: ${f.title.toLowerCase()}`, detail: "If the business needs the role, document who holds it and how it is protected. If not, the holder can remove it — irreversibly. QSHIFT does not recommend renouncing authorities blindly.", state: "planned" });
    }
  }

  // 2. Preparation that needs no protocol feature.
  const holders = [...new Set(matrix.filter((r) => r.label === "classical-authorization-observed").map((r) => r.holder!))].sort();
  step({ id: "prep:inventory", category: "preparation", audience: "owner", subject: null, title: "Confirm the inventory of signing addresses", detail: holders.length ? `Signature-authorized addresses in this graph: ${holders.join(", ")}. Confirm which ones you control. QSHIFT records public keys; it does not know who controls them.` : "No signature-authorized role holders were found in this graph.", state: "planned" });
  step({ id: "prep:key-origin", category: "preparation", audience: "owner", subject: null, title: "Note how each key was created", detail: `The announced ownership proof (Ed25519-PoKoS) addresses keys derived from a seed; the path for keys imported without a seed has not been specified. Your statement: ${opts.statedKeyOrigin ?? "not provided"} (unverified; an address reveals nothing about key origin). Never type a seed phrase into this site or any chat.`, state: "planned" });
  step({ id: "prep:custody-policy", category: "preparation", audience: "custodian", subject: null, title: "Prepare a custody policy for recovery keys", detail: "Decide where recovery keys would be generated and backed up (a reviewed wallet or isolated signer, never a website or server), and who approves registration for managed accounts.", state: "planned" });

  // 3. PQ migration proper — one step per role holder, blocked until the registry is real.
  //    Order: holders first, then the roles that depend on them.
  for (const holder of holders) {
    step({
      id: `pq:register:${holder}`,
      category: "pq-migration",
      audience: "owner",
      subject: holder,
      title: "Register a recovery key for this address",
      detail: "Would be built, simulated and shown for explicit approval in your own wallet, one account at a time. No transaction can be built today because no registry interface has been published.",
      state: registryReady ? "planned" : "blocked-by-capability",
      blockedBy: registryReady ? null : blocked,
      dependsOn: ["prep:inventory", "prep:key-origin"],
    });
  }
  for (const row of matrix.filter((r) => r.label !== "classical-authorization-observed")) {
    step({
      id: `pq:resolve:${row.account}:${row.role}`,
      category: "pq-migration",
      audience: "project-operator",
      subject: row.holder,
      title: `Resolve who authorizes the ${row.role}`,
      detail: `The ${row.role} of ${row.account} is held by ${row.holder} (${row.holderKind}). Identify the controlling program and its signers, then plan each signer separately.`,
      state: "planned",
    });
  }

  return {
    schema: "qshift.plan/1",
    cluster: report.cluster,
    target: report.target,
    createdFromReportDigest: manifest.digest.value,
    capabilityManifestVersion: capability.manifestVersion,
    readOnly: true,
    matrix,
    steps,
    notes: [
      "This plan is read-only. It contains no transactions and QSHIFT will not ask you to sign anything.",
      "Nothing here asks you to move funds. The Solana Foundation's 3 December 2026 post says asset owners need to take no action today.",
      "Classical hygiene steps are optional good practice. They are not post-quantum migration and do not change any label.",
      "A registered recovery key, once available, does not by itself switch ordinary signing to a post-quantum scheme.",
    ],
  };
}

// --- Launch configuration validator ---------------------------------------------------

export interface LaunchConfig {
  cluster: string;
  program: "spl-token" | "token-2022";
  decimals: number;
  /** Initial supply in whole tokens, as a decimal string. */
  initialSupply: string;
  mintAuthority: string;
  freezeAuthority: string | null;
  revokeMintAuthorityAfterMint: boolean;
  revokeFreezeAuthority: boolean;
  /** Token-2022 only. */
  permanentDelegate?: string | null;
  transferFeeBasisPoints?: number | null;
  /** Each irreversible action must be acknowledged by name. */
  acknowledgeIrreversible?: string[];
  acknowledgePermanentDelegate?: boolean;
  declaredRoles?: { label: string; address: string }[];
}

export interface LaunchIssue {
  level: "error" | "warning";
  field: string;
  message: string;
}

export interface LaunchDryRun {
  valid: boolean;
  /** false in this release for every cluster: QSHIFT builds no launch transactions. */
  executable: false;
  executableReason: string;
  issues: LaunchIssue[];
  steps: { order: number; action: string; irreversible: boolean }[];
  baseUnits: string | null;
  disclosures: string[];
}

const U64_MAX = (1n << 64n) - 1n;

export function validateLaunchConfig(input: unknown): LaunchDryRun {
  const issues: LaunchIssue[] = [];
  const err = (field: string, message: string) => issues.push({ level: "error", field, message });
  const warn = (field: string, message: string) => issues.push({ level: "warning", field, message });
  const c = (typeof input === "object" && input !== null ? input : {}) as Partial<LaunchConfig>;
  const ack = new Set(Array.isArray(c.acknowledgeIrreversible) ? c.acknowledgeIrreversible.filter((x) => typeof x === "string") : []);

  if (c.cluster !== "devnet" && c.cluster !== "testnet" && c.cluster !== "localnet" && c.cluster !== "mainnet-beta") err("cluster", "Choose mainnet-beta, devnet, testnet or localnet.");
  if (c.program !== "spl-token" && c.program !== "token-2022") err("program", "Choose spl-token or token-2022.");
  if (typeof c.decimals !== "number" || !Number.isInteger(c.decimals) || c.decimals < 0 || c.decimals > 18) err("decimals", "Decimals must be a whole number from 0 to 18.");
  else if (c.decimals > 9) warn("decimals", "More than 9 decimals is unusual on Solana and limits the maximum supply.");

  let baseUnits: string | null = null;
  if (typeof c.initialSupply !== "string" || !/^(0|[1-9][0-9]{0,29})$/.test(c.initialSupply)) {
    err("initialSupply", "Initial supply must be a whole number of tokens written as digits, without separators.");
  } else if (typeof c.decimals === "number" && Number.isInteger(c.decimals) && c.decimals >= 0 && c.decimals <= 18) {
    const units = BigInt(c.initialSupply) * 10n ** BigInt(c.decimals);
    if (units > U64_MAX) err("initialSupply", `Supply × 10^decimals is ${units}, which exceeds the u64 maximum the token program can hold.`);
    else {
      baseUnits = units.toString();
      if (units === 0n) warn("initialSupply", "Initial supply is zero.");
    }
  }

  if (!isValidAddress(c.mintAuthority)) err("mintAuthority", "Mint authority must be a valid Solana address.");
  if (c.freezeAuthority !== null && c.freezeAuthority !== undefined && !isValidAddress(c.freezeAuthority)) err("freezeAuthority", "Freeze authority must be a valid Solana address or empty.");

  if (typeof c.revokeMintAuthorityAfterMint !== "boolean") err("revokeMintAuthorityAfterMint", "State whether the mint authority is revoked after the initial mint.");
  if (c.revokeMintAuthorityAfterMint === true && !ack.has("revoke-mint-authority")) err("acknowledgeIrreversible", 'Revoking the mint authority is irreversible. Acknowledge it by name: "revoke-mint-authority".');
  if (typeof c.revokeFreezeAuthority !== "boolean") err("revokeFreezeAuthority", "State whether the freeze authority is revoked.");
  if (c.revokeFreezeAuthority === true) {
    if (!c.freezeAuthority) err("revokeFreezeAuthority", "There is no freeze authority to revoke.");
    if (!ack.has("revoke-freeze-authority")) err("acknowledgeIrreversible", 'Revoking the freeze authority is irreversible. Acknowledge it by name: "revoke-freeze-authority".');
  }
  if (c.revokeMintAuthorityAfterMint === false) warn("revokeMintAuthorityAfterMint", "The mint authority stays active: supply can be increased later. Disclose who holds it.");
  if (c.freezeAuthority && c.revokeFreezeAuthority === false) warn("freezeAuthority", "A freeze authority stays active: holder accounts can be frozen. Disclose who holds it and why.");

  if (c.permanentDelegate) {
    if (c.program !== "token-2022") err("permanentDelegate", "A permanent delegate exists only in Token-2022.");
    if (!isValidAddress(c.permanentDelegate)) err("permanentDelegate", "Permanent delegate must be a valid Solana address.");
    if (c.acknowledgePermanentDelegate !== true) err("acknowledgePermanentDelegate", "A permanent delegate can move or burn every holder's tokens and can never be removed by holders. It is off by default; acknowledge it explicitly to include it.");
    else warn("permanentDelegate", "A permanent delegate will be visible to every scanner as a high-severity admin control.");
  }
  if (c.transferFeeBasisPoints !== null && c.transferFeeBasisPoints !== undefined) {
    if (c.program !== "token-2022") err("transferFeeBasisPoints", "Transfer fees exist only in Token-2022.");
    if (!Number.isInteger(c.transferFeeBasisPoints) || c.transferFeeBasisPoints < 0 || c.transferFeeBasisPoints > 10000) err("transferFeeBasisPoints", "Transfer fee must be a whole number of basis points from 0 to 10000.");
  }
  const roles = Array.isArray(c.declaredRoles) ? c.declaredRoles.slice(0, 32) : [];
  roles.forEach((r, i) => {
    if (!r || typeof r.label !== "string" || r.label.length === 0 || r.label.length > 64 || !isValidAddress(r.address)) err(`declaredRoles[${i}]`, "Each declared role needs a label (1–64 characters) and a valid address.");
  });

  const valid = !issues.some((i) => i.level === "error");
  const steps: LaunchDryRun["steps"] = [];
  if (valid) {
    let n = 1;
    const add = (action: string, irreversible = false) => steps.push({ order: n++, action, irreversible });
    add(`Create a ${c.program === "token-2022" ? "Token-2022" : "SPL Token"} mint with ${c.decimals} decimals. Decimals can never be changed.`, true);
    if (c.permanentDelegate) add(`Set permanent delegate ${c.permanentDelegate}. This can never be removed by holders.`, true);
    if (c.transferFeeBasisPoints) add(`Configure a transfer fee of ${c.transferFeeBasisPoints} basis points.`);
    add(`Set mint authority to ${c.mintAuthority}${c.freezeAuthority ? ` and freeze authority to ${c.freezeAuthority}` : " with no freeze authority"}.`);
    add(`Mint ${c.initialSupply} tokens (${baseUnits} base units) to a token account you choose.`);
    if (c.revokeMintAuthorityAfterMint) add("Revoke the mint authority. No more tokens can ever be minted.", true);
    if (c.revokeFreezeAuthority) add("Revoke the freeze authority. Accounts can never be frozen.", true);
    add("Scan the new mint with QSHIFT and compare the report with this plan.");
  }
  return {
    valid,
    executable: false,
    executableReason:
      "QSHIFT does not build or send launch transactions in this release. Transaction building is gated behind devnet rehearsal and an independent security review; mainnet launch paths are disabled.",
    issues,
    steps,
    baseUnits,
    disclosures: [
      "Declared roles are shown as declared, not verified: QSHIFT has no evidence of who controls an address.",
      "QSHIFT does not guarantee investment quality, regulatory compliance or the absence of rug risk.",
      "Revoking authorities removes admin roles; it is not post-quantum protection.",
      "QSHIFT charges no fee for this validator and adds no referral redirects.",
    ],
  };
}
