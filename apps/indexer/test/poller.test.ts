import { test } from "node:test";
import assert from "node:assert/strict";
import { JobRunner, backoffDelay } from "../src/poller.ts";

test("jobs are idempotent, retried with backoff, and dead-lettered after the cap", async () => {
  const delays: number[] = [];
  const runner = new JobRunner<number>({ maxAttempts: 3, baseDelayMs: 100, sleep: async (ms) => void delays.push(ms) });
  let applied = 0;
  let flaky = 0;
  const handler = async (job: { key: string; payload: number }) => {
    if (job.key === "always-fails") throw new Error("boom");
    if (job.key === "flaky" && flaky++ < 2) throw new Error("try again");
    applied += job.payload;
  };
  const jobs = [{ key: "a", payload: 1 }, { key: "flaky", payload: 10 }, { key: "always-fails", payload: 100 }, { key: "a", payload: 1 }];
  const first = await runner.run(jobs, handler);
  assert.deepEqual(first.applied, ["a", "flaky"]);
  assert.deepEqual(first.skipped, ["a"]);
  assert.equal(first.deadLettered[0]!.key, "always-fails");
  assert.equal(applied, 11);
  assert.deepEqual(delays, [100, 200, 100, 200]);
  const second = await runner.run(jobs.slice(0, 2), handler);
  assert.deepEqual(second.skipped, ["a", "flaky"]);
  assert.equal(applied, 11, "replaying jobs does not apply them twice");
  assert.equal(backoffDelay(20, 100), 60_000);
});
