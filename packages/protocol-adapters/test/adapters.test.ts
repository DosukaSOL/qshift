import { test } from "node:test";
import assert from "node:assert/strict";
import { CLUSTERS, type ClusterId } from "@qshift/schemas";
import { QshiftError } from "@qshift/core";
import { MockRegistryAdapter } from "@qshift/test-fixtures";
import { JsonRpcAdapter, assertSafeEndpoint } from "@qshift/solana-adapters";
import { MILESTONES, SOURCES, UnavailableRegistryAdapter, allCapabilities, getCapability, pulseMetrics, registryAdapterFor, writesEnabled } from "../src/index.ts";

const unsupported = (e: unknown) => e instanceof QshiftError && e.code === "unsupported";

test("every registry operation on every cluster refuses with a typed error", async () => {
  for (const cluster of CLUSTERS) {
    const adapter = registryAdapterFor(cluster);
    assert.ok(adapter instanceof UnavailableRegistryAdapter);
    assert.equal(adapter.kind, "unavailable");
    assert.equal((await adapter.discover()).enabled, false);
    await assert.rejects(adapter.readRegistration("x"), unsupported);
    await assert.rejects(adapter.buildRegistrationIntent({ account: "a", scheme: "s", feePayer: "f" }), unsupported);
    await assert.rejects(adapter.simulate({} as never), unsupported);
    await assert.rejects(adapter.observeConfirmation("sig"), unsupported);
    await assert.rejects(adapter.verifyReceipt({ cluster, account: "a", slot: 1 }), unsupported);
    assert.equal(writesEnabled(cluster), false);
  }
});

test("the mock adapter cannot be constructed for a real cluster", async () => {
  for (const cluster of ["mainnet-beta", "devnet", "testnet"] as ClusterId[]) {
    assert.throws(() => new MockRegistryAdapter({ cluster, acknowledgeMock: true }), unsupported);
  }
  assert.throws(() => new MockRegistryAdapter({ cluster: "localnet", acknowledgeMock: false as never }), unsupported);
  const mock = new MockRegistryAdapter({ cluster: "localnet", acknowledgeMock: true });
  assert.equal(mock.kind, "mock");
  const intent = await mock.buildRegistrationIntent({ account: "acct", scheme: "falcon-512", feePayer: "payer" });
  assert.match(intent.humanReadableEffects[0]!, /^MOCK/);
  assert.equal((await mock.simulate(intent)).ok, true);
  assert.equal((await mock.simulate({ ...intent, programIds: ["something-else"] })).ok, false);
  await mock.observeConfirmation();
  assert.equal((await mock.verifyReceipt({ cluster: "mainnet-beta", account: "acct", slot: 1 })).ok, false, "wrong cluster");
  assert.equal((await mock.verifyReceipt({ cluster: "localnet", account: "acct", slot: 999 })).ok, false, "stale or future state");
  assert.equal((await mock.verifyReceipt({ cluster: "localnet", account: "acct", slot: 1 })).ok, true);
});

test("capabilities default to disabled and every claim cites a known source", () => {
  const ids = new Set(SOURCES.map((s) => s.id));
  for (const cap of allCapabilities()) {
    assert.deepEqual(cap.transactionSignatureSchemes, ["Ed25519"]);
    assert.equal(cap.observedSlot, null);
    for (const f of Object.values(cap.features)) {
      assert.equal(f.enabled, false);
      assert.notEqual(f.state, "activated-verified");
      assert.ok(f.sourceIds.length > 0 && f.sourceIds.every((id) => ids.has(id)));
    }
  }
  for (const m of MILESTONES) assert.ok(m.sourceIds.every((id) => ids.has(id)));
  const copy = getCapability("devnet");
  copy.features.recoveryKeyRegistry.enabled = true;
  assert.equal(getCapability("devnet").features.recoveryKeyRegistry.enabled, false, "callers cannot mutate the manifest");
  for (const s of SOURCES) assert.match(s.url, /^https:\/\//);
});

test("registry metrics before activation are not available, not zero", () => {
  for (const m of pulseMetrics("mainnet-beta")) {
    assert.equal(m.value, null);
    assert.equal(m.state, "not-available");
  }
});

test("RPC adapter: endpoint policy, response validation, bounded size, no key leakage", async () => {
  assert.throws(() => assertSafeEndpoint("http://example.com"), (e) => e instanceof QshiftError && e.code === "invalid-input");
  assert.throws(() => assertSafeEndpoint("file:///etc/passwd"));
  assert.throws(() => assertSafeEndpoint("javascript:alert(1)"));
  assert.ok(assertSafeEndpoint("http://127.0.0.1:8899"));
  assert.ok(assertSafeEndpoint("https://rpc.example.invalid/?api-key=k"));

  const reply = (body: unknown, status = 200) => (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as typeof fetch;
  const mk = (f: typeof fetch) => new JsonRpcAdapter({ cluster: "devnet", endpoint: "https://rpc.example.invalid/?api-key=TOPSECRET", fetch: f, maxResponseBytes: 2000 });
  const opts = { commitment: "finalized" as const, maxBytes: 64 };
  const addr = "11111111111111111111111111111111";
  const good = { jsonrpc: "2.0", id: 1, result: { context: { slot: 5 }, value: [{ owner: addr, executable: false, lamports: 10, data: ["AAEC", "base64"], space: 3 }, null] } };
  const res = await mk(reply(good)).getMultipleAccounts([addr, addr], opts);
  assert.equal(res.slot, 5);
  assert.deepEqual([...res.accounts[0]!.data], [0, 1, 2]);
  assert.equal(res.accounts[1], null);

  const malformed: unknown[] = [
    "not json",
    { result: { context: {}, value: [] } },
    { result: { context: { slot: -1 }, value: [] } },
    { result: { context: { slot: 1 }, value: {} } },
    { result: { context: { slot: 1 }, value: [{ owner: "bad", executable: false, lamports: 1, data: ["", "base64"] }] } },
    { result: { context: { slot: 1 }, value: [{ owner: addr, executable: "no", lamports: 1, data: ["", "base64"] }] } },
    { result: { context: { slot: 1 }, value: [{ owner: addr, executable: false, lamports: 1.5, data: ["", "base64"] }] } },
    { result: { context: { slot: 1 }, value: [{ owner: addr, executable: false, lamports: 1, data: ["", "base58"] }] } },
    { result: { context: { slot: 1 }, value: [{ owner: addr, executable: false, lamports: 1, data: ["!!!!", "base64"] }] } },
    { result: { context: { slot: 1 }, value: [{ owner: addr, executable: false, lamports: 1, data: ["A".repeat(400), "base64"] }] } },
    { error: { code: -32000, message: "https://rpc.example.invalid/?api-key=TOPSECRET exploded" } },
    "x".repeat(5000),
  ];
  for (const body of malformed) {
    await assert.rejects(mk(reply(body)).getMultipleAccounts([addr], opts), (e) => e instanceof QshiftError && !e.message.includes("TOPSECRET"));
  }
  await assert.rejects(mk(reply({}, 429)).getGenesisHash(), (e) => e instanceof QshiftError && e.code === "rate-limited");
  await assert.rejects(mk(reply({}, 500)).getGenesisHash(), (e) => e instanceof QshiftError && e.code === "unavailable");
  const throwing = (async () => { throw new Error("connect ECONNREFUSED https://rpc.example.invalid/?api-key=TOPSECRET"); }) as typeof fetch;
  await assert.rejects(mk(throwing).getGenesisHash(), (e) => e instanceof QshiftError && e.code === "unavailable" && !e.message.includes("TOPSECRET"));
  await assert.rejects(mk(reply({ result: "not-a-hash" })).getGenesisHash(), (e) => e instanceof QshiftError && e.code === "malformed");
});
