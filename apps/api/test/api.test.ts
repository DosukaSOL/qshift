import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { verifyManifest } from "@qshift/core";
import { allCapabilities } from "@qshift/protocol-adapters";
import { FixtureRpcAdapter, demoWorld } from "@qshift/test-fixtures";
import { createApp } from "../src/app.ts";
import { ROUTES, openApiDocument } from "../src/openapi.ts";
import { loadStaticAssets } from "../src/static.ts";
import { readEnv } from "../src/main.ts";

const world = await demoWorld();
const a = world.a;
const logs: Record<string, unknown>[] = [];
let server: Server;
let base = "";
let clock = new Date("2026-12-05T10:00:00.000Z");
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

before(async () => {
  const app = createApp({
    adapters: { localnet: new FixtureRpcAdapter(world.accounts) },
    fixtureMode: true,
    fixtureDirectory: world.directory,
    rateLimitPerMin: 12,
    now: () => clock,
    assets: loadStaticAssets(repoRoot),
    trustProxy: false,
    log: (l) => logs.push(l),
  });
  server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => new Promise<void>((r) => server.close(() => r())));

const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers });
const post = (path: string, body: unknown, type = "application/json") => fetch(base + path, { method: "POST", headers: { "content-type": type }, body: typeof body === "string" ? body : JSON.stringify(body) });
const tick = (seconds: number) => (clock = new Date(clock.getTime() + seconds * 1000));

test("scan endpoint returns a manifest that verifies and reproduces core output", async () => {
  const res = await post("/v1/scans", { cluster: "localnet", address: a.mintT22 });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.freshness.fixtureData, true);
  assert.equal(body.reportId, body.manifest.digest.value);
  const v = await verifyManifest(body.manifest, { now: () => clock, knownCapabilities: allCapabilities() });
  assert.equal(v.ok, true);
  assert.ok(body.manifest.report.findings.some((f: { ruleId: string }) => f.ruleId === "QS-T22-001"));

  const again = await get(`/v1/reports/${body.reportId}`);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).digest.value, body.reportId);
  const cached = await get(`/v1/reports/${body.reportId}`, { "if-none-match": `"${body.reportId}"` });
  assert.equal(cached.status, 304);
});

test("readiness and dependency endpoints validate the kind of address", async () => {
  tick(120);
  assert.equal((await get(`/v1/tokens/${a.mintActive}/readiness?cluster=localnet`)).status, 200);
  const notMint = await get(`/v1/tokens/${a.alice}/readiness?cluster=localnet`);
  assert.equal(notMint.status, 400);
  assert.equal((await notMint.json()).error.code, "invalid-input");
  assert.equal((await get(`/v1/programs/${a.hookProgram}/readiness?cluster=localnet`)).status, 200);
  const deps = await (await get(`/v1/accounts/${a.mintMultisig}/dependencies?cluster=localnet&limit=2`)).json();
  assert.equal(deps.nodes.length, 2);
  assert.equal(deps.truncated, true);
});

test("invalid input gets a typed 4xx, never a 500", async () => {
  tick(120);
  const cases: [Promise<Response>, number, string][] = [
    [post("/v1/scans", { cluster: "localnet", address: "not-an-address" }), 400, "invalid-input"],
    [post("/v1/scans", { cluster: "moonnet", address: a.alice }), 400, "invalid-input"],
    [post("/v1/scans", "{not json"), 400, "invalid-input"],
    [post("/v1/scans", [1, 2]), 400, "invalid-input"],
    [post("/v1/scans", { cluster: "localnet", address: a.alice }, "text/plain"), 400, "invalid-input"],
    [post("/v1/scans", { cluster: "devnet", address: a.alice }), 503, "unavailable"],
    [get("/v1/reports/zzz"), 400, "invalid-input"],
    [get("/v1/reports/" + "0".repeat(64)), 404, "not-found"],
    [get("/v1/nope"), 404, "not-found"],
    [get(`/v1/accounts/${a.alice}/readiness?cluster=__proto__`), 400, "invalid-input"],
    [post("/v1/verify", { manifest: "x".repeat(5 * 1024 * 1024) }), 413, "too-large"],
    [fetch(base + "/v1/scans", { method: "DELETE" }), 400, "invalid-input"],
  ];
  for (const [p, status, code] of cases) {
    const res = await p;
    assert.equal(res.status, status);
    const body = await res.json();
    assert.equal(body.error.code, code);
    assert.ok(typeof body.error.requestId === "string");
  }
});

test("blocked features refuse with a typed error instead of faking success", async () => {
  const reg = await get(`/v1/accounts/${a.alice}/registrations?cluster=localnet`);
  assert.equal(reg.status, 501);
  assert.equal((await reg.json()).error.code, "unsupported");
  assert.equal((await post("/v1/webhooks", { url: "https://example.invalid" })).status, 501);
  const metrics = await (await get("/v1/network/metrics?cluster=localnet")).json();
  for (const m of metrics.metrics) {
    assert.equal(m.value, null);
    assert.equal(m.state, "not-available");
  }
});

test("verify endpoint: tampered manifests fail, live comparison works", async () => {
  tick(120);
  const { manifest } = await (await post("/v1/scans", { cluster: "localnet", address: a.mintActive })).json();
  const ok = await (await post("/v1/verify", { manifest, compareLive: true })).json();
  assert.equal(ok.verification.ok, true);
  assert.equal(ok.live.identical, true);
  manifest.report.summary.text = "edited";
  const bad = await (await post("/v1/verify", { manifest, compareLive: true })).json();
  assert.equal(bad.verification.ok, false);
  assert.equal(bad.live, null);
});

test("migration plan is read-only and blocks PQ steps on capability", async () => {
  tick(120);
  const { reportId, manifest } = await (await post("/v1/scans", { cluster: "localnet", address: a.alice })).json();
  const plan = await (await post("/v1/migration/plans", { reportId, statedKeyOrigin: "seed-phrase" })).json();
  assert.equal(plan.readOnly, true);
  assert.ok(plan.steps.some((s: { category: string }) => s.category === "classical-hygiene"));
  const pq = plan.steps.filter((s: { id: string }) => s.id.startsWith("pq:register:"));
  assert.ok(pq.length >= 1);
  assert.ok(pq.every((s: { state: string; blockedBy: string | null }) => s.state === "blocked-by-capability" && s.blockedBy));
  assert.ok(!JSON.stringify(plan).includes("transaction\":"));
  manifest.report.findings = [];
  assert.equal((await post("/v1/migration/plans", { manifest })).status, 422);
  assert.equal((await post("/v1/migration/plans", { reportId, statedKeyOrigin: "tea-leaves" })).status, 400);
});

test("launch validator: invalid configuration rejected, revocation cannot happen accidentally", async () => {
  const good = { cluster: "devnet", program: "spl-token", decimals: 6, initialSupply: "1000000", mintAuthority: a.team, freezeAuthority: null, revokeMintAuthorityAfterMint: false, revokeFreezeAuthority: false };
  const ok = await (await post("/v1/launch/validate", { config: good })).json();
  assert.equal(ok.valid, true);
  assert.equal(ok.executable, false);
  assert.equal(ok.baseUnits, "1000000000000");
  const accidental = await (await post("/v1/launch/validate", { config: { ...good, revokeMintAuthorityAfterMint: true } })).json();
  assert.equal(accidental.valid, false);
  assert.ok(accidental.issues.some((i: { message: string }) => /irreversible/i.test(i.message)));
  const acked = await (await post("/v1/launch/validate", { config: { ...good, revokeMintAuthorityAfterMint: true, acknowledgeIrreversible: ["revoke-mint-authority"] } })).json();
  assert.equal(acked.valid, true);
  assert.ok(acked.steps.some((s: { irreversible: boolean; action: string }) => s.irreversible && /Revoke the mint authority/.test(s.action)));
  for (const bad of [{ ...good, decimals: 19 }, { ...good, initialSupply: "1e9" }, { ...good, initialSupply: "99999999999999999999", decimals: 9 }, { ...good, mintAuthority: "x" }, { ...good, program: "token-2022", permanentDelegate: a.team }, { ...good, permanentDelegate: a.team, acknowledgePermanentDelegate: true }, null, "str"]) {
    assert.equal((await (await post("/v1/launch/validate", { config: bad })).json()).valid, false);
  }
});

test("quota is enforced per client and reported as 429", async () => {
  tick(300);
  let limited = 0;
  for (let i = 0; i < 20; i++) {
    const res = await post("/v1/verify", { manifest: {} });
    if (res.status === 429) {
      limited++;
      assert.equal(res.headers.get("retry-after"), "60");
    }
  }
  assert.ok(limited >= 6, `expected rate limiting, saw ${limited}`);
  tick(300);
});

test("security headers, CORS and static serving", async () => {
  const res = await get("/");
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy")!;
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(csp));
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  const html = await res.text();
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html), "no inline scripts");
  assert.ok(!/https?:\/\/(?!explorer\.solana\.com)/.test(html.replace(/xmlns="[^"]+"/g, "")), "no third-party resources in the shell");
  assert.equal((await get("/scan/localnet/" + a.alice)).status, 200);
  const mod = await get("/m/core/index.ts");
  assert.match(mod.headers.get("content-type")!, /javascript/);
  const js = await mod.text();
  assert.ok(!/(from|import)\s*\(?\s*["']@qshift\//.test(js), "workspace imports are rewritten to served paths");
  assert.match(js, /from "\/m\/rules\/index\.ts"/);
  for (const p of ["/../package.json", "/m/../../package.json", "/.env", "/m/api/app.ts", "/m/test-fixtures/index.ts", "/%2e%2e/%2e%2e/etc/passwd", "/scan/../../etc/passwd"]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 404, p);
  }
  const api = await get("/v1/capabilities");
  assert.equal(api.headers.get("access-control-allow-origin"), "*");
  assert.equal(api.headers.get("cache-control"), "no-store");
  const pre = await fetch(base + "/v1/scans", { method: "OPTIONS" });
  assert.equal(pre.status, 204);
});

test("OpenAPI lists exactly the routes that are served", async () => {
  const doc = openApiDocument() as { openapi: string; paths: Record<string, Record<string, unknown>> };
  assert.equal(doc.openapi, "3.1.0");
  const sample = (p: string) => p.replace("{address}", a.mintActive!).replace("{id}", "0".repeat(64));
  tick(300);
  for (const r of ROUTES) {
    assert.ok(doc.paths[r.path]?.[r.method], `${r.method} ${r.path} missing from document`);
    assert.ok(r.match.test(sample(r.path)));
    const res = r.method === "get" ? await get(sample(r.path) + (r.query?.includes("cluster") ? "?cluster=localnet" : "")) : await post(sample(r.path), {});
    const allowed = new Set([...(r.status ?? [200]), 400, 422]);
    assert.ok(allowed.has(res.status), `${r.method} ${r.path} returned ${res.status}`);
    await res.arrayBuffer();
  }
  assert.equal(Object.values(doc.paths).reduce((n, ops) => n + Object.keys(ops).length, 0), ROUTES.length);
});

test("logs contain no addresses, query strings or client identifiers", () => {
  const text = JSON.stringify(logs);
  assert.ok(logs.length > 20);
  for (const address of Object.values(a)) assert.ok(!text.includes(address!), "address leaked into logs");
  assert.ok(!text.includes("127.0.0.1") && !text.includes("cluster="));
});

test("configuration: fixture mode is refused in production and bad values are named, not echoed", () => {
  assert.throws(() => readEnv({ QSHIFT_FIXTURE_MODE: "1", NODE_ENV: "production" }), /cannot be enabled when NODE_ENV=production/);
  assert.equal(readEnv({ QSHIFT_FIXTURE_MODE: "1" }).fixtureMode, true);
  assert.equal(readEnv({}).fixtureMode, false);
  const secretUrl = "http://rpc.example.invalid/?api-key=SECRET123";
  try {
    readEnv({ QSHIFT_RPC_MAINNET: secretUrl });
    assert.fail("plain http must be rejected");
  } catch (e) {
    assert.match((e as Error).message, /QSHIFT_RPC_MAINNET/);
    assert.ok(!(e as Error).message.includes("SECRET123"));
  }
  assert.throws(() => readEnv({ QSHIFT_PORT: "99999" }), /QSHIFT_PORT/);
});
