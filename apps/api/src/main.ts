/**
 * Server entry point. Reads configuration from the environment, validates it, and
 * starts the read-only API plus the web app on one origin.
 */
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClusterId } from "@qshift/schemas";
import type { RpcAdapter } from "@qshift/core";
import { DEFAULT_ENDPOINTS, JsonRpcAdapter, assertSafeEndpoint } from "@qshift/solana-adapters";
import { createApp, type AppConfig } from "./app.ts";
import { loadStaticAssets } from "./static.ts";

export interface Env {
  host: string;
  port: number;
  rateLimitPerMin: number;
  fixtureMode: boolean;
  trustProxy: boolean;
  endpoints: Partial<Record<ClusterId, string>>;
}

/** Validates environment configuration. Throws with a message that names the variable, never its value. */
export function readEnv(env: Record<string, string | undefined>): Env {
  const int = (name: string, fallback: number, min: number, max: number): number => {
    const raw = env[name];
    if (raw === undefined || raw === "") return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer between ${min} and ${max}`);
    return n;
  };
  const flag = (name: string): boolean => {
    const raw = env[name];
    if (raw === undefined || raw === "" || raw === "0") return false;
    if (raw === "1") return true;
    throw new Error(`${name} must be 0 or 1`);
  };
  const fixtureMode = flag("QSHIFT_FIXTURE_MODE");
  if (fixtureMode && env.NODE_ENV === "production") {
    throw new Error("QSHIFT_FIXTURE_MODE cannot be enabled when NODE_ENV=production: fixture data must never be served as live data");
  }
  const endpoints: Partial<Record<ClusterId, string>> = {};
  const vars: [ClusterId, string][] = [["mainnet-beta", "QSHIFT_RPC_MAINNET"], ["devnet", "QSHIFT_RPC_DEVNET"], ["testnet", "QSHIFT_RPC_TESTNET"]];
  for (const [cluster, name] of vars) {
    const value = env[name] ?? DEFAULT_ENDPOINTS[cluster];
    if (!value) continue;
    try {
      assertSafeEndpoint(value);
    } catch {
      throw new Error(`${name} is not a valid HTTPS RPC endpoint`);
    }
    endpoints[cluster] = value;
  }
  return {
    host: env.QSHIFT_HOST ?? "127.0.0.1",
    port: int("QSHIFT_PORT", 8787, 0, 65535),
    rateLimitPerMin: int("QSHIFT_RATE_LIMIT_PER_MIN", 30, 1, 10_000),
    fixtureMode,
    trustProxy: flag("QSHIFT_TRUST_PROXY"),
    endpoints,
  };
}

export async function buildConfig(env: Env): Promise<AppConfig> {
  const adapters: Partial<Record<ClusterId, RpcAdapter>> = {};
  for (const [cluster, endpoint] of Object.entries(env.endpoints) as [ClusterId, string][]) {
    adapters[cluster] = new JsonRpcAdapter({ cluster, endpoint });
  }
  let fixtureDirectory: AppConfig["fixtureDirectory"] = [];
  if (env.fixtureMode) {
    // Loaded lazily so production never imports synthetic data.
    const fx = await import("@qshift/test-fixtures");
    const world = await fx.demoWorld();
    adapters.localnet = new fx.FixtureRpcAdapter(world.accounts);
    fixtureDirectory = world.directory;
  }
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  return {
    adapters,
    fixtureMode: env.fixtureMode,
    fixtureDirectory,
    rateLimitPerMin: env.rateLimitPerMin,
    now: () => new Date(),
    assets: loadStaticAssets(repoRoot),
    trustProxy: env.trustProxy,
    log: (line) => process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), ...line }) + "\n"),
  };
}

async function main(): Promise<void> {
  const env = readEnv(process.env);
  const app = createApp(await buildConfig(env));
  const server = createServer((req, res) => void app.handle(req, res));
  // Bound slow clients.
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 64;
  server.listen(env.port, env.host, () => {
    const mode = env.fixtureMode ? " — FIXTURE MODE: 'localnet' serves synthetic data" : "";
    process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level: "info", msg: `QSHIFT listening on http://${env.host}:${env.port}${mode}` }) + "\n");
  });
  const stop = () => server.close(() => process.exit(0));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    process.stderr.write(`QSHIFT failed to start: ${e instanceof Error ? e.message : "unknown error"}\n`);
    process.exit(1);
  });
}
