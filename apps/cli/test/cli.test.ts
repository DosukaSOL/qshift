import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, run } from "../src/main.ts";

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { out: (s) => out.push(s), err: (s) => err.push(s), env: {} });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("help, rules and capabilities need no network", async () => {
  assert.match((await cli()).out, /read-only evidence/);
  const rules = await cli("rules", "--json");
  assert.equal(rules.code, 0);
  assert.ok(JSON.parse(rules.out).rules.length > 20);
  const caps = await cli("capabilities");
  assert.match(caps.out, /recoveryKeyRegistry\s+announced\s+disabled/);
});

test("fixture scan writes a manifest that verify accepts and tampering is detected", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qshift-cli-"));
  const file = join(dir, "report.json");
  const scan = await cli("fixture", "3", "--out", file);
  assert.equal(scan.code, 0);
  assert.match(scan.out, /SYNTHETIC FIXTURE DATA/);
  assert.match(scan.out, /permanent delegate/i);
  const ok = await cli("verify", file);
  assert.equal(ok.code, 0);
  assert.match(ok.out, /PASSED/);
  // Refuses to overwrite an existing file.
  assert.equal((await cli("fixture", "3", "--out", file)).code, 1);

  const m = JSON.parse(readFileSync(file, "utf8"));
  m.report.findings.pop();
  writeFileSync(file, JSON.stringify(m));
  const bad = await cli("verify", file);
  assert.equal(bad.code, 2);
  assert.match(bad.out, /FAILED/);
  // A fixture manifest cannot be compared with a real cluster.
  assert.equal((await cli("verify", join(dir, "missing.json"))).code, 1);
});

test("bad input produces typed errors and a non-zero exit code", async () => {
  const cases: string[][] = [["scan"], ["scan", "nope"], ["scan", "11111111111111111111111111111111", "--cluster", "localnet"], ["scan", "11111111111111111111111111111111", "--rpc", "http://example.invalid"], ["bogus"], ["scan", "--nope"], ["verify"]];
  for (const argv of cases) {
    const r = await cli(...argv);
    assert.equal(r.code, 1, argv.join(" "));
    assert.match(r.err, /^error \[/);
  }
  assert.throws(() => parseArgs(["--rpc"]));
});

test("an RPC URL with a key in it is never echoed in errors", async () => {
  const r = await cli("scan", "11111111111111111111111111111111", "--rpc", "https://rpc.invalid/?api-key=SUPERSECRET");
  assert.equal(r.code, 1);
  assert.ok(!r.err.includes("SUPERSECRET") && !r.out.includes("SUPERSECRET"));
});

test("launch-check validates a config file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qshift-cli-"));
  const file = join(dir, "launch.json");
  writeFileSync(file, JSON.stringify({ cluster: "devnet", program: "spl-token", decimals: 6, initialSupply: "1000", mintAuthority: "11111111111111111111111111111111", freezeAuthority: null, revokeMintAuthorityAfterMint: false, revokeFreezeAuthority: false }));
  assert.equal((await cli("launch-check", file)).code, 0);
  writeFileSync(file, JSON.stringify({ decimals: 99 }));
  assert.equal((await cli("launch-check", file)).code, 2);
});

test("paths and whatif work offline on a saved report, mark results simulated, and refuse a tampered report", async () => {
  const dir = mkdtempSync(join(tmpdir(), "qshift-cli-"));
  const file = join(dir, "report.json");
  assert.equal((await cli("fixture", "3", "--out", file)).code, 0);
  const paths = await cli("paths", file, "--json");
  assert.equal(paths.code, 0);
  const list = JSON.parse(paths.out).paths as { id: string; permission: string; controller: string; constraint: { kind: string } }[];
  assert.ok(list.some((p) => p.permission === "can-transfer-any-holder"));
  const quantum = await cli("whatif", file, "--quantum");
  assert.equal(quantum.code, 0);
  assert.match(quantum.out, /^SIMULATED/);
  const single = list.find((p) => p.constraint.kind === "single-signer");
  if (single) assert.match((await cli("whatif", file, "--stolen", single.controller)).out, /YES/);
  assert.match((await cli("whatif", file, "--revoke", list[0]!.id)).out, /REMOVED/);
  assert.notEqual((await cli("whatif", file)).code, 0, "a scenario is required");
  assert.notEqual((await cli("whatif", file, "--stolen", "not-an-address")).code, 0);
  const tampered = JSON.parse(readFileSync(file, "utf8"));
  tampered.report.findings.pop();
  const bad = join(dir, "bad.json");
  writeFileSync(bad, JSON.stringify(tampered));
  assert.notEqual((await cli("paths", bad)).code, 0, "nothing is derived from a report that does not verify");
});
