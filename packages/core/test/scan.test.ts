import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ClusterId, EvidenceManifest, Finding } from "@qshift/schemas";
import { getCapability, allCapabilities } from "@qshift/protocol-adapters";
import { FixtureRpcAdapter, FIXTURE_GENESIS, demoWorld, fixtureAddress, account, encodeMint } from "@qshift/test-fixtures";
import {
  PROGRAM_IDS,
  QshiftError,
  acquire,
  aggregateRegistry,
  canonicalize,
  compareLive,
  evaluate,
  parseAccount,
  percentage,
  scan,
  validateManifest,
  verifyManifest,
  type RpcAdapter,
} from "../src/index.ts";

const cap = getCapability("localnet");
const now = () => new Date("2026-12-05T10:00:00.000Z");
const world = await demoWorld();
const a = world.a;

async function run(target: string, adapterOpts = {}, bounds = {}): Promise<EvidenceManifest> {
  return scan(new FixtureRpcAdapter(new Map(world.accounts), adapterOpts), cap, { cluster: "localnet", target, now, bounds });
}
const rules = (m: EvidenceManifest) => m.report.findings.map((f) => f.ruleId);
const find = (m: EvidenceManifest, ruleId: string): Finding[] => m.report.findings.filter((f) => f.ruleId === ruleId);

test("revoked mint: authorities reported revoked, and never described as PQ-secure", async () => {
  const m = await run(a.mintRevoked!);
  assert.equal(m.report.targetKind, "mint");
  assert.ok(rules(m).includes("QS-TOK-002"));
  assert.ok(rules(m).includes("QS-TOK-004"));
  assert.ok(!rules(m).includes("QS-TOK-001"));
  assert.equal(m.report.summary.label, "not-applicable");
  assert.match(find(m, "QS-TOK-002")[0]!.limits.join(" "), /does not make the token post-quantum secure/);
  assert.equal(m.report.coverage.complete, true);
});

test("active mint: mint and freeze authority found, holder labelled classical, metadata resolved", async () => {
  const m = await run(a.mintActive!);
  assert.ok(rules(m).includes("QS-TOK-001"));
  assert.ok(rules(m).includes("QS-TOK-003"));
  const auth = find(m, "QS-AUTH-001");
  assert.ok(auth.length >= 2);
  assert.ok(auth.every((f) => f.state === "classical-authorization-observed" && f.subject === a.team));
  assert.equal(m.report.summary.label, "classical-authorization-observed");
  assert.equal(find(m, "QS-MPX-001").length, 1);
  assert.ok(m.report.edges.some((e) => e.type === "metaplex-metadata" && e.to === a.mintActiveMetadata));
  assert.match(auth[0]!.rationale, /not evidence of theft/);
});

test("Token-2022: permanent delegate and transfer hook dependencies are discovered", async () => {
  const m = await run(a.mintT22!);
  const pd = find(m, "QS-T22-001");
  assert.equal(pd.length, 1);
  assert.equal(pd[0]!.severity, "high");
  assert.equal(pd[0]!.evidence[0]!.value, a.team);
  assert.equal(find(m, "QS-T22-002").length, 1);
  assert.equal(find(m, "QS-T22-003").length, 1);
  // Hook program -> program data -> upgrade authority (an off-curve address).
  assert.equal(find(m, "QS-PRG-001")[0]!.subject, a.hookProgram);
  assert.ok(find(m, "QS-AUTH-003").some((f) => f.subject === a.governancePda && f.state === "unknown"));
  assert.equal(m.report.summary.label, "mixed-dependencies");
  assert.deepEqual(find(m, "QS-PRG-001")[0]!.dependencyPath, [a.mintT22, a.hookProgram]);
});

test("multisig authority: M-of-N reported, several classical signers stay classical", async () => {
  const m = await run(a.mintMultisig!);
  assert.match(find(m, "QS-MSIG-001")[0]!.title, /2 of 3/);
  assert.equal(find(m, "QS-AUTH-002")[0]!.state, "classical-authorization-observed");
  assert.equal(m.report.edges.filter((e) => e.type === "multisig-signer").length, 3);
});

test("programs: upgradeable, authority removed, non-upgradeable loader, unsupported loader", async () => {
  assert.ok(rules(await run(a.hookProgram!)).includes("QS-PRG-001"));
  assert.ok(rules(await run(a.frozenProgram!)).includes("QS-PRG-002"));
  assert.ok(rules(await run(a.legacyProgram!)).includes("QS-PRG-003"));
  const v4 = await run(a.v4Program!);
  assert.ok(rules(v4).includes("QS-PRG-900"));
  assert.equal(v4.report.targetKind, "unknown");
  assert.equal(v4.report.coverage.complete, false);
});

test("wallet: inventory, delegated allowance, stake, and a calm classical label", async () => {
  const m = await run(a.alice!);
  assert.equal(m.report.targetKind, "wallet");
  assert.equal(m.report.inventory!.tokenAccounts.length, 3);
  assert.equal(m.report.inventory!.stakeAccounts.length, 1);
  assert.equal(m.report.inventory!.lamports, "4200000000");
  assert.equal(find(m, "QS-ACC-001").length, 1);
  const self = find(m, "QS-AUTH-000")[0]!;
  assert.equal(self.state, "classical-authorization-observed");
  assert.match(self.remediation, /No action is required today/);
  assert.ok(m.report.inventory!.limits.some((l) => /Compressed/.test(l)));
});

test("unfunded address and malformed or foreign accounts do not crash", async () => {
  const unfunded = await run(a.unfunded!);
  assert.equal(unfunded.report.targetKind, "missing");
  const bad = await run(a.malformed!);
  assert.equal(bad.report.targetKind, "unknown");
  assert.ok(rules(bad).includes("QS-COV-003"));
  const foreign = await run(a.foreign!);
  assert.equal(foreign.report.coverage.unsupportedParsers.length, 1);
  const ext = await run(a.mintUnknownExt!);
  assert.equal(find(ext, "QS-T22-900")[0]!.state, "unknown");
});

test("parser fuzz: random bytes under every supported owner never throw", () => {
  let seed = 0x9e3779b9;
  const rnd = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x297a2d39) | 0) >>> 0) / 2 ** 32;
  const owners = [PROGRAM_IDS.system, PROGRAM_IDS.splToken, PROGRAM_IDS.token2022, PROGRAM_IDS.bpfLoaderUpgradeable, PROGRAM_IDS.stake, PROGRAM_IDS.metaplexTokenMetadata, PROGRAM_IDS.loaderV4];
  const lengths = [0, 1, 36, 45, 82, 83, 165, 166, 170, 200, 355, 600];
  for (let i = 0; i < 3000; i++) {
    const len = lengths[Math.floor(rnd() * lengths.length)]!;
    const data = new Uint8Array(len).map(() => Math.floor(rnd() * 256));
    if (len > 165 && rnd() < 0.7) data[165] = 1 + Math.floor(rnd() * 2);
    const p = parseAccount({
      cluster: "localnet", genesisHash: FIXTURE_GENESIS, address: a.alice!, exists: true, owner: owners[i % owners.length]!, executable: rnd() < 0.2,
      lamports: "1", dataBase64: Buffer.from(data).toString("base64"), dataLength: len + (rnd() < 0.1 ? 50 : 0), dataTruncated: false, dataSha256: "0".repeat(64), slot: 1, commitment: "finalized", retrievedAt: now().toISOString(),
    });
    assert.equal(typeof p.kind, "string");
  }
});

test("a failed provider call produces a partial report, not an error", async () => {
  const m = await run(a.mintActive!, { failAddresses: [a.team] });
  assert.equal(m.report.targetKind, "mint");
  assert.equal(m.report.coverage.complete, false);
  assert.ok(m.report.coverage.providerFailures.length >= 1);
  assert.ok(find(m, "QS-AUTH-004").length >= 1);
  assert.match(m.report.summary.text, /Coverage is incomplete/);

  const dead = await run(a.mintActive!, { failMethods: ["getMultipleAccounts"] });
  assert.equal(dead.report.targetKind, "not-retrieved");
  assert.equal(dead.report.summary.label, "unknown");

  const noInventory = await run(a.alice!, { failMethods: ["getTokenAccountsByOwner"] });
  assert.equal(noInventory.report.coverage.complete, false);
  assert.equal(noInventory.report.inventory!.tokenAccounts.length, 0);
});

test("no chain identity, no report", async () => {
  await assert.rejects(run(a.alice!, { failMethods: ["getGenesisHash"] }), (e) => e instanceof QshiftError && e.code === "unavailable");
});

test("clusters stay isolated", async () => {
  const adapter = new FixtureRpcAdapter(new Map(world.accounts));
  await assert.rejects(acquire(adapter, { cluster: "mainnet-beta", target: a.alice!, now }), (e) => e instanceof QshiftError && e.code === "cluster-mismatch");

  // A provider that claims to be mainnet but reports another chain's genesis hash is refused.
  const liar: RpcAdapter = { cluster: "mainnet-beta" as ClusterId, getGenesisHash: async () => FIXTURE_GENESIS, getMultipleAccounts: async () => ({ slot: 1, accounts: [] }), getTokenAccountsByOwner: async () => ({ slot: 1, accounts: [], truncated: false }) };
  await assert.rejects(acquire(liar, { cluster: "mainnet-beta", target: a.alice!, now }), (e) => e instanceof QshiftError && e.code === "cluster-mismatch");

  const m = await run(a.mintActive!);
  const mixed = structuredClone(m.bundle);
  mixed.snapshots[0]!.cluster = "devnet";
  assert.throws(() => evaluate(mixed, cap), (e) => e instanceof QshiftError && e.code === "cluster-mismatch");
  assert.throws(() => evaluate(m.bundle, getCapability("devnet")), (e) => e instanceof QshiftError && e.code === "cluster-mismatch");
});

test("a report is deterministic given identical inputs", async () => {
  const one = await run(a.mintT22!);
  const two = await run(a.mintT22!);
  assert.equal(one.digest.value, two.digest.value);
  const shuffled = structuredClone(one.bundle);
  shuffled.snapshots.reverse();
  assert.equal(canonicalize(evaluate(shuffled, cap)), canonicalize(one.report));
  assert.equal(canonicalize(evaluate(one.bundle, cap)), canonicalize(evaluate(one.bundle, cap)));
});

test("multi-call slot drift is recorded", async () => {
  const m = await run(a.mintT22!, { slotStep: 3 });
  assert.ok(m.report.coverage.slotDrift! > 0);
  assert.ok(m.report.coverage.notes.some((n) => /not an atomic snapshot/.test(n)));
});

test("bounds truncate the graph and say so", async () => {
  const m = await run(a.mintT22!, {}, { maxDepth: 0 });
  assert.ok(m.bundle.unfetched.some((u) => u.reason === "depth-bound"));
  assert.ok(rules(m).includes("QS-COV-001"));
  assert.equal(m.report.coverage.complete, false);
  const tiny = await run(a.alice!, {}, { maxInventoryAccounts: 1 });
  assert.equal(tiny.report.inventory!.truncated, true);
  await assert.rejects(run(a.alice!, {}, { maxNodes: -1 }), (e) => e instanceof QshiftError && e.code === "invalid-input");
});

test("account data beyond the byte bound is marked truncated", async () => {
  const m = await run(a.mintT22!, {}, { maxAccountBytes: 200 });
  assert.ok(m.report.coverage.truncatedAccounts.includes(a.mintT22!));
  assert.equal(m.report.coverage.complete, false);
});

test("a program data account cut off after its header does not make coverage incomplete", async () => {
  // Found by the first live run: real program data accounts are far larger than the byte bound.
  const m = await run(a.frozenProgram!, {}, { maxAccountBytes: 60 });
  const pd = m.bundle.snapshots.find((s) => s.address === a.frozenProgramData)!;
  assert.equal(pd.dataTruncated, true);
  assert.deepEqual(m.report.coverage.truncatedAccounts, []);
  assert.equal(m.report.coverage.complete, true);
  assert.ok(rules(m).includes("QS-PRG-002"));
});

test("no label claims PQ authorization or recovery registration on any cluster", async () => {
  for (const c of allCapabilities()) {
    for (const f of Object.values(c.features)) assert.equal(f.enabled, false);
    assert.equal(c.walletCompatibility.enabled, false);
  }
  for (const entry of world.directory) {
    const m = await run(entry.address);
    for (const f of m.report.findings) assert.ok(f.state !== "pq-authorization-verified" && f.state !== "recovery-registered", f.id);
    assert.equal(find(m, "QS-REG-001")[0]!.state, "unknown");
  }
});

test("read-only by construction: no signing or sending code in engine, adapters, API or web", () => {
  const forbidden = /sendTransaction|sendRawTransaction|signTransaction|signAllTransactions|signMessage|requestAirdrop|secretKey|mnemonic/;
  const roots = ["packages/core/src", "packages/rules/src", "packages/solana-adapters/src", "packages/sdk/src", "apps/api/src", "apps/web/src", "apps/cli/src"];
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const base = join(import.meta.dirname, "..", "..", "..");
  for (const root of roots) {
    let files: string[] = [];
    try { files = walk(join(base, root)); } catch { continue; }
    for (const file of files) assert.ok(!forbidden.test(readFileSync(file, "utf8")), `${file} contains signing or sending code`);
  }
  const adapter = new FixtureRpcAdapter(new Map());
  assert.deepEqual(Object.getOwnPropertyNames(Object.getPrototypeOf(adapter)).filter((n) => /send|sign|airdrop/i.test(n)), []);
});

// --- Verify ---------------------------------------------------------------------------

test("verify: a fresh manifest passes local replay", async () => {
  const m = await run(a.mintT22!);
  const r = await verifyManifest(JSON.parse(JSON.stringify(m)), { now, knownCapabilities: allCapabilities() });
  assert.equal(r.ok, true);
  assert.deepEqual(r.checks.filter((c) => c.status === "fail"), []);
  assert.equal(r.checks.find((c) => c.id === "replay")!.status, "pass");
  assert.equal(r.checks.find((c) => c.id === "authenticity")!.status, "skipped");
  assert.equal(r.stale, false);
});

test("verify: a tampered manifest fails", async () => {
  const m = await run(a.mintActive!);
  const edited = structuredClone(m);
  edited.report.findings[0]!.title = "Everything is fine";
  const r1 = await verifyManifest(edited, { now });
  assert.equal(r1.ok, false);
  assert.equal(r1.checks.find((c) => c.id === "digest")!.status, "fail");

  // Re-digesting after editing the report still fails: replay does not reproduce it.
  const { digestOf } = await import("../src/index.ts");
  const forged = structuredClone(m);
  forged.report.findings = forged.report.findings.filter((f) => f.ruleId !== "QS-TOK-001");
  const { digest: _d, ...body } = forged;
  forged.digest.value = await digestOf(body);
  const r2 = await verifyManifest(forged, { now });
  assert.equal(r2.checks.find((c) => c.id === "digest")!.status, "pass");
  assert.equal(r2.checks.find((c) => c.id === "replay")!.status, "fail");
  assert.equal(r2.ok, false);

  // Editing snapshot bytes is caught by the per-snapshot hash.
  const swapped = structuredClone(m);
  const snap = swapped.bundle.snapshots.find((s) => s.address === a.mintActive)!;
  snap.dataBase64 = Buffer.from(encodeMint({ mintAuthority: null, freezeAuthority: null, supply: 1n, decimals: 9 })).toString("base64");
  const { digest: _d2, ...body2 } = swapped;
  swapped.digest.value = await digestOf(body2);
  const r3 = await verifyManifest(swapped, { now });
  assert.equal(r3.checks.find((c) => c.id === "snapshot-hashes")!.status, "fail");
});

test("verify: stale reports are marked, forged capabilities are flagged, garbage is rejected", async () => {
  const m = await run(a.mintRevoked!);
  const later = () => new Date("2026-12-09T10:00:00.000Z");
  const stale = await verifyManifest(m, { now: later });
  assert.equal(stale.stale, true);
  assert.equal(stale.checks.find((c) => c.id === "freshness")!.status, "warn");

  const { digestOf } = await import("../src/index.ts");
  const forged = structuredClone(m);
  forged.capability.features.recoveryKeyRegistry = { state: "activated-verified", enabled: true, summary: "forged", sourceIds: [] };
  forged.report = evaluate(forged.bundle, forged.capability);
  const { digest: _d, ...body } = forged;
  forged.digest.value = await digestOf(body);
  const r = await verifyManifest(forged, { now, knownCapabilities: allCapabilities() });
  assert.equal(r.checks.find((c) => c.id === "capability")!.status, "warn");

  for (const junk of [null, 1, "x", [], {}, { schema: "qshift.manifest/1" }, { ...m, schema: "other/9" }]) {
    const res = await verifyManifest(junk, { now });
    assert.equal(res.ok, false);
  }
  assert.throws(() => validateManifest({ ...m, bundle: { ...m.bundle, target: "nope" } }), (e) => e instanceof QshiftError && e.code === "malformed");
});

test("verify: a changed authority shows up in the live comparison", async () => {
  const m = await run(a.mintActive!);
  const same = await compareLive(m, new FixtureRpcAdapter(new Map(world.accounts)), cap, { now });
  assert.equal(same.identical, true);

  const changed = new Map(world.accounts);
  changed.set(a.mintActive!, account(PROGRAM_IDS.splToken, encodeMint({ mintAuthority: null, freezeAuthority: a.team!, supply: 500_000_000_000n, decimals: 9 })));
  const diff = await compareLive(m, new FixtureRpcAdapter(changed), cap, { now });
  assert.equal(diff.identical, false);
  assert.ok(diff.changedAccounts.some((c) => c.address === a.mintActive));
  assert.ok(diff.findingsRemoved.some((f) => f.id.startsWith("QS-TOK-001")));
  assert.ok(diff.findingsAdded.some((f) => f.id.startsWith("QS-TOK-002")));

  const other = new FixtureRpcAdapter(new Map(world.accounts), { genesisHash: fixtureAddress("another-chain") });
  await assert.rejects(compareLive(m, other, cap, { now }), (e) => e instanceof QshiftError && e.code === "cluster-mismatch");
});

// --- Pulse ----------------------------------------------------------------------------

test("pulse: replayed events do not duplicate, rollbacks reconcile, unknown denominators give no percentage", () => {
  const events = [
    { key: "s1:0", slot: 10, account: "A", scheme: "falcon-512", kind: "register" as const },
    { key: "s2:0", slot: 11, account: "B", scheme: "ml-dsa-44", kind: "register" as const },
    { key: "s3:0", slot: 12, account: "A", scheme: "ml-dsa-44", kind: "register" as const },
    { key: "s4:0", slot: 20, account: "C", scheme: "falcon-512", kind: "register" as const },
    { key: "s5:0", slot: 21, account: "B", scheme: "ml-dsa-44", kind: "remove" as const },
  ];
  const once = aggregateRegistry(events);
  assert.deepEqual(aggregateRegistry([...events, ...events, events[0]!]), once);
  assert.equal(once.registeredAccounts, 2);
  assert.deepEqual(once.byScheme, { "falcon-512": 2, "ml-dsa-44": 1 });
  const rolledBack = aggregateRegistry(events, 12);
  assert.equal(rolledBack.registeredAccounts, 2);
  assert.deepEqual(rolledBack.byScheme, { "falcon-512": 1, "ml-dsa-44": 2 });
  assert.equal(percentage(5, null), null);
  assert.equal(percentage(5, 0), null);
  assert.equal(percentage(1, 3), 33.33);
});
