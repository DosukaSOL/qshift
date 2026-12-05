// Regression tests for the second-iteration audit (QS-003, QS-011, QS-012, QS-014).
import { test } from "node:test";
import assert from "node:assert/strict";
import { allCapabilities, getCapability } from "@qshift/protocol-adapters";
import { FixtureRpcAdapter, account, demoWorld, encodeMint, encodeStake, encodeTokenAccount, fixtureAddress } from "@qshift/test-fixtures";
import { KNOWN_PROGRAMS, PROGRAM_IDS, digestOf, evaluate, isValidAddress, knownProgramName, parseAccount, scan, verifyManifest, type RpcAccount } from "../src/index.ts";

const cap = getCapability("localnet");
const now = () => new Date("2026-12-05T10:00:00.000Z");
const world = await demoWorld();
const a = world.a;

test("QS-003: a wallet with many holdings still gets its referenced accounts read", async () => {
  const accounts = new Map<string, RpcAccount>(world.accounts);
  const whale = fixtureAddress("whale");
  const spender = fixtureAddress("whale-spender");
  accounts.set(whale, account(PROGRAM_IDS.system, new Uint8Array(0)));
  accounts.set(spender, account(PROGRAM_IDS.system, new Uint8Array(0)));
  const mints: string[] = [];
  for (let i = 0; i < 10; i++) {
    const mint = fixtureAddress(`whale-mint-${i}`);
    mints.push(mint);
    accounts.set(mint, account(PROGRAM_IDS.splToken, encodeMint({ mintAuthority: null, freezeAuthority: null, supply: 1n, decimals: 0 })));
  }
  // 120 token accounts over 10 mints (repeated mints), the last one with an active delegate.
  for (let i = 0; i < 120; i++) {
    const last = i === 119;
    accounts.set(fixtureAddress(`whale-ata-${i}`, false), account(PROGRAM_IDS.splToken, encodeTokenAccount({ mint: mints[i % 10]!, owner: whale, amount: 5n, delegate: last ? spender : null, delegatedAmount: last ? 5n : 0n })));
  }
  const m = await scan(new FixtureRpcAdapter(accounts), cap, { cluster: "localnet", target: whale, now });
  assert.equal(m.report.inventory!.tokenAccounts.length, 120);
  assert.equal(m.bundle.unfetched.length, 0, "inventory does not consume the graph node budget");
  assert.ok(m.bundle.snapshots.some((s) => s.address === spender), "the delegate was read");
  assert.ok(m.report.findings.some((f) => f.ruleId === "QS-AUTH-001" && f.subject === spender));
  assert.equal(m.report.coverage.complete, true);

  // Boundary budgets: zero inventory, and a graph budget of one node.
  const none = await scan(new FixtureRpcAdapter(accounts), cap, { cluster: "localnet", target: whale, now, bounds: { maxInventoryAccounts: 0 } });
  assert.equal(none.report.inventory!.tokenAccounts.length, 0);
  assert.equal(none.report.inventory!.truncated, true);
  assert.equal(none.report.coverage.complete, false);
  const tight = await scan(new FixtureRpcAdapter(accounts), cap, { cluster: "localnet", target: whale, now, bounds: { maxNodes: 1 } });
  assert.deepEqual(tight.bundle.unfetched, [{ address: spender, reason: "node-bound" }]);
  assert.equal(tight.report.coverage.complete, false);
});

test("QS-014: accounts dropped for the byte budget make coverage incomplete; stake entries must name the target", async () => {
  const cut = await scan(new FixtureRpcAdapter(new Map(world.accounts)), cap, { cluster: "localnet", target: a.alice!, now, bounds: { maxTotalBytes: 200 } });
  assert.ok(cut.bundle.unfetched.some((u) => u.reason === "byte-bound"));
  assert.equal(cut.report.coverage.complete, false);
  assert.ok(cut.report.coverage.notes.some((n) => /were not read/.test(n)));

  // A provider that returns someone else's stake account for an owner query is not believed.
  const accounts = new Map(world.accounts);
  const stranger = fixtureAddress("stranger");
  const foreignStake = fixtureAddress("foreign-stake");
  accounts.set(foreignStake, account(PROGRAM_IDS.stake, encodeStake(stranger, stranger)));
  const lying = new FixtureRpcAdapter(accounts);
  const honest = lying.getStakeAccountsByWithdrawer.bind(lying);
  lying.getStakeAccountsByWithdrawer = async (w, o) => {
    const r = await honest(w, o);
    return { ...r, accounts: [...r.accounts, { address: foreignStake, account: accounts.get(foreignStake)! }] };
  };
  const m = await scan(lying, cap, { cluster: "localnet", target: a.alice!, now });
  assert.equal(m.report.inventory!.stakeAccounts.length, 1, "only the stake account that names the wallet is listed");
  assert.equal(m.report.coverage.complete, false);
  assert.ok(m.report.coverage.notes.some((n) => /do not name this address/.test(n)));
  assert.ok(evaluate(m.bundle, cap).coverage.notes.some((n) => /does not mean every asset/.test(n)));
});

test("QS-011: only a reproduced report is 'ok'; unknown capability or missing catalog is not verification", async () => {
  const m = await scan(new FixtureRpcAdapter(new Map(world.accounts)), cap, { cluster: "localnet", target: a.mintActive!, now });
  const good = await verifyManifest(m, { now, knownCapabilities: allCapabilities() });
  assert.equal(good.outcome, "reproduced");
  assert.equal(good.ok, true);

  const noCatalog = await verifyManifest(m, { now });
  assert.equal(noCatalog.outcome, "integrity-only");
  assert.equal(noCatalog.ok, false);

  // A self-consistent forgery: invented capability, report regenerated, digest recomputed.
  const forged = structuredClone(m);
  forged.capability.features.recoveryKeyRegistry = { state: "activated-verified", enabled: true, summary: "forged", sourceIds: [] };
  forged.report = evaluate(forged.bundle, forged.capability);
  const { digest: _d, ...body } = forged;
  forged.digest.value = await digestOf(body);
  const r = await verifyManifest(forged, { now, knownCapabilities: allCapabilities() });
  assert.equal(r.checks.find((c) => c.id === "digest")!.status, "pass");
  assert.equal(r.checks.find((c) => c.id === "replay")!.status, "pass");
  assert.equal(r.outcome, "inconclusive");
  assert.equal(r.ok, false);

  const tampered = structuredClone(m);
  tampered.report.findings.pop();
  assert.equal((await verifyManifest(tampered, { now, knownCapabilities: allCapabilities() })).outcome, "failed");
});

test("QS-012: a report dated in the future is not 'recent'", async () => {
  const future = () => new Date("2027-06-01T00:00:00.000Z");
  const m = await scan(new FixtureRpcAdapter(new Map(world.accounts)), cap, { cluster: "localnet", target: a.mintRevoked!, now: future });
  const r = await verifyManifest(m, { now, knownCapabilities: allCapabilities() });
  assert.equal(r.checks.find((c) => c.id === "timestamp")!.status, "warn");
  assert.equal(r.stale, true);
  assert.equal(r.ageSeconds, null);
  assert.equal(r.outcome, "inconclusive");
  assert.equal(r.ok, false);

  // Within clock skew is fine; genuinely old evidence is stale but still reproduced.
  const slightlyAhead = await scan(new FixtureRpcAdapter(new Map(world.accounts)), cap, { cluster: "localnet", target: a.mintRevoked!, now: () => new Date("2026-12-05T10:02:00.000Z") });
  assert.equal((await verifyManifest(slightlyAhead, { now, knownCapabilities: allCapabilities() })).outcome, "reproduced");
  const old = await verifyManifest(await scan(new FixtureRpcAdapter(new Map(world.accounts)), cap, { cluster: "localnet", target: a.mintRevoked!, now }), { now: () => new Date("2026-12-09T10:00:00.000Z"), knownCapabilities: allCapabilities() });
  assert.equal(old.stale, true);
  assert.equal(old.outcome, "reproduced");
  for (const bad of ["not a date", ""]) {
    const broken = structuredClone(slightlyAhead);
    broken.createdAt = bad;
    assert.equal((await verifyManifest(broken, { now })).outcome, "failed");
  }
});

test("a report from an earlier engine version is inconclusive, never 'failed' and never 'verified'", async () => {
  const m = await scan(new FixtureRpcAdapter(new Map(world.accounts)), cap, { cluster: "localnet", target: a.mintActive!, now });
  const older = structuredClone(m);
  older.report.engine.version = "0.1.0";
  // The older engine worded coverage differently, so its report differs from today's replay.
  older.report.coverage.notes = ["RPC responses are trusted as returned by the provider; they are not state proofs."];
  const { digest: _d, ...body } = older;
  older.digest.value = await digestOf(body);
  const r = await verifyManifest(older, { now, knownCapabilities: allCapabilities() });
  assert.equal(r.outcome, "inconclusive");
  assert.equal(r.ok, false);
  assert.ok(!r.checks.some((c) => c.status === "fail"));
});

test("known programs are named on mainnet only, and naming never upgrades an account from unknown", () => {
  for (const [id, entry] of Object.entries(KNOWN_PROGRAMS)) {
    assert.ok(isValidAddress(id), id);
    assert.match(entry.source, /^https:\/\//);
    assert.ok(!(Object.values(PROGRAM_IDS) as string[]).includes(id), "a program with a parser is not in the name-only list");
  }
  const raydium = "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C";
  assert.equal(knownProgramName(raydium, "mainnet-beta"), "Raydium CPMM");
  assert.equal(knownProgramName(raydium, "devnet"), null, "addresses differ per cluster; never assumed");
  const snap = (cluster: string) => ({ cluster, genesisHash: "", address: fixtureAddress("pool"), exists: true, owner: raydium, executable: false, lamports: "1", dataBase64: "AAAA", dataLength: 3, dataTruncated: false, dataSha256: "", slot: 1 }) as never;
  const onMainnet = parseAccount(snap("mainnet-beta"));
  assert.equal(onMainnet.kind, "unknown");
  assert.ok(onMainnet.kind === "unknown" && onMainnet.reason === "unsupported-owner" && /Raydium CPMM .*no parser/.test(onMainnet.detail));
  const onDevnet = parseAccount(snap("devnet"));
  assert.ok(onDevnet.kind === "unknown" && !/Raydium/.test(onDevnet.detail));
});
