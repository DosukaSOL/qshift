// Control paths, Blast Radius and Lab (handoff V3, phases 1-2).
import { test } from "node:test";
import assert from "node:assert/strict";
import { getCapability } from "@qshift/protocol-adapters";
import { FixtureRpcAdapter, account, demoWorld, encodeMint, encodeMultisig, fixtureAddress } from "@qshift/test-fixtures";
import { PROGRAM_IDS, blastRadius, controlPaths, evaluateScenario, scan, verifyManifest, type RpcAccount } from "../src/index.ts";
import { allCapabilities } from "@qshift/protocol-adapters";

const cap = getCapability("localnet");
const now = () => new Date("2026-12-05T10:00:00.000Z");
const world = await demoWorld();
const a = world.a;
const scanOf = (target: string, accounts: Map<string, RpcAccount> = new Map(world.accounts)) => scan(new FixtureRpcAdapter(accounts), cap, { cluster: "localnet", target, now });

test("control paths: each power names its controller and constraint; structure is not control", async () => {
  const m = await scanOf(a.mintMultisig!);
  const paths = controlPaths(m);
  assert.equal(paths.length, 1, "multisig-signer edges are membership, not separate control paths");
  const p = paths[0]!;
  assert.equal(p.permission, "can-mint");
  assert.equal(p.controller, a.multisig);
  assert.deepEqual(p.constraint, { kind: "threshold", m: 2, n: 3, signers: [a.signer1!, a.signer2!, a.signer3!].sort() });
  assert.equal(p.evidence.field, "mint.mintAuthority");
  assert.equal(p.source.digest, m.digest.value);

  const t22 = controlPaths(await scanOf(a.mintT22!));
  assert.ok(t22.some((x) => x.permission === "can-transfer-any-holder"), "a permanent delegate is the power to move holders’ tokens");
  assert.ok(t22.every((x) => !["token-mint", "program-data", "transfer-hook-program", "metadata-pointer"].some((s) => x.id.includes(`:${s}:`))), "pointers and dependencies are not control");
  assert.ok(t22.some((x) => x.constraint.kind === "program" || x.constraint.kind === "unresolved") || t22.every((x) => x.constraint.kind === "single-signer"));
  assert.deepEqual(controlPaths(m), paths, "deterministic");
});

test("blast radius: one member of a 2-of-3 is never reported as controlling the asset alone", async () => {
  const corpus = [await scanOf(a.mintMultisig!), await scanOf(a.mintActive!), await scanOf(a.mintT22!)];
  const member = blastRadius(corpus, a.signer1!, "localnet");
  assert.equal(member.alone.length, 0);
  assert.equal(member.asMember.length, 1);
  assert.deepEqual([member.asMember[0]!.m, member.asMember[0]!.n, member.asMember[0]!.sufficientAlone], [2, 3, false]);

  const team = blastRadius(corpus, a.team!, "localnet");
  assert.ok(team.alone.length >= 1, "a single-key authority is listed as acting alone");
  assert.ok(team.alone.every((p) => p.controller === a.team && p.constraint.kind === "single-signer"));

  // The same report twice does not double-count; another cluster is never mixed in.
  const twice = blastRadius([...corpus, ...corpus], a.team!, "localnet");
  assert.equal(twice.alone.length, team.alone.length);
  assert.equal(blastRadius(corpus, a.team!, "devnet").corpus.reports, 0);
  assert.equal(team.corpus.reports, 3);
  assert.ok(team.limits.some((l) => /Only the reports listed here/.test(l)), "never presented as network-wide");

  // A 1-of-n member can act alone, and that is said.
  const accounts = new Map(world.accounts);
  const ms = fixtureAddress("one-of-two", false);
  const mint = fixtureAddress("mint-1of2");
  accounts.set(ms, account(PROGRAM_IDS.splToken, encodeMultisig(1, [a.signer1!, a.signer2!])));
  accounts.set(mint, account(PROGRAM_IDS.splToken, encodeMint({ mintAuthority: ms, freezeAuthority: null, supply: 1n, decimals: 0 })));
  const oneOf = blastRadius([await scanOf(mint, accounts)], a.signer1!, "localnet");
  assert.equal(oneOf.asMember[0]!.sufficientAlone, true);
});

test("lab: threshold logic, classical-break scenario, revocation, and no mutation of the observed report", async () => {
  const m = await scanOf(a.mintMultisig!);
  const before = JSON.stringify(m);
  const one = evaluateScenario(m, { kind: "signers-compromised", signers: [a.signer1!] });
  assert.equal(one.simulated, true);
  assert.equal(one.paths[0]!.attackerCanExercise, "no", "1 of 3 compromised with 2 required is not control");
  const two = evaluateScenario(m, { kind: "signers-compromised", signers: [a.signer1!, a.signer3!] });
  assert.equal(two.paths[0]!.attackerCanExercise, "yes");
  const broken = evaluateScenario(m, { kind: "classical-signatures-broken" });
  assert.equal(broken.paths[0]!.attackerCanExercise, "yes", "a threshold of classical signers gives no quantum resistance");
  assert.ok(broken.notes.some((n) => /does not say when or whether/.test(n)), "no prediction is made");

  const raised = evaluateScenario(m, { kind: "threshold-changed", multisig: a.multisig!, m: 3 });
  assert.equal(raised.paths[0]!.attackerCanExercise, "no");
  assert.equal(evaluateScenario(m, { kind: "threshold-changed", multisig: a.multisig!, m: 9 }).paths[0]!.attackerCanExercise, "unknown");

  const revoked = evaluateScenario(m, { kind: "role-revoked", pathId: one.paths[0]!.path.id });
  assert.equal(revoked.paths[0]!.attackerCanExercise, "removed");
  assert.equal(revoked.counts.removed, 1);

  // Program-controlled and unread controllers stay unknown; they are never rounded to safe.
  const t22 = evaluateScenario(await scanOf(a.mintT22!), { kind: "classical-signatures-broken" });
  for (const r of t22.paths) if (r.path.constraint.kind === "program" || r.path.constraint.kind === "unresolved") assert.equal(r.attackerCanExercise, "unknown");
  assert.equal(t22.residualUnknowns.length, t22.counts.unknown);

  assert.equal(JSON.stringify(m), before, "the observed manifest is untouched");
  assert.equal((await verifyManifest(m, { now, knownCapabilities: allCapabilities() })).outcome, "reproduced", "and still verifies");
  assert.deepEqual(evaluateScenario(m, { kind: "classical-signatures-broken" }), broken, "deterministic");
});
