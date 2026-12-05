/**
 * Deterministic evaluation: SnapshotBundle + ClusterCapability -> ScanReport.
 * Pure and synchronous. No network, no clock, no randomness; identical inputs give
 * byte-identical canonical output. This is the function a third party replays.
 */
import {
  ENGINE_NAME,
  ENGINE_VERSION,
  LABEL_TEXT,
  type AccountSnapshot,
  type ClusterCapability,
  type Coverage,
  type DependencyEdge,
  type EdgeType,
  type GraphNode,
  type Inventory,
  type Label,
  type ParsedAccount,
  type ScanReport,
  type SnapshotBundle,
} from "@qshift/schemas";
import { RULESET_VERSION, ruleVersions, runRules, type RuleNode } from "@qshift/rules";
import { PROGRAM_IDS, describeParsed, parseAccount, programLabel } from "./parsers.ts";
import { QshiftError } from "./primitives.ts";

const ZERO_KEY = PROGRAM_IDS.system;

/** Directed edges read from one parsed account. All are "observed" from account bytes. */
export function edgesOf(address: string, p: ParsedAccount): DependencyEdge[] {
  const out: DependencyEdge[] = [];
  const add = (to: string | null, type: EdgeType, role: string, field: string) => {
    if (to === null || to === ZERO_KEY || to === address) return;
    out.push({ from: address, to, type, role, status: "observed", field });
  };
  switch (p.kind) {
    case "mint":
      add(p.mintAuthority, "mint-authority", "mint authority", "mint.mintAuthority");
      add(p.freezeAuthority, "freeze-authority", "freeze authority", "mint.freezeAuthority");
      break;
    case "token-account":
      add(p.mint, "token-mint", "mint", "account.mint");
      add(p.owner, "token-owner", "token account owner", "account.owner");
      if (p.delegatedAmount !== "0") add(p.delegate, "delegate", "delegate", "account.delegate");
      if (p.closeAuthority !== p.owner) add(p.closeAuthority, "close-authority", "close authority", "account.closeAuthority");
      break;
    case "token-multisig":
      p.signers.forEach((s, i) => add(s, "multisig-signer", `multisig signer ${i + 1} of ${p.n}`, `multisig.signers[${i}]`));
      break;
    case "program":
      if (p.loader === "upgradeable") add(p.programData, "program-data", "program data account", "program.programData");
      break;
    case "program-data":
      add(p.upgradeAuthority, "upgrade-authority", "upgrade authority", "programData.upgradeAuthority");
      break;
    case "program-buffer":
      add(p.authority, "buffer-authority", "buffer authority", "buffer.authority");
      break;
    case "stake":
      add(p.staker, "stake-staker", "stake authority (staker)", "stake.meta.authorized.staker");
      add(p.withdrawer, "stake-withdrawer", "stake authority (withdrawer)", "stake.meta.authorized.withdrawer");
      add(p.lockupCustodian, "stake-custodian", "lockup custodian", "stake.meta.lockup.custodian");
      break;
    case "metaplex-metadata":
      add(p.updateAuthority, "metadata-update-authority", "Metaplex metadata update authority", "metadata.updateAuthority");
      break;
    default:
      break;
  }
  if (p.kind === "mint" || p.kind === "token-account") {
    for (const ext of p.extensions) {
      if (!ext.supported || ext.malformed) continue;
      for (const a of ext.authorities) add(a.address, "extension-authority", a.role, `extension.${ext.name}`);
      if (ext.type === 14 && typeof ext.details.hookProgram === "string") {
        add(ext.details.hookProgram, "transfer-hook-program", "transfer hook program", "extension.TransferHook.programId");
      }
      if (ext.type === 18 && typeof ext.details.metadataAddress === "string") {
        add(ext.details.metadataAddress, "metadata-pointer", "metadata account", "extension.MetadataPointer.metadataAddress");
      }
    }
  }
  return out;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function assertConsistent(bundle: SnapshotBundle): void {
  for (const s of bundle.snapshots) {
    if (s.cluster !== bundle.cluster || s.genesisHash !== bundle.genesisHash) {
      throw new QshiftError("cluster-mismatch", `snapshot ${s.address} belongs to another cluster or genesis`, {
        expected: bundle.cluster,
        found: s.cluster,
      });
    }
  }
}

const WALLET_LIMITS = [
  "Compressed NFTs and other compressed assets are not discovered.",
  "Assets held in escrow, vaults, lending markets, liquidity pools or other protocol positions are not attributed to this address.",
  "Token accounts are found by owner query only; accounts that merely delegate to this address are not listed.",
  "Inventory token accounts are not expanded to their mints. Scan a mint directly for its authorities.",
  "Stake accounts are listed only when the data source supports the query; most public endpoints do not, so an empty stake list is not proof of no stake.",
];

export function evaluate(bundle: SnapshotBundle, capability: ClusterCapability): ScanReport {
  if (capability.cluster !== bundle.cluster) {
    throw new QshiftError("cluster-mismatch", "capability manifest is for a different cluster", {
      bundle: bundle.cluster,
      capability: capability.cluster,
    });
  }
  assertConsistent(bundle);

  // Nodes, deterministic order; first snapshot per address wins.
  const snapshots = new Map<string, AccountSnapshot>();
  for (const s of [...bundle.snapshots].sort((a, b) => compare(a.address, b.address))) {
    if (!snapshots.has(s.address)) snapshots.set(s.address, s);
  }
  const nodes = new Map<string, RuleNode>();
  for (const [address, snapshot] of snapshots) nodes.set(address, { address, snapshot, parsed: parseAccount(snapshot) });

  const inventorySet = new Set([...bundle.inventoryTokenAccounts, ...bundle.inventoryStakeAccounts]);
  const edges: DependencyEdge[] = [];
  for (const [address, node] of nodes) {
    if (node.parsed === null) continue;
    for (const e of edgesOf(address, node.parsed)) {
      // Inventory accounts are listed, not expanded to their mints (bounded fan-out).
      if (inventorySet.has(address) && e.type === "token-mint") continue;
      edges.push(e);
    }
  }
  // A Metaplex metadata account is linked to its mint only when the account at the
  // derived address actually names that mint.
  for (const d of bundle.derived) {
    const meta = nodes.get(d.address)?.parsed;
    if (d.kind === "metaplex-metadata" && meta?.kind === "metaplex-metadata" && meta.mint === d.for && nodes.has(d.for)) {
      edges.push({ from: d.for, to: d.address, type: "metaplex-metadata", role: "Metaplex metadata account", status: "observed", field: "pda[metadata, program, mint]" });
    }
  }
  edges.sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to) || compare(a.role, b.role));
  for (const e of edges) if (!nodes.has(e.to)) nodes.set(e.to, { address: e.to, snapshot: null, parsed: null });
  if (!nodes.has(bundle.target)) nodes.set(bundle.target, { address: bundle.target, snapshot: null, parsed: null });

  // Shortest undirected paths from the target.
  const adjacency = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    if (!adjacency.has(a)) adjacency.set(a, []);
    adjacency.get(a)!.push(b);
  };
  for (const e of edges) {
    link(e.from, e.to);
    link(e.to, e.from);
  }
  const parent = new Map<string, string | null>([[bundle.target, null]]);
  const queue = [bundle.target];
  for (let i = 0; i < queue.length; i++) {
    for (const next of adjacency.get(queue[i]!) ?? []) {
      if (!parent.has(next)) {
        parent.set(next, queue[i]!);
        queue.push(next);
      }
    }
  }
  const pathTo = (address: string): string[] => {
    if (!parent.has(address)) return [address];
    const path: string[] = [];
    for (let at: string | null = address; at !== null; at = parent.get(at) ?? null) path.unshift(at);
    return path;
  };

  const findings = runRules({ target: bundle.target, nodes, edges, capability, unfetched: bundle.unfetched, pathTo });

  // Coverage.
  const unsupportedParsers: Coverage["unsupportedParsers"] = [];
  const truncatedAccounts: string[] = [];
  for (const [address, node] of nodes) {
    // Program data and buffer accounts hold the program's code after a short header.
    // Only the header is interpreted, so cutting off the code loses nothing.
    const headerOnly = node.parsed?.kind === "program-data" || node.parsed?.kind === "program-buffer";
    if (node.snapshot?.dataTruncated && !headerOnly) truncatedAccounts.push(address);
    if (node.parsed?.kind === "unknown" && node.parsed.reason !== "uninitialized") {
      unsupportedParsers.push({ address, owner: node.snapshot?.owner ?? null, detail: node.parsed.detail });
    }
  }
  const providerFailures = bundle.rpcCalls
    .filter((c) => !c.ok)
    .map((c) => ({ method: c.method, errorCode: c.errorCode, message: c.errorMessage }));
  const notRetrieved = [...nodes.values()].filter((n) => n.parsed === null).length;
  const slotDrift = bundle.slotMin !== null && bundle.slotMax !== null ? bundle.slotMax - bundle.slotMin : null;
  const notes: string[] = [];
  if (slotDrift !== null && slotDrift > 0) {
    notes.push(`Accounts were read across ${slotDrift + 1} slots (${bundle.slotMin}–${bundle.slotMax}). A multi-call scan is not an atomic snapshot.`);
  }
  if (bundle.inventoryTruncated) notes.push(`Inventory stopped at ${bundle.bounds.maxInventoryAccounts} accounts; more exist.`);
  // An inventory entry is only trusted if the account itself names the target as its
  // owner (token) or authority (stake). Anything else is reported, not silently dropped.
  let inventoryMismatch = 0;
  for (const address of bundle.inventoryTokenAccounts) {
    const p = nodes.get(address)?.parsed;
    if (!(p?.kind === "token-account" && p.owner === bundle.target)) inventoryMismatch++;
  }
  for (const address of bundle.inventoryStakeAccounts) {
    const p = nodes.get(address)?.parsed;
    if (!(p?.kind === "stake" && (p.withdrawer === bundle.target || p.staker === bundle.target))) inventoryMismatch++;
  }
  if (inventoryMismatch > 0) notes.push(`${inventoryMismatch} account(s) returned by the owner query do not name this address as their owner or authority and were left out.`);
  const omitted = bundle.unfetched.length;
  if (omitted > 0) notes.push(`${omitted} account(s) were not read (scan budget or provider failure).`);
  notes.push("“Complete” means every account referenced within the scan’s budgets was read and interpreted. It does not mean every asset or exposure of this address was found.");
  notes.push("RPC responses are trusted as returned by the provider; they are not state proofs.");
  const targetNode = nodes.get(bundle.target)!;
  const coverage: Coverage = {
    complete:
      targetNode.parsed !== null &&
      providerFailures.length === 0 &&
      notRetrieved === 0 &&
      unsupportedParsers.length === 0 &&
      truncatedAccounts.length === 0 &&
      omitted === 0 &&
      inventoryMismatch === 0 &&
      !bundle.inventoryTruncated,
    nodesFetched: snapshots.size,
    nodesUnfetched: notRetrieved,
    unsupportedParsers,
    truncatedAccounts,
    providerFailures,
    slotMin: bundle.slotMin,
    slotMax: bundle.slotMax,
    slotDrift,
    notes,
  };

  // Inventory for account-like targets.
  let inventory: Inventory | null = null;
  const tp = targetNode.parsed;
  if (tp && (tp.kind === "wallet" || tp.kind === "off-curve-system" || tp.kind === "missing")) {
    inventory = { lamports: targetNode.snapshot?.lamports ?? "0", tokenAccounts: [], stakeAccounts: [], truncated: bundle.inventoryTruncated, limits: WALLET_LIMITS };
    for (const address of [...bundle.inventoryTokenAccounts].sort(compare)) {
      const p = nodes.get(address)?.parsed;
      if (p?.kind === "token-account" && p.owner === bundle.target) {
        inventory.tokenAccounts.push({ address, program: p.program, mint: p.mint, amount: p.amount, delegate: p.delegatedAmount !== "0" ? p.delegate : null, delegatedAmount: p.delegatedAmount, closeAuthority: p.closeAuthority, state: p.state });
      }
    }
    for (const address of [...bundle.inventoryStakeAccounts].sort(compare)) {
      const n = nodes.get(address);
      if (n?.parsed?.kind === "stake" && (n.parsed.withdrawer === bundle.target || n.parsed.staker === bundle.target)) {
        inventory.stakeAccounts.push({ address, staker: n.parsed.staker, withdrawer: n.parsed.withdrawer, lamports: n.snapshot?.lamports ?? "0" });
      }
    }
  }

  // Summary over the cryptographic-transition dimension only.
  const labelCounts: Partial<Record<Label, number>> = {};
  for (const f of findings) {
    if (f.dimension !== "cryptographic-transition" || f.ruleId === "QS-REG-001") continue;
    labelCounts[f.state] = (labelCounts[f.state] ?? 0) + 1;
  }
  const classical = labelCounts["classical-authorization-observed"] ?? 0;
  const unresolved = (labelCounts.unknown ?? 0) + (labelCounts["mixed-dependencies"] ?? 0);
  let label: Label;
  let text: string;
  if (targetNode.parsed === null) {
    label = "unknown";
    text = "The target account could not be retrieved, so nothing can be said about it.";
  } else if (classical > 0 && unresolved > 0) {
    label = "mixed-dependencies";
    text = `${classical} role${classical === 1 ? " is" : "s are"} authorized by classical signatures and ${unresolved} could not be fully resolved.`;
  } else if (classical > 0) {
    label = "classical-authorization-observed";
    text = `${classical} role${classical === 1 ? " is" : "s are"} authorized by classical (Ed25519) signatures. This is a conditional future exposure, not a present problem.`;
  } else if (unresolved > 0) {
    label = "unknown";
    text = `${unresolved} role${unresolved === 1 ? "" : "s"} could not be resolved to a known kind of authorization.`;
  } else {
    label = "not-applicable";
    text = "No authority roles were observed on this account. That removes admin roles; it is not a statement about post-quantum security, and holders' own accounts are still classically authorized.";
  }
  if (!coverage.complete) text += " Coverage is incomplete; see the coverage section.";

  const depthOf = (address: string): number | null => (parent.has(address) ? pathTo(address).length - 1 : null);
  const graphNodes: GraphNode[] = [...nodes.values()]
    .sort((a, b) => compare(a.address, b.address))
    .map((n) => ({
      address: n.address,
      kind: n.parsed ? n.parsed.kind : "not-retrieved",
      description: n.parsed ? describeParsed(n.parsed) : "Not retrieved",
      owner: n.snapshot?.owner ?? null,
      ownerLabel: programLabel(n.snapshot?.owner ?? null),
      depth: depthOf(n.address),
    }));

  return {
    engine: { name: ENGINE_NAME, version: ENGINE_VERSION, ruleset: RULESET_VERSION },
    cluster: bundle.cluster,
    genesisHash: bundle.genesisHash,
    target: bundle.target,
    targetKind: tp ? tp.kind : "not-retrieved",
    targetDescription: tp ? describeParsed(tp) : "Not retrieved",
    summary: { label, text: `${LABEL_TEXT[label]}. ${text}`, labelCounts },
    nodes: graphNodes,
    edges,
    findings,
    coverage,
    inventory,
    ruleVersions: ruleVersions(),
    capabilityManifestVersion: capability.manifestVersion,
  };
}
