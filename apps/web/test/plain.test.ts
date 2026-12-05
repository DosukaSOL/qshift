import { test } from "node:test";
import assert from "node:assert/strict";
import { scan } from "@qshift/core";
import { getCapability } from "@qshift/protocol-adapters";
import { FixtureRpcAdapter, demoWorld } from "@qshift/test-fixtures";
import { plainSummary, type PlainSummary } from "../src/plain.ts";

const world = await demoWorld();
const a = world.a;
async function summarize(address: string, adapterOpts = {}): Promise<PlainSummary> {
  const m = await scan(new FixtureRpcAdapter(new Map(world.accounts), adapterOpts), getCapability("localnet"), { cluster: "localnet", target: address, now: () => new Date("2026-12-05T10:00:00Z") });
  return plainSummary(m.report, false);
}
const answer = (s: PlainSummary, q: RegExp) => s.answers.find((x) => q.test(x.question))!;

test("a wallet gets direct answers: migrate, protected, wrong, what to do", async () => {
  const s = await summarize(a.alice!);
  assert.equal(s.kind, "Wallet");
  assert.equal(answer(s, /migrate now/).answer, "No");
  assert.equal(answer(s, /migrate now/).tone, "ok");
  assert.equal(answer(s, /quantum-proof today/).answer, "Not yet");
  assert.equal(answer(s, /anything wrong/).answer, "1 thing to review");
  assert.match(s.headline, /Nothing urgent/);
  assert.equal(s.tone, "look");
  assert.equal(s.notes[0]!.title, "An app can still spend from this wallet");

  const clean = await summarize(a.team!);
  assert.equal(clean.headline, "Nothing to do today");
  assert.equal(clean.tone, "ok");
  assert.equal(answer(clean, /anything wrong/).answer, "No");

  const unused = await summarize(a.unfunded!);
  assert.equal(unused.tone, "ok");
  assert.match(unused.headline, /Nothing here yet/);
});

test("tokens: green when nothing is held, amber for admin powers, red for a permanent delegate", async () => {
  const revoked = await summarize(a.mintRevoked!);
  assert.equal(revoked.tone, "ok");
  assert.equal(answer(revoked, /more be created/).answer, "No");
  assert.equal(revoked.good.length, 2);

  const active = await summarize(a.mintActive!);
  assert.equal(active.tone, "look");
  assert.equal(answer(active, /more be created/).answer, "Yes");
  assert.equal(answer(active, /frozen/).answer, "Yes");
  assert.equal(answer(active, /take holders/).answer, "No");

  const risky = await summarize(a.mintT22!);
  assert.equal(risky.tone, "danger");
  assert.equal(risky.notes[0]!.tone, "danger");
  assert.equal(answer(risky, /take holders/).tone, "danger");
  assert.equal(answer(risky, /migrate/).answer, "No");
});

test("programs, unknown accounts and failed reads are explained without alarm", async () => {
  assert.equal((await summarize(a.hookProgram!)).tone, "look");
  assert.equal((await summarize(a.frozenProgram!)).tone, "ok");
  assert.equal((await summarize(a.v4Program!)).tone, "unknown");
  assert.equal((await summarize(a.foreign!)).tone, "unknown");
  const failed = await summarize(a.alice!, { failMethods: ["getMultipleAccounts"] });
  assert.equal(failed.tone, "unknown");
  assert.match(failed.headline, /couldn’t read/);
  assert.equal(failed.incomplete, true);
});

test("the plain wording never promises safety and never tells anyone to move funds", async () => {
  for (const entry of world.directory) {
    const s = await summarize(entry.address);
    const text = JSON.stringify(s);
    assert.ok(!/quantum-safe|is safe|are safe|guarantee/i.test(text), entry.label);
    assert.ok(!/(?<!n’t |not |Don’t |don’t )move (your )?funds/i.test(text.replace(/Do not move funds|Don’t move funds|urging you to move funds/g, "")), entry.label);
    assert.ok(s.headline.length <= 70, `${entry.label}: headline is short`);
    for (const x of s.answers) assert.ok(x.answer.length <= 20, `${entry.label}: “${x.answer}” is short`);
  }
});
