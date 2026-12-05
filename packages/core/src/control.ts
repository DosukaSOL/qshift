/**
 * Control paths, Blast Radius and Lab.
 *
 * Everything here is a pure function of evidence manifests that already exist.
 * It reads nothing from the network, changes nothing in the manifests it is
 * given, and cannot sign or send anything.
 *
 *  - controlPaths(): who can exercise which power over which account, and under
 *    what constraint (one signer, m-of-n, a program, or unresolved).
 *  - blastRadius(): the reverse question over a set of reports: what does this
 *    address control, alone or only as one member of a threshold?
 *  - evaluateScenario(): a hypothetical overlay ("what if these signers were
 *    compromised?"). Its output is marked simulated and never replaces the report.
 *
 * Only relationships read from account bytes become control paths. Holding a
 * token, sharing a transaction or being referenced by a pointer is not control.
 */
import type { ClusterId, DependencyEdge, EdgeType, EvidenceManifest, ParsedAccount } from "@qshift/schemas";
import { parseAccount } from "./parsers.ts";
import { QshiftError, isValidAddress } from "./primitives.ts";

export type Permission =
  | "can-mint"
  | "can-freeze"
  | "can-transfer-any-holder"
  | "can-spend-delegated"
  | "can-close-account"
  | "can-upgrade-program"
  | "can-write-buffer"
  | "can-update-metadata"
  | "can-configure-extension"
  | "can-stake"
  | "can-withdraw-stake"
  | "can-change-lockup"
  | "owns-account";

export const PERMISSION_TEXT: Record<Permission, string> = {
  "can-mint": "create new supply",
  "can-freeze": "freeze holders’ accounts",
  "can-transfer-any-holder": "move or burn any holder’s tokens",
  "can-spend-delegated": "spend an approved amount from this account",
  "can-close-account": "close this token account",
  "can-upgrade-program": "replace the program’s code",
  "can-write-buffer": "write this program buffer",
  "can-update-metadata": "change the token’s name, symbol and image link",
  "can-configure-extension": "change this token extension’s settings",
  "can-stake": "delegate or deactivate this stake",
  "can-withdraw-stake": "withdraw this stake",
  "can-change-lockup": "change this stake’s lockup",
  "owns-account": "move the tokens in this account",
};

const EDGE_PERMISSION: Partial<Record<EdgeType, Permission>> = {
  "mint-authority": "can-mint",
  "freeze-authority": "can-freeze",
  "token-owner": "owns-account",
  delegate: "can-spend-delegated",
  "close-authority": "can-close-account",
  "upgrade-authority": "can-upgrade-program",
  "buffer-authority": "can-write-buffer",
  "metadata-update-authority": "can-update-metadata",
  "stake-staker": "can-stake",
  "stake-withdrawer": "can-withdraw-stake",
  "stake-custodian": "can-change-lockup",
};

/** How the controller is allowed to act. Unknown predicates stay unknown. */
export type Constraint =
  | { kind: "single-signer" }
  | { kind: "threshold"; m: number; n: number; signers: string[] }
  | { kind: "program"; note: string }
  | { kind: "unresolved"; reason: string };

export interface ControlPath {
  /** Stable identity: cluster, account, edge type and field. */
  id: string;
  cluster: ClusterId;
  /** The account whose data names the controller. */
  asset: string;
  assetDescription: string;
  permission: Permission;
  role: string;
  controller: string;
  constraint: Constraint;
  /** Where the relationship was read. */
  evidence: { address: string; field: string };
  /** The report this path came from. */
  source: { target: string; digest: string; createdAt: string; slotMax: number | null };
}

function permissionOf(edge: DependencyEdge): Permission | null {
  if (edge.type === "extension-authority") return edge.field === "extension.PermanentDelegate" ? "can-transfer-any-holder" : "can-configure-extension";
  return EDGE_PERMISSION[edge.type] ?? null;
}

/** Control paths in one report. Deterministic: same manifest, same list, same order. */
export function controlPaths(manifest: EvidenceManifest): ControlPath[] {
  const report = manifest.report;
  const parsed = new Map<string, ParsedAccount>();
  for (const s of manifest.bundle.snapshots) parsed.set(s.address, parseAccount(s));
  const description = new Map(report.nodes.map((n) => [n.address, n.description]));
  const signersOf = new Map<string, string[]>();
  for (const e of report.edges) if (e.type === "multisig-signer") signersOf.set(e.from, [...(signersOf.get(e.from) ?? []), e.to]);

  const constraintFor = (controller: string): Constraint => {
    const p = parsed.get(controller);
    if (!p) return { kind: "unresolved", reason: "the controller’s account was not read in this scan" };
    switch (p.kind) {
      case "wallet":
        return { kind: "single-signer" };
      case "missing":
        return p.onCurve ? { kind: "single-signer" } : { kind: "program", note: "program-controlled address with no account; the controlling program is not identifiable from the address" };
      case "token-multisig":
        return { kind: "threshold", m: p.m, n: p.n, signers: [...(signersOf.get(controller) ?? p.signers)].sort() };
      case "off-curve-system":
        return { kind: "program", note: "program-controlled address; which program and under what rules is not established" };
      case "unknown":
        return { kind: "unresolved", reason: p.detail };
      default:
        return { kind: "unresolved", reason: `the controller is a ${p.kind} account; QSHIFT does not model how it authorizes` };
    }
  };

  const out: ControlPath[] = [];
  const seen = new Set<string>();
  for (const e of report.edges) {
    const permission = permissionOf(e);
    if (!permission || e.status !== "observed") continue;
    const id = `${report.cluster}:${e.from}:${e.type}:${e.field}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      cluster: report.cluster,
      asset: e.from,
      assetDescription: description.get(e.from) ?? "account",
      permission,
      role: e.role,
      controller: e.to,
      constraint: constraintFor(e.to),
      evidence: { address: e.from, field: e.field },
      source: { target: report.target, digest: manifest.digest.value, createdAt: manifest.createdAt, slotMax: manifest.bundle.slotMax },
    });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// --- Blast Radius ---------------------------------------------------------------------

export interface BlastRadius {
  address: string;
  cluster: ClusterId;
  /** Powers the address can exercise with its own signature. */
  alone: ControlPath[];
  /** Powers it shares as one member of a threshold. `alone` is true only for 1-of-n. */
  asMember: { path: ControlPath; m: number; n: number; sufficientAlone: boolean }[];
  /** Exactly what was searched. This is never the whole network. */
  corpus: { reports: number; targets: string[]; slotMin: number | null; slotMax: number | null; incompleteReports: number };
  limits: string[];
}

/**
 * What an address controls, across the given reports of ONE cluster. Paths are
 * deduplicated by identity, keeping the most recent observation. A member of an
 * m-of-n multisig with m > 1 is never reported as controlling the asset alone.
 */
export function blastRadius(manifests: EvidenceManifest[], address: string, cluster: ClusterId): BlastRadius {
  const corpus = manifests.filter((m) => m.report.cluster === cluster);
  const latest = new Map<string, ControlPath>();
  for (const m of corpus) {
    for (const p of controlPaths(m)) {
      const prev = latest.get(p.id);
      if (!prev || p.source.createdAt > prev.source.createdAt) latest.set(p.id, p);
    }
  }
  const alone: ControlPath[] = [];
  const asMember: BlastRadius["asMember"] = [];
  for (const p of [...latest.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (p.constraint.kind === "threshold") {
      if (p.constraint.signers.includes(address)) asMember.push({ path: p, m: p.constraint.m, n: p.constraint.n, sufficientAlone: p.constraint.m <= 1 });
    } else if (p.controller === address && p.constraint.kind === "single-signer") alone.push(p);
  }
  const slots = corpus.flatMap((m) => [m.bundle.slotMin, m.bundle.slotMax]).filter((s): s is number => typeof s === "number");
  return {
    address,
    cluster,
    alone,
    asMember,
    corpus: {
      reports: corpus.length,
      targets: [...new Set(corpus.map((m) => m.report.target))].sort(),
      slotMin: slots.length ? Math.min(...slots) : null,
      slotMax: slots.length ? Math.max(...slots) : null,
      incompleteReports: corpus.filter((m) => !m.report.coverage.complete).length,
    },
    limits: [
      "Only the reports listed here were searched. Anything this address controls elsewhere on Solana is not shown.",
      "Only powers read from SPL Token, Token-2022, loader, stake and Metaplex metadata accounts are modelled. Pools, governance and other programs are not.",
      "Holding a token is listed as owning that account, not as control of the token.",
    ],
  };
}

// --- Lab ------------------------------------------------------------------------------

export type Scenario =
  /** These addresses' signing keys are assumed to be in an attacker's hands. */
  | { kind: "signers-compromised"; signers: string[] }
  /** Every ordinary (Ed25519) signing key in the report is assumed compromised. A model, not a forecast. */
  | { kind: "classical-signatures-broken" }
  /** One role is assumed to have been given up. */
  | { kind: "role-revoked"; pathId: string }
  /** A multisig is assumed to require a different number of signers. */
  | { kind: "threshold-changed"; multisig: string; m: number };

export type Exercisable = "yes" | "no" | "unknown" | "removed";

export interface ScenarioResult {
  /** Always true. Nothing in this object is an observation. */
  simulated: true;
  scenario: Scenario;
  basedOn: { target: string; cluster: ClusterId; digest: string; createdAt: string };
  paths: { path: ControlPath; attackerCanExercise: Exercisable; reason: string }[];
  counts: Record<Exercisable, number>;
  residualUnknowns: string[];
  notes: string[];
}

/**
 * Applies a hypothetical to a report's control paths. The manifest is not modified
 * and the result must be shown apart from the observed report.
 */
export function evaluateScenario(manifest: EvidenceManifest, scenario: Scenario): ScenarioResult {
  const paths = controlPaths(manifest);
  const parsed = new Map<string, ParsedAccount>();
  for (const s of manifest.bundle.snapshots) parsed.set(s.address, parseAccount(s));
  const isOrdinarySigner = (address: string): boolean | null => {
    const p = parsed.get(address);
    if (!p) return null;
    return p.kind === "wallet" || (p.kind === "missing" && p.onCurve);
  };
  const compromised = (address: string): boolean | null => {
    if (scenario.kind === "signers-compromised") return scenario.signers.includes(address);
    if (scenario.kind === "classical-signatures-broken") return isOrdinarySigner(address);
    return false;
  };

  const result: ScenarioResult["paths"] = paths.map((path) => {
    if (scenario.kind === "role-revoked" && path.id === scenario.pathId) return { path, attackerCanExercise: "removed" as const, reason: "This role is assumed revoked in the scenario. On chain it still exists." };
    const c = path.constraint;
    if (c.kind === "single-signer") {
      const hit = compromised(path.controller);
      return hit ? { path, attackerCanExercise: "yes" as const, reason: "The single key that holds this role is assumed compromised." } : { path, attackerCanExercise: "no" as const, reason: "The key that holds this role is not part of the scenario." };
    }
    if (c.kind === "threshold") {
      const m = scenario.kind === "threshold-changed" && scenario.multisig === path.controller ? scenario.m : c.m;
      if (!Number.isInteger(m) || m < 1 || m > c.n) return { path, attackerCanExercise: "unknown" as const, reason: `A threshold of ${m} is not possible for ${c.n} signers.` };
      let have = 0;
      let unknown = 0;
      for (const s of c.signers) {
        const hit = compromised(s);
        if (hit === true) have++;
        else if (hit === null) unknown++;
      }
      if (have >= m) return { path, attackerCanExercise: "yes" as const, reason: `${have} of ${c.n} signers are assumed compromised and ${m} are required.` };
      if (have + unknown >= m) return { path, attackerCanExercise: "unknown" as const, reason: `${have} of ${c.n} signers are assumed compromised, ${m} are required, and ${unknown} signer(s) could not be classified.` };
      return { path, attackerCanExercise: "no" as const, reason: `${have} of ${c.n} signers are assumed compromised; ${m} are required.` };
    }
    if (c.kind === "program") return { path, attackerCanExercise: "unknown" as const, reason: "The role is held by a program-controlled address. What it takes to act through that program is not modelled." };
    return { path, attackerCanExercise: "unknown" as const, reason: `Not resolved: ${c.reason}.` };
  });

  const counts: Record<Exercisable, number> = { yes: 0, no: 0, unknown: 0, removed: 0 };
  for (const r of result) counts[r.attackerCanExercise]++;
  return {
    simulated: true,
    scenario,
    basedOn: { target: manifest.report.target, cluster: manifest.report.cluster, digest: manifest.digest.value, createdAt: manifest.createdAt },
    paths: result,
    counts,
    residualUnknowns: result.filter((r) => r.attackerCanExercise === "unknown").map((r) => `${r.path.role} on ${r.path.asset}: ${r.reason}`),
    notes: [
      "This is a what-if, not an observation and not a prediction. Nothing was changed or sent.",
      "It covers only the powers in this report. Coverage limits of the report apply here too.",
      ...(scenario.kind === "classical-signatures-broken" ? ["A multisig made of ordinary signing keys gives no protection in this scenario: every member key is assumed compromised.", "No computer that can do this exists today, and this page does not say when or whether one will."] : []),
    ],
  };
}

// --- Watch: comparing two observations -------------------------------------------------

/** The part of a control path worth keeping between visits. Small, and free of evidence bytes. */
export interface ControlSummary {
  id: string;
  asset: string;
  permission: Permission;
  role: string;
  controller: string;
  constraint: Constraint;
}

export interface ControlObservation {
  cluster: ClusterId;
  target: string;
  observedAt: string;
  slotMax: number | null;
  coverageComplete: boolean;
  paths: ControlSummary[];
}

export function observeControl(manifest: EvidenceManifest): ControlObservation {
  return {
    cluster: manifest.report.cluster,
    target: manifest.report.target,
    observedAt: manifest.createdAt,
    slotMax: manifest.bundle.slotMax,
    coverageComplete: manifest.report.coverage.complete,
    paths: controlPaths(manifest).map(({ id, asset, permission, role, controller, constraint }) => ({ id, asset, permission, role, controller, constraint })),
  };
}

export interface ControlChange {
  kind: "added" | "removed" | "changed";
  id: string;
  role: string;
  asset: string;
  permission: Permission;
  before: { controller: string; constraint: Constraint } | null;
  after: { controller: string; constraint: Constraint } | null;
}

export interface ControlDiff {
  comparable: boolean;
  /** Why the two observations cannot be compared, when they cannot. */
  reason: string | null;
  changes: ControlChange[];
  /** Things that limit what this comparison can see. */
  caveats: string[];
}

/**
 * Differences in who controls what between two observations of the same address.
 * A failed read is not an observation and must never be passed here as "after":
 * missing data is not a revocation.
 */
export function diffControl(before: ControlObservation, after: ControlObservation): ControlDiff {
  if (before.cluster !== after.cluster || before.target !== after.target) return { comparable: false, reason: "the two observations are of different addresses or networks", changes: [], caveats: [] };
  const same = (a: ControlSummary, b: ControlSummary) => a.controller === b.controller && JSON.stringify(a.constraint) === JSON.stringify(b.constraint);
  const prev = new Map(before.paths.map((p) => [p.id, p]));
  const next = new Map(after.paths.map((p) => [p.id, p]));
  const changes: ControlChange[] = [];
  const pick = (p: ControlSummary) => ({ controller: p.controller, constraint: p.constraint });
  for (const [id, p] of next) {
    const old = prev.get(id);
    if (!old) changes.push({ kind: "added", id, role: p.role, asset: p.asset, permission: p.permission, before: null, after: pick(p) });
    else if (!same(old, p)) changes.push({ kind: "changed", id, role: p.role, asset: p.asset, permission: p.permission, before: pick(old), after: pick(p) });
  }
  for (const [id, p] of prev) if (!next.has(id)) changes.push({ kind: "removed", id, role: p.role, asset: p.asset, permission: p.permission, before: pick(p), after: null });
  changes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const caveats: string[] = [];
  if (!before.coverageComplete || !after.coverageComplete) caveats.push("One of the two reads was incomplete. A power that appears or disappears may only have moved in or out of what could be read.");
  if (before.slotMax !== null && after.slotMax !== null && after.slotMax < before.slotMax) caveats.push("The newer read is from an earlier slot than the saved one (a different or lagging data provider).");
  caveats.push("Only who holds each power is compared. Balances, supply and trading are not.");
  return { comparable: true, reason: null, changes, caveats };
}

/** Validates an untrusted scenario (API or CLI input). Bounded; rejects anything else. */
export function parseScenario(input: unknown): Scenario {
  const bad = (why: string) => new QshiftError("invalid-input", `scenario: ${why}`);
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw bad("must be an object");
  const o = input as Record<string, unknown>;
  switch (o.kind) {
    case "classical-signatures-broken":
      return { kind: "classical-signatures-broken" };
    case "signers-compromised": {
      if (!Array.isArray(o.signers) || o.signers.length < 1 || o.signers.length > 32 || !o.signers.every(isValidAddress)) throw bad("signers must be 1 to 32 addresses");
      return { kind: "signers-compromised", signers: [...new Set(o.signers as string[])] };
    }
    case "role-revoked":
      if (typeof o.pathId !== "string" || o.pathId.length < 1 || o.pathId.length > 300) throw bad("pathId must be a control path id");
      return { kind: "role-revoked", pathId: o.pathId };
    case "threshold-changed":
      if (!isValidAddress(o.multisig) || typeof o.m !== "number" || !Number.isInteger(o.m) || o.m < 1 || o.m > 11) throw bad("multisig must be an address and m an integer from 1 to 11");
      return { kind: "threshold-changed", multisig: o.multisig, m: o.m };
    default:
      throw bad("kind must be one of classical-signatures-broken, signers-compromised, role-revoked, threshold-changed");
  }
}
