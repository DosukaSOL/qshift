/**
 * Static-site backend. Implements, inside the browser, the same operations the
 * QSHIFT API serves, by calling the open-source engine directly. There is no QSHIFT
 * server in this mode: the browser reads public chain data from a public RPC
 * endpoint (or one the visitor configures) and everything else is local.
 *
 * Still read-only: the only network calls are JSON-RPC reads.
 */
import { CLUSTERS, ENGINE_VERSION, type ClusterId, type EvidenceManifest } from "@qshift/schemas";
import { GENESIS_HASHES, QshiftError, RULES, RULESET_VERSION, assertAddress, compareLive, scan, validateManifest, verifyManifest } from "@qshift/core";
import { CAPABILITY_MANIFEST_VERSION, MILESTONES, SOURCES, allCapabilities, getCapability, pulseMetrics } from "@qshift/protocol-adapters";
import { FailoverRpcAdapter, JsonRpcAdapter, assertSafeEndpoint } from "@qshift/solana-adapters";
import { buildMigrationPlan, validateLaunchConfig } from "@qshift/tx-planner";

export const PUBLIC_CLUSTERS: ClusterId[] = ["mainnet-beta", "devnet", "testnet"];

/** Public, key-less endpoints tried in order. Visitors can replace them with their own. */
export const PUBLIC_ENDPOINTS: Record<string, string[]> = {
  "mainnet-beta": ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"],
  devnet: ["https://api.devnet.solana.com"],
  testnet: ["https://api.testnet.solana.com"],
};

const KEY = (cluster: string) => `qshift.rpc.${cluster}`;

/** Endpoints chosen in this tab. Kept in memory unless the visitor asks to remember them. */
const sessionEndpoints = new Map<ClusterId, string>();
/** Bumped whenever the data source changes, so nothing cached under the old one is reused. */
let generation = 0;

function remembered(cluster: ClusterId): string | null {
  try {
    const v = localStorage.getItem(KEY(cluster));
    return v && v.length < 2048 ? v : null;
  } catch {
    return null;
  }
}

export function customEndpoint(cluster: ClusterId): { url: string; remembered: boolean } | null {
  const session = sessionEndpoints.get(cluster);
  if (session) return { url: session, remembered: remembered(cluster) === session };
  const saved = remembered(cluster);
  return saved ? { url: saved, remembered: true } : null;
}

/**
 * Sets (or with an empty string clears) the visitor's own endpoint for a cluster.
 * By default it lasts for this tab only; `remember` also writes it to this browser's
 * local storage, which any page on the same origin could read.
 */
export function setCustomEndpoint(cluster: ClusterId, url: string, remember = false): void {
  if (!PUBLIC_CLUSTERS.includes(cluster)) throw new QshiftError("invalid-input", "unknown cluster");
  const trimmed = url.trim();
  if (trimmed) assertSafeEndpoint(trimmed);
  if (trimmed) sessionEndpoints.set(cluster, trimmed);
  else sessionEndpoints.delete(cluster);
  try {
    if (trimmed && remember) localStorage.setItem(KEY(cluster), trimmed);
    else localStorage.removeItem(KEY(cluster));
  } catch {
    if (remember) throw new QshiftError("unavailable", "This browser does not allow saving settings (private mode?). The endpoint is set for this tab only.");
  }
  generation++;
  adapters.delete(cluster);
  recent.clear();
}

const hostOf = (url: string): string => new URL(url).host;

const adapters = new Map<ClusterId, FailoverRpcAdapter>();
function adapterFor(cluster: ClusterId): FailoverRpcAdapter {
  let a = adapters.get(cluster);
  if (!a) {
    const custom = customEndpoint(cluster);
    // A visitor's own endpoint is used alone: their lookups never fall back to a public one.
    const urls = custom ? [custom.url] : (PUBLIC_ENDPOINTS[cluster] ?? []);
    a = new FailoverRpcAdapter(
      cluster,
      urls.map((endpoint) => ({ label: hostOf(endpoint), adapter: new JsonRpcAdapter({ cluster, endpoint, timeoutMs: 15_000 }) })),
      { expectedGenesis: GENESIS_HASHES[cluster] ?? null },
    );
    adapters.set(cluster, a);
  }
  return a;
}

const reports = new Map<string, EvidenceManifest>();
const recent = new Map<string, { at: number; digest: string; sources: string[] }>();
const CACHE_MS = 20_000;

function clusterOf(v: unknown): ClusterId {
  const c = v === undefined || v === null || v === "" ? "mainnet-beta" : v;
  if (typeof c !== "string" || !CLUSTERS.includes(c as ClusterId) || c === "localnet") throw new QshiftError("invalid-input", "Choose mainnet-beta, devnet or testnet.");
  return c as ClusterId;
}

function remember(m: EvidenceManifest): void {
  reports.set(m.digest.value, m);
  while (reports.size > 40) reports.delete(reports.keys().next().value!);
}

async function scanCached(cluster: ClusterId, address: string, refresh: boolean) {
  // Cache identity covers everything that could change the answer. The data source is
  // represented by a counter, never by its URL, so no endpoint secret reaches a key.
  const key = [generation, cluster, address, ENGINE_VERSION, RULESET_VERSION].join("|");
  const hit = recent.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_MS && reports.has(hit.digest)) return { manifest: reports.get(hit.digest)!, cached: true, sources: hit.sources };
  const startedIn = generation;
  const adapter = adapterFor(cluster);
  adapter.used.clear();
  let manifest: EvidenceManifest;
  try {
    manifest = await scan(adapter, getCapability(cluster), { cluster, target: address, now: () => new Date(), signal: AbortSignal.timeout(45_000) });
  } catch (e) {
    if (e instanceof QshiftError && (e.code === "unavailable" || e.code === "rate-limited")) {
      throw new QshiftError(e.code, `The data source for ${cluster} did not answer (it may be busy or rate-limiting). Wait a moment and retry, or set your own RPC endpoint under Data source.`);
    }
    throw e;
  }
  if (startedIn !== generation) throw new QshiftError("stale", "The data source changed while this scan was running. Run it again.");
  const sources = [...adapter.used];
  remember(manifest);
  recent.set(key, { at: Date.now(), digest: manifest.digest.value, sources });
  while (recent.size > 100) recent.delete(recent.keys().next().value!);
  return { manifest, cached: false, sources };
}

function obj(v: unknown): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new QshiftError("invalid-input", "Expected an object.");
  return v as Record<string, unknown>;
}

export async function localApi(path: string, body?: unknown): Promise<unknown> {
  const url = new URL(path, "https://qshift.invalid");
  const p = url.pathname;
  if (body === undefined) {
    if (p === "/v1/capabilities") {
      return {
        manifestVersion: CAPABILITY_MANIFEST_VERSION,
        engine: { version: ENGINE_VERSION, ruleset: RULESET_VERSION },
        clustersConfigured: PUBLIC_CLUSTERS,
        fixtureMode: false,
        fixtureDirectory: [],
        capabilities: allCapabilities().filter((c) => c.cluster !== "localnet"),
        sources: SOURCES,
        milestones: MILESTONES,
        independence: "QSHIFT is independent and is not affiliated with or endorsed by the Solana Foundation, Anza or any wallet.",
      };
    }
    if (p === "/v1/rules") return { ruleset: RULESET_VERSION, rules: RULES };
    if (p === "/v1/network/metrics") {
      const cluster = clusterOf(url.searchParams.get("cluster"));
      return { cluster, metrics: pulseMetrics(cluster), milestones: MILESTONES, note: "" };
    }
    const report = /^\/v1\/reports\/([0-9a-f]{64})$/.exec(p);
    if (report) {
      const m = reports.get(report[1]!);
      if (!m) throw new QshiftError("not-found", "That report is not in this browser tab any more. Reports are kept only while the tab is open; paste the JSON you downloaded, or scan the address again.");
      return m;
    }
    throw new QshiftError("unsupported", "This is available when QSHIFT is self-hosted.");
  }
  const b = obj(body);
  if (p === "/v1/scans") {
    const { manifest, cached, sources } = await scanCached(clusterOf(b.cluster), assertAddress(b.address, "address"), b.refresh === true);
    return {
      reportId: manifest.digest.value,
      freshness: { createdAt: manifest.createdAt, servedFromCache: cached, cacheSeconds: CACHE_MS / 1000, slotMin: manifest.bundle.slotMin, slotMax: manifest.bundle.slotMax, commitment: manifest.bundle.commitment, fixtureData: false, sources },
      manifest,
    };
  }
  if (p === "/v1/verify") {
    const verification = await verifyManifest(b.manifest, { now: () => new Date(), knownCapabilities: allCapabilities() });
    let live = null;
    if (b.compareLive === true && verification.ok) {
      const manifest = validateManifest(b.manifest);
      const cluster = clusterOf(manifest.bundle.cluster);
      live = await compareLive(manifest, adapterFor(cluster), getCapability(cluster), { now: () => new Date(), signal: AbortSignal.timeout(45_000) });
    }
    return { verification, live };
  }
  if (p === "/v1/migration/plans") {
    const manifest = typeof b.reportId === "string" ? reports.get(b.reportId) : undefined;
    if (!manifest) throw new QshiftError("not-found", "Scan the address first.");
    const origin = b.statedKeyOrigin;
    const allowed = ["seed-phrase", "imported-without-seed", "hardware", "custodial", "unsure"] as const;
    if (origin !== undefined && !allowed.includes(origin as never)) throw new QshiftError("invalid-input", "Unknown key origin.");
    return buildMigrationPlan(manifest, getCapability(manifest.bundle.cluster), { statedKeyOrigin: origin as (typeof allowed)[number] | undefined });
  }
  if (p === "/v1/launch/validate") return validateLaunchConfig(b.config);
  throw new QshiftError("unsupported", "This is available when QSHIFT is self-hosted.");
}
