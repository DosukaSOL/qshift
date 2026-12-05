import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { QshiftError } from "@qshift/core";
import { allCapabilities, getCapability } from "@qshift/protocol-adapters";
import { FixtureRpcAdapter, demoWorld } from "@qshift/test-fixtures";
import { createApp } from "../../../apps/api/src/app.ts";
import { QshiftClient, scanWithOwnProvider, verifyLocally } from "../src/index.ts";

const world = await demoWorld();
let server: Server;
let client: QshiftClient;

before(async () => {
  const app = createApp({ adapters: { localnet: new FixtureRpcAdapter(world.accounts) }, fixtureMode: true, fixtureDirectory: world.directory, rateLimitPerMin: 1000, now: () => new Date(), assets: null, trustProxy: false, log: () => {} });
  server = createServer((req, res) => void app.handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  client = new QshiftClient({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
});
after(() => new Promise<void>((r) => server.close(() => r())));

test("SDK results over HTTP reproduce the local engine's output", async () => {
  const remote = await client.scan("localnet", world.a.mintT22!);
  const local = await scanWithOwnProvider(new FixtureRpcAdapter(world.accounts), getCapability("localnet"), world.a.mintT22!);
  assert.deepEqual(remote.manifest.report, local.report);
  assert.equal((await verifyLocally(remote.manifest, allCapabilities())).ok, true);
  assert.equal((await client.verify(remote.manifest)).verification.ok, true);
  assert.equal((await client.report(remote.reportId)).digest.value, remote.reportId);
  assert.equal((await client.readiness("tokens", "localnet", world.a.mintT22!)).report.targetKind, "mint");
  assert.equal((await client.migrationPlan(remote.reportId)).readOnly, true);
  assert.equal((await client.networkMetrics("localnet")).metrics[0]!.value, null);
  assert.ok((await client.dependencies("localnet", world.a.mintT22!)).edges.length > 0);
});

test("SDK surfaces typed errors and refuses unsafe configuration", async () => {
  await assert.rejects(client.readiness("tokens", "localnet", world.a.alice!), (e) => e instanceof QshiftError && e.code === "invalid-input");
  await assert.rejects(client.scan("devnet", world.a.alice!), (e) => e instanceof QshiftError && e.code === "unavailable");
  assert.throws(() => client.report("nope"), (e) => e instanceof QshiftError && e.code === "invalid-input");
  await assert.rejects(async () => client.scan("localnet", "bad"), (e) => e instanceof QshiftError && e.code === "invalid-input");
  assert.throws(() => new QshiftClient({ baseUrl: "http://example.com" }), (e) => e instanceof QshiftError);
});
