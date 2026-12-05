// API routes for Compare, Lab and Blast Radius (handoff V3). Own server, own quota.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { FixtureRpcAdapter, demoWorld } from "@qshift/test-fixtures";
import { createApp } from "../src/app.ts";

const world = await demoWorld();
const a = world.a;
let server: Server;
let base = "";
before(async () => {
  const app = createApp({ adapters: { localnet: new FixtureRpcAdapter(world.accounts) }, fixtureMode: true, fixtureDirectory: world.directory, rateLimitPerMin: 60, now: () => new Date("2026-12-05T10:00:00.000Z"), assets: null, trustProxy: false, log: () => {} });
  server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => new Promise<void>((r) => server.close(() => r())));
const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("POST /v1/compare: same rules per column, an unreadable column is an error and not 'no powers', bounds enforced", async () => {
  const res = await post("/v1/compare", { cluster: "localnet", addresses: [a.mintMultisig, a.mintRevoked, a.mintT22] });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { columns: { address: string; paths?: { permission: string; constraint: { kind: string; m?: number } }[]; error?: unknown }[]; note: string };
  assert.equal(body.columns.length, 3);
  assert.deepEqual(body.columns[0]!.paths!.map((p) => [p.permission, p.constraint.kind, p.constraint.m]), [["can-mint", "threshold", 2]]);
  assert.deepEqual(body.columns[1]!.paths, [], "a revoked mint has no powers");
  assert.ok(body.columns[2]!.paths!.some((p) => p.permission === "can-transfer-any-holder"));
  assert.match(body.note, /Not a ranking or a score/);
  assert.equal((await post("/v1/compare", { cluster: "localnet", addresses: [a.mintT22] })).status, 400);
  assert.equal((await post("/v1/compare", { cluster: "localnet", addresses: new Array(6).fill(a.mintT22) })).status, 400);
  assert.equal((await post("/v1/compare", { cluster: "localnet", addresses: [a.mintT22, "BONK"] })).status, 400);
});

test("POST /v1/scenarios/evaluate: simulated result from a stored report; invalid scenarios and unknown reports refused", async () => {
  const scan = (await (await post("/v1/scans", { cluster: "localnet", address: a.mintMultisig })).json()) as { reportId: string };
  const one = await post("/v1/scenarios/evaluate", { reportId: scan.reportId, scenario: { kind: "signers-compromised", signers: [a.signer1] } });
  assert.equal(one.status, 200);
  const r = (await one.json()) as { simulated: boolean; paths: { attackerCanExercise: string }[] };
  assert.equal(r.simulated, true);
  assert.equal(r.paths[0]!.attackerCanExercise, "no");
  const all = (await (await post("/v1/scenarios/evaluate", { reportId: scan.reportId, scenario: { kind: "classical-signatures-broken" } })).json()) as typeof r;
  assert.equal(all.paths[0]!.attackerCanExercise, "yes");
  assert.equal((await post("/v1/scenarios/evaluate", { reportId: scan.reportId, scenario: { kind: "send-funds" } })).status, 400);
  assert.equal((await post("/v1/scenarios/evaluate", { reportId: scan.reportId, scenario: { kind: "signers-compromised", signers: ["not-an-address"] } })).status, 400);
  assert.equal((await post("/v1/scenarios/evaluate", { reportId: "0".repeat(64), scenario: { kind: "classical-signatures-broken" } })).status, 404);
  assert.notEqual((await post("/v1/scenarios/evaluate", { manifest: { forged: true }, scenario: { kind: "classical-signatures-broken" } })).status, 200);
});

test("GET /v1/authorities/{address}/exposure: scoped to the reports held, member of 2-of-3 is not 'alone'", async () => {
  await post("/v1/scans", { cluster: "localnet", address: a.mintMultisig });
  const res = await fetch(`${base}/v1/authorities/${a.signer1}/exposure?cluster=localnet`);
  assert.equal(res.status, 200);
  const r = (await res.json()) as { alone: unknown[]; asMember: { m: number; n: number; sufficientAlone: boolean }[]; corpus: { reports: number }; limits: string[] };
  assert.equal(r.alone.length, 0);
  assert.deepEqual([r.asMember[0]!.m, r.asMember[0]!.n, r.asMember[0]!.sufficientAlone], [2, 3, false]);
  assert.ok(r.corpus.reports >= 1);
  assert.ok(r.limits.some((l) => /Only the reports listed here/.test(l)));
  assert.equal((await fetch(`${base}/v1/authorities/nope/exposure?cluster=localnet`)).status, 400);
});
