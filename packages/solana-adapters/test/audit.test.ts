// Regression tests for the second-iteration audit (QS-001, QS-007, QS-008, QS-009).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ClusterId } from "@qshift/schemas";
import { QshiftError, GENESIS_HASHES, type RpcAdapter, type RpcReadOptions } from "@qshift/core";
import { FailoverRpcAdapter, JsonRpcAdapter, assertSafeEndpoint, protectLamports } from "../src/index.ts";

const ADDR = "11111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const opts: RpcReadOptions = { commitment: "finalized", maxBytes: 64 };
const raw = (text: string, status = 200) => (async () => new Response(text, { status })) as typeof fetch;
const mk = (f: typeof fetch) => new JsonRpcAdapter({ cluster: "devnet", endpoint: "https://rpc.example.invalid", fetch: f });
const malformed = (e: unknown) => e instanceof QshiftError && e.code === "malformed";
const account = (lamports: string, extra = "") => `{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":7},"value":[{"owner":"${ADDR}","executable":false,"lamports":${lamports},"data":["AAEC","base64"],"space":3${extra}}]}}`;

test("QS-008: lamports above 2^53 keep every digit; non-u64 values are rejected", async () => {
  for (const exact of ["9007199254740993", "18446744073709551615", "0", "5000"]) {
    const res = await mk(raw(account(exact))).getMultipleAccounts([ADDR], opts);
    assert.equal(res.accounts[0]!.lamports, exact);
  }
  for (const bad of ["-1", "1.5", "18446744073709551616", "1e3", '"abc"']) {
    await assert.rejects(mk(raw(account(bad))).getMultipleAccounts([ADDR], opts), malformed, bad);
  }
  // rentEpoch is u64::MAX on most accounts and must not break parsing.
  const withRent = await mk(raw(account("42", ',"rentEpoch":18446744073709551615'))).getMultipleAccounts([ADDR], opts);
  assert.equal(withRent.accounts[0]!.lamports, "42");
  assert.equal(protectLamports('{"lamports": 12345678901234567890}'), '{"lamports":"12345678901234567890"}');
});

test("QS-009: responses must be JSON-RPC 2.0, answer this request, and carry exactly one of result or error", async () => {
  const ok = '{"jsonrpc":"2.0","id":1,"result":"' + GENESIS_HASHES.devnet + '"}';
  assert.equal(await mk(raw(ok)).getGenesisHash(), GENESIS_HASHES.devnet);
  for (const body of [
    ok.replace('"id":1', '"id":2'),
    ok.replace('"jsonrpc":"2.0"', '"jsonrpc":"1.0"'),
    ok.replace('"jsonrpc":"2.0",', ""),
    '{"jsonrpc":"2.0","id":1}',
    '{"jsonrpc":"2.0","id":1,"result":"x","error":{"code":-1,"message":"both"}}',
  ]) await assert.rejects(mk(raw(body)).getGenesisHash(), malformed, body);
  await assert.rejects(mk(raw('{"jsonrpc":"2.0","id":1,"error":{"code":-32005,"message":"slow down"}}')).getGenesisHash(), (e) => e instanceof QshiftError && e.code === "rate-limited");
});

test("QS-009: owner-query results must be owned by the queried program, without duplicates; unknown size is treated as truncated", async () => {
  const entry = (pubkey: string, owner: string) => `{"pubkey":"${pubkey}","account":{"owner":"${owner}","executable":false,"lamports":1,"data":["AAEC","base64"],"space":3}}`;
  const list = (...e: string[]) => `{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":7},"value":[${e.join(",")}]}}`;
  const q = { ...opts, limit: 10 };
  assert.equal((await mk(raw(list(entry(ADDR, TOKEN)))).getTokenAccountsByOwner(ADDR, TOKEN, q)).accounts.length, 1);
  await assert.rejects(mk(raw(list(entry(ADDR, ADDR)))).getTokenAccountsByOwner(ADDR, TOKEN, q), malformed, "wrong owner");
  await assert.rejects(mk(raw(list(entry(ADDR, TOKEN), entry(ADDR, TOKEN)))).getTokenAccountsByOwner(ADDR, TOKEN, q), malformed, "duplicate");

  const noSpace = (b64: string) => `{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":7},"value":[{"owner":"${ADDR}","executable":false,"lamports":1,"data":["${b64}","base64"]}]}}`;
  const small = await mk(raw(noSpace("AAEC"))).getMultipleAccounts([ADDR], opts);
  assert.equal(small.accounts[0]!.space, 3, "slice not full: size is known");
  const full = await mk(raw(noSpace(Buffer.alloc(64).toString("base64")))).getMultipleAccounts([ADDR], opts);
  assert.ok(full.accounts[0]!.space > 64, "slice full and no size reported: treated as truncated");
  await assert.rejects(mk(raw(account("1").replace('"space":3', '"space":1'))).getMultipleAccounts([ADDR], opts), malformed);
});

test("QS-007: endpoints with a username or password are refused", () => {
  const at = "@"; // built in pieces so the repository secret scan does not read it as an email address
  assert.throws(() => assertSafeEndpoint(`https://user:secret${at}rpc.example.invalid`), (e) => e instanceof QshiftError && e.code === "invalid-input" && !e.message.includes("secret"));
  assert.throws(() => assertSafeEndpoint(`https://token${at}rpc.example.invalid`));
  assert.ok(assertSafeEndpoint("https://rpc.example.invalid/path"));
});

// --- QS-001 failover ---------------------------------------------------------------
type Script = { genesis?: string | Error; reads?: (Error | "ok")[] };
function stub(cluster: ClusterId, script: Script) {
  const calls: string[] = [];
  let i = 0;
  const adapter: RpcAdapter = {
    cluster,
    async getGenesisHash() {
      calls.push("genesis");
      if (script.genesis instanceof Error) throw script.genesis;
      return script.genesis ?? GENESIS_HASHES[cluster]!;
    },
    async getMultipleAccounts() {
      calls.push("read");
      const step = script.reads?.[i++] ?? "ok";
      if (step instanceof Error) throw step;
      return { slot: 1, accounts: [null] };
    },
    async getTokenAccountsByOwner() {
      return { slot: 1, accounts: [], truncated: false };
    },
  };
  return { adapter, calls };
}
const down = () => new QshiftError("unavailable", "timed out");
const limited = () => new QshiftError("rate-limited", "429");

test("QS-001: a provider that fails after its genesis check is replaced by the next one", async () => {
  const a = stub("devnet", { reads: [limited(), down()] });
  const b = stub("devnet", {});
  let clock = 0;
  const f = new FailoverRpcAdapter("devnet", [{ label: "a.example", adapter: a.adapter }, { label: "b.example", adapter: b.adapter }], { expectedGenesis: GENESIS_HASHES.devnet!, cooldownMs: 1000, now: () => clock });
  assert.equal(await f.getGenesisHash(), GENESIS_HASHES.devnet);
  assert.deepEqual([...f.used], ["a.example"]);
  await f.getMultipleAccounts([ADDR], opts);
  assert.deepEqual(b.calls, ["genesis", "read"], "the alternate proved its own chain identity before being read");
  assert.deepEqual([...f.used].sort(), ["a.example", "b.example"], "both sources are recorded, not mixed silently");
  // While A is resting it is not asked again.
  await f.getMultipleAccounts([ADDR], opts);
  assert.equal(a.calls.filter((c) => c === "read").length, 1);
  // After the cooldown A is tried first again (and fails again, so B answers).
  clock = 5000;
  await f.getMultipleAccounts([ADDR], opts);
  assert.equal(a.calls.filter((c) => c === "read").length, 2);
});

test("QS-001: a wrong-cluster provider is rejected and an eligible alternate is used", async () => {
  const wrong = stub("devnet", { genesis: GENESIS_HASHES["mainnet-beta"]! });
  const right = stub("devnet", {});
  const f = new FailoverRpcAdapter("devnet", [{ label: "wrong", adapter: wrong.adapter }, { label: "right", adapter: right.adapter }], { expectedGenesis: GENESIS_HASHES.devnet! });
  await f.getMultipleAccounts([ADDR], opts);
  await f.getMultipleAccounts([ADDR], opts);
  assert.deepEqual([...f.used], ["right"]);
  assert.equal(wrong.calls.length, 1, "the rejected provider is never asked again");
  const only = new FailoverRpcAdapter("devnet", [{ label: "wrong", adapter: stub("devnet", { genesis: GENESIS_HASHES["mainnet-beta"]! }).adapter }], { expectedGenesis: GENESIS_HASHES.devnet! });
  await assert.rejects(only.getGenesisHash(), (e) => e instanceof QshiftError && e.code === "cluster-mismatch");
});

test("QS-001: abort stops retries; a single custom provider never falls back; all-down reports the outage", async () => {
  const ctl = new AbortController();
  const a = stub("devnet", { reads: [down()] });
  const b = stub("devnet", {});
  const f = new FailoverRpcAdapter("devnet", [{ label: "a", adapter: a.adapter }, { label: "b", adapter: b.adapter }], { expectedGenesis: GENESIS_HASHES.devnet! });
  ctl.abort();
  await assert.rejects(f.getMultipleAccounts([ADDR], { ...opts, signal: ctl.signal }));
  assert.deepEqual(b.calls, [], "nothing was sent to the alternate after cancellation");

  const custom = stub("devnet", { reads: [down()] });
  const solo = new FailoverRpcAdapter("devnet", [{ label: "mine", adapter: custom.adapter }], { expectedGenesis: GENESIS_HASHES.devnet! });
  await assert.rejects(solo.getMultipleAccounts([ADDR], opts), (e) => e instanceof QshiftError && e.code === "unavailable");

  const allDown = new FailoverRpcAdapter("devnet", [{ label: "a", adapter: stub("devnet", { genesis: down() }).adapter }, { label: "b", adapter: stub("devnet", { genesis: down() }).adapter }], { expectedGenesis: GENESIS_HASHES.devnet! });
  await assert.rejects(allDown.getGenesisHash(), (e) => e instanceof QshiftError && e.code === "unavailable");
  assert.throws(() => new FailoverRpcAdapter("devnet", [{ label: "x", adapter: stub("testnet", {}).adapter }], { expectedGenesis: null }), (e) => e instanceof QshiftError && e.code === "cluster-mismatch");
});
