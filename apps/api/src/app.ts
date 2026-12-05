/**
 * QSHIFT HTTP API. Read-only: every endpoint either reads public chain data through
 * a server-side RPC adapter or computes over data the caller supplied. No endpoint
 * builds, signs, simulates or submits a transaction, and none accepts a secret.
 *
 * Hardening in this file: strict routing, JSON-only bodies with size caps, typed
 * errors, security headers, per-client rate limiting keyed on a salted hash (raw IPs
 * are never stored or logged), bounded in-memory stores, and logs that contain no
 * addresses, query strings or client identifiers.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { CLUSTERS, ENGINE_VERSION, type ClusterId, type ErrorCode, type EvidenceManifest } from "@qshift/schemas";
import {
  MAX_MANIFEST_BYTES,
  QshiftError,
  RULES,
  RULESET_VERSION,
  assertAddress,
  blastRadius,
  compareLive,
  evaluateScenario,
  isQshiftError,
  observeControl,
  parseScenario,
  scan,
  validateManifest,
  verifyManifest,
  type RpcAdapter,
} from "@qshift/core";
import { CAPABILITY_MANIFEST_VERSION, MILESTONES, SOURCES, allCapabilities, getCapability, pulseMetrics, registryAdapterFor } from "@qshift/protocol-adapters";
import { buildMigrationPlan, validateLaunchConfig } from "@qshift/tx-planner";
import { ROUTES, openApiDocument } from "./openapi.ts";
import type { StaticAssets } from "./static.ts";

export interface AppConfig {
  /** Server-side RPC adapters, one per enabled cluster. Never exposed to clients. */
  adapters: Partial<Record<ClusterId, RpcAdapter>>;
  /** true only for local demos/tests; adds a visible flag to every response that matters. */
  fixtureMode: boolean;
  fixtureDirectory: { label: string; address: string; description: string }[];
  rateLimitPerMin: number;
  now: () => Date;
  assets: StaticAssets | null;
  /** Trust X-Forwarded-For for rate limiting. Only enable behind a proxy you control. */
  trustProxy: boolean;
  log: (line: Record<string, string | number | boolean | null>) => void;
  scanTimeoutMs?: number;
}

const STATUS: Record<ErrorCode, number> = {
  "invalid-input": 400,
  malformed: 422,
  "not-found": 404,
  "rate-limited": 429,
  unsupported: 501,
  unavailable: 503,
  "too-large": 413,
  "cluster-mismatch": 409,
  stale: 409,
  authorization: 403,
  "partial-coverage": 200,
};

const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "accelerometer=(), camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

class Lru<V> {
  private readonly map = new Map<string, V>();
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  get(key: string): V | undefined {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }
  values(): V[] {
    return [...this.map.values()];
  }
  set(key: string, value: V): void {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
}

export function createApp(config: AppConfig) {
  const reports = new Lru<EvidenceManifest>(500);
  const recent = new Lru<{ at: number; digest: string }>(2000);
  const buckets = new Lru<{ tokens: number; at: number }>(20_000);
  const salt = randomBytes(16);
  const CACHE_MS = 20_000;

  const clientKey = (req: IncomingMessage): string => {
    const fwd = config.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim() : "";
    const ip = fwd || req.socket.remoteAddress || "unknown";
    return createHash("sha256").update(salt).update(ip).digest("hex").slice(0, 24);
  };

  const spend = (req: IncomingMessage, cost: number): void => {
    const key = clientKey(req);
    const nowMs = config.now().getTime();
    const b = buckets.get(key) ?? { tokens: config.rateLimitPerMin, at: nowMs };
    b.tokens = Math.min(config.rateLimitPerMin, b.tokens + ((nowMs - b.at) / 60_000) * config.rateLimitPerMin);
    b.at = nowMs;
    if (b.tokens < cost) {
      buckets.set(key, b);
      throw new QshiftError("rate-limited", "Too many requests. Wait a minute and try again, or run the open-source engine locally.");
    }
    b.tokens -= cost;
    buckets.set(key, b);
  };

  const clusterOf = (value: unknown): ClusterId => {
    const v = value === undefined || value === null || value === "" ? "mainnet-beta" : value;
    if (typeof v !== "string" || !CLUSTERS.includes(v as ClusterId)) throw new QshiftError("invalid-input", `cluster must be one of: ${CLUSTERS.join(", ")}`);
    return v as ClusterId;
  };

  const adapterFor = (cluster: ClusterId): RpcAdapter => {
    const adapter = config.adapters[cluster];
    if (!adapter) throw new QshiftError("unavailable", `No RPC provider is configured for ${cluster} on this server.`);
    return adapter;
  };

  const readBody = async (req: IncomingMessage, maxBytes: number): Promise<unknown> => {
    const type = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    if (type !== "application/json") throw new QshiftError("invalid-input", "Send JSON with content-type: application/json.");
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      total += (chunk as Buffer).length;
      if (total > maxBytes) throw new QshiftError("too-large", `Request body exceeds ${maxBytes} bytes.`);
      chunks.push(chunk as Buffer);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new QshiftError("invalid-input", "Request body is not valid JSON.");
    }
  };

  const obj = (v: unknown): Record<string, unknown> => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new QshiftError("invalid-input", "Request body must be a JSON object.");
    return v as Record<string, unknown>;
  };

  /** Scan with a short cache so repeated GETs do not hammer the provider. */
  const scanCached = async (cluster: ClusterId, address: string, req: IncomingMessage): Promise<{ manifest: EvidenceManifest; cached: boolean }> => {
    assertAddress(address, "address");
    const key = `${cluster}:${address}`;
    const hit = recent.get(key);
    if (hit && config.now().getTime() - hit.at < CACHE_MS) {
      const manifest = reports.get(hit.digest);
      if (manifest) return { manifest, cached: true };
    }
    spend(req, 1);
    const manifest = await scan(adapterFor(cluster), getCapability(cluster), {
      cluster,
      target: address,
      now: config.now,
      signal: AbortSignal.timeout(config.scanTimeoutMs ?? 25_000),
    });
    reports.set(manifest.digest.value, manifest);
    recent.set(key, { at: config.now().getTime(), digest: manifest.digest.value });
    return { manifest, cached: false };
  };

  const freshness = (m: EvidenceManifest, cached: boolean) => ({
    createdAt: m.createdAt,
    servedFromCache: cached,
    cacheSeconds: CACHE_MS / 1000,
    slotMin: m.bundle.slotMin,
    slotMax: m.bundle.slotMax,
    commitment: m.bundle.commitment,
    fixtureData: config.fixtureMode && m.bundle.cluster === "localnet",
  });

  type Reply = { status: number; body: unknown; etag?: string };

  async function route(req: IncomingMessage, url: URL): Promise<Reply> {
    const method = req.method ?? "GET";
    const path = url.pathname;
    const q = url.searchParams;
    const seg = path.split("/").filter(Boolean);

    if (method === "GET" && path === "/healthz") return { status: 200, body: { ok: true } };
    if (method === "GET" && path === "/readyz") {
      const clusters = Object.keys(config.adapters);
      return { status: clusters.length ? 200 : 503, body: { ready: clusters.length > 0, clusters } };
    }
    if (method === "GET" && path === "/openapi.json") return { status: 200, body: openApiDocument() };
    if (seg[0] !== "v1") throw new QshiftError("not-found", "No such endpoint.");

    if (method === "GET" && path === "/v1/capabilities") {
      return {
        status: 200,
        body: {
          manifestVersion: CAPABILITY_MANIFEST_VERSION,
          engine: { version: ENGINE_VERSION, ruleset: RULESET_VERSION },
          clustersConfigured: Object.keys(config.adapters),
          fixtureMode: config.fixtureMode,
          fixtureDirectory: config.fixtureMode ? config.fixtureDirectory : [],
          capabilities: allCapabilities().filter((c) => c.cluster !== "localnet" || config.fixtureMode),
          sources: SOURCES,
          milestones: MILESTONES,
          independence: "QSHIFT is independent and is not affiliated with or endorsed by the Solana Foundation, Anza or any wallet.",
        },
      };
    }
    if (method === "GET" && path === "/v1/rules") return { status: 200, body: { ruleset: RULESET_VERSION, rules: RULES } };
    if (method === "GET" && path === "/v1/network/metrics") {
      const cluster = clusterOf(q.get("cluster"));
      return { status: 200, body: { cluster, metrics: pulseMetrics(cluster), milestones: MILESTONES, note: "Registry metrics are not available before activation. They are shown as not available, never as zero." } };
    }

    if (method === "POST" && path === "/v1/scans") {
      const body = obj(await readBody(req, 16 * 1024));
      const { manifest, cached } = await scanCached(clusterOf(body.cluster), assertAddress(body.address, "address"), req);
      return { status: 200, body: { reportId: manifest.digest.value, freshness: freshness(manifest, cached), manifest }, etag: manifest.digest.value };
    }

    if (method === "GET" && seg.length === 4 && (seg[1] === "accounts" || seg[1] === "tokens" || seg[1] === "programs")) {
      const address = assertAddress(decodeURIComponent(seg[2]!), "address");
      const cluster = clusterOf(q.get("cluster"));
      if (seg[3] === "registrations" && seg[1] === "accounts") {
        // Typed refusal, never an empty list: "no registrations" would be a false claim.
        await registryAdapterFor(cluster).readRegistration(address);
        throw new QshiftError("unsupported", "Registration lookup is not available.");
      }
      if (seg[3] === "readiness" || (seg[3] === "dependencies" && seg[1] === "accounts")) {
        const { manifest, cached } = await scanCached(cluster, address, req);
        const r = manifest.report;
        if (seg[1] === "tokens" && r.targetKind !== "mint" && r.targetKind !== "not-retrieved") throw new QshiftError("invalid-input", `This address is not a token mint (it is: ${r.targetDescription}).`);
        if (seg[1] === "programs" && r.targetKind !== "program" && r.targetKind !== "not-retrieved" && r.targetKind !== "unknown") throw new QshiftError("invalid-input", `This address is not a program (it is: ${r.targetDescription}).`);
        if (seg[3] === "dependencies") {
          const limit = Math.min(Math.max(Number.parseInt(q.get("limit") ?? "200", 10) || 200, 1), 500);
          return { status: 200, body: { reportId: manifest.digest.value, freshness: freshness(manifest, cached), nodes: r.nodes.slice(0, limit), edges: r.edges.slice(0, limit), truncated: r.nodes.length > limit || r.edges.length > limit }, etag: manifest.digest.value };
        }
        return { status: 200, body: { reportId: manifest.digest.value, freshness: freshness(manifest, cached), report: r }, etag: manifest.digest.value };
      }
    }

    if (method === "GET" && seg.length === 3 && seg[1] === "reports") {
      if (!/^[0-9a-f]{64}$/.test(seg[2]!)) throw new QshiftError("invalid-input", "A report ID is 64 lowercase hex characters.");
      const manifest = reports.get(seg[2]!);
      if (!manifest) throw new QshiftError("not-found", "This server no longer holds that report. Reports are kept in memory for a limited time; keep the JSON download to verify later.");
      return { status: 200, body: manifest, etag: manifest.digest.value };
    }

    if (method === "POST" && path === "/v1/verify") {
      spend(req, 1);
      const body = obj(await readBody(req, MAX_MANIFEST_BYTES));
      const result = await verifyManifest(body.manifest, { now: config.now, knownCapabilities: allCapabilities() });
      let live = null;
      if (body.compareLive === true && result.ok) {
        const manifest = validateManifest(body.manifest);
        spend(req, 1);
        live = await compareLive(manifest, adapterFor(manifest.bundle.cluster), getCapability(manifest.bundle.cluster), { now: config.now, signal: AbortSignal.timeout(config.scanTimeoutMs ?? 25_000) });
      }
      return { status: 200, body: { verification: result, live } };
    }

    if (method === "POST" && path === "/v1/migration/plans") {
      const body = obj(await readBody(req, MAX_MANIFEST_BYTES));
      let manifest: EvidenceManifest;
      if (typeof body.reportId === "string") {
        const found = /^[0-9a-f]{64}$/.test(body.reportId) ? reports.get(body.reportId) : undefined;
        if (!found) throw new QshiftError("not-found", "Unknown report ID. Scan the address first, or send the manifest itself.");
        manifest = found;
      } else {
        const check = await verifyManifest(body.manifest, { now: config.now, knownCapabilities: allCapabilities() });
        if (check.outcome !== "reproduced") throw new QshiftError("malformed", `The supplied manifest could not be verified (${check.outcome}); refusing to plan from it.`);
        manifest = validateManifest(body.manifest);
      }
      const origin = body.statedKeyOrigin;
      const allowed = ["seed-phrase", "imported-without-seed", "hardware", "custodial", "unsure"] as const;
      if (origin !== undefined && !allowed.includes(origin as never)) throw new QshiftError("invalid-input", `statedKeyOrigin must be one of: ${allowed.join(", ")}`);
      return { status: 200, body: buildMigrationPlan(manifest, getCapability(manifest.bundle.cluster), { statedKeyOrigin: origin as (typeof allowed)[number] | undefined }) };
    }

    // Compare: the same scan for 2 to 5 addresses, reduced to who controls what. No ranking.
    if (method === "POST" && path === "/v1/compare") {
      const body = obj(await readBody(req, 16 * 1024));
      const cluster = clusterOf(body.cluster);
      if (!Array.isArray(body.addresses) || body.addresses.length < 2 || body.addresses.length > 5) throw new QshiftError("invalid-input", "addresses must list 2 to 5 addresses");
      const addresses = [...new Set(body.addresses.map((x: unknown) => assertAddress(x, "address")))];
      const columns = [];
      for (const address of addresses) {
        try {
          const { manifest } = await scanCached(cluster, address, req);
          const o = observeControl(manifest);
          columns.push({ address, reportId: manifest.digest.value, kind: manifest.report.targetKind, description: manifest.report.targetDescription, coverageComplete: o.coverageComplete, observedAt: o.observedAt, slotMax: o.slotMax, paths: o.paths });
        } catch (e) {
          // One unreadable address must not hide the others, and is never reported as "no powers".
          if (!isQshiftError(e)) throw e;
          columns.push({ address, error: { code: e.code, message: e.message } });
        }
      }
      return { status: 200, body: { cluster, ruleset: RULESET_VERSION, note: "Who controls each address, from the same rules. Not a ranking or a score. A column with an error was not read.", columns } };
    }

    // Lab: a hypothetical applied to a report. Simulated; nothing is read from or sent to the chain.
    if (method === "POST" && path === "/v1/scenarios/evaluate") {
      const body = obj(await readBody(req, MAX_MANIFEST_BYTES));
      let manifest: EvidenceManifest;
      if (typeof body.reportId === "string") {
        const found = /^[0-9a-f]{64}$/.test(body.reportId) ? reports.get(body.reportId) : undefined;
        if (!found) throw new QshiftError("not-found", "Unknown report ID. Scan the address first, or send the manifest itself.");
        manifest = found;
      } else {
        const check = await verifyManifest(body.manifest, { now: config.now, knownCapabilities: allCapabilities() });
        if (check.outcome !== "reproduced") throw new QshiftError("malformed", `The supplied manifest could not be verified (${check.outcome}); refusing to simulate on it.`);
        manifest = validateManifest(body.manifest);
      }
      return { status: 200, body: evaluateScenario(manifest, parseScenario(body.scenario)) };
    }

    // Blast radius over the reports this server currently holds. Never a network-wide answer.
    if (method === "GET" && seg.length === 4 && seg[1] === "authorities" && seg[3] === "exposure") {
      const address = assertAddress(decodeURIComponent(seg[2]!), "address");
      return { status: 200, body: blastRadius(reports.values(), address, clusterOf(q.get("cluster"))) };
    }

    if (method === "POST" && path === "/v1/launch/validate") {
      const body = obj(await readBody(req, 16 * 1024));
      return { status: 200, body: validateLaunchConfig(body.config) };
    }

    if (method === "POST" && path === "/v1/webhooks") {
      throw new QshiftError("unsupported", "Webhooks are not implemented in this release.");
    }
    throw new QshiftError("not-found", "No such endpoint.");
  }

  function routeTemplate(path: string): string {
    for (const r of ROUTES) if (r.match.test(path)) return r.path;
    return path.startsWith("/v1/") ? "/v1/*" : "static";
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = performance.now();
    const requestId = randomUUID();
    let status = 500;
    const url = new URL(req.url ?? "/", "http://qshift.invalid");
    const isApi = url.pathname.startsWith("/v1/") || url.pathname === "/healthz" || url.pathname === "/readyz" || url.pathname === "/openapi.json";
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    res.setHeader("x-request-id", requestId);

    try {
      const method = req.method ?? "GET";
      if (isApi) {
        // Public, credential-free, read-only API: any origin may read it.
        res.setHeader("access-control-allow-origin", "*");
        res.setHeader("cross-origin-resource-policy", "cross-origin");
        if (method === "OPTIONS") {
          res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
          res.setHeader("access-control-allow-headers", "content-type, if-none-match");
          res.setHeader("access-control-max-age", "600");
          status = 204;
          res.writeHead(204).end();
          return;
        }
        if (method !== "GET" && method !== "POST") throw new QshiftError("invalid-input", "Only GET and POST are supported.");
        const reply = await route(req, url);
        status = reply.status;
        res.setHeader("cache-control", "no-store");
        if (reply.etag) {
          const tag = `"${reply.etag}"`;
          res.setHeader("etag", tag);
          if (req.headers["if-none-match"] === tag) {
            status = 304;
            res.writeHead(304).end();
            return;
          }
        }
        const text = JSON.stringify(reply.body);
        res.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(text);
        return;
      }
      if (method !== "GET" && method !== "HEAD") throw new QshiftError("invalid-input", "Only GET is supported here.");
      const asset = config.assets?.resolve(url.pathname) ?? null;
      if (!asset) throw new QshiftError("not-found", "Not found.");
      status = 200;
      res.setHeader("cross-origin-resource-policy", "same-origin");
      res.writeHead(200, { "content-type": asset.type, "cache-control": asset.immutable ? "public, max-age=3600" : "no-cache" });
      res.end(method === "HEAD" ? undefined : asset.body);
    } catch (e) {
      const known = isQshiftError(e);
      status = known ? STATUS[e.code] : 500;
      if (status === 200) status = 500;
      const body = {
        error: {
          code: known ? e.code : "unavailable",
          // Unknown errors are never echoed: they could contain internals.
          message: known ? e.message : "Internal error.",
          requestId,
        },
      };
      if (!res.headersSent) {
        if (status === 429) res.setHeader("retry-after", "60");
        res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(body));
      } else {
        res.end();
      }
      if (!known) config.log({ level: "error", requestId, error: e instanceof Error ? e.name : "unknown" });
    } finally {
      // No query string, address, IP or user agent in logs.
      config.log({ level: "info", requestId, method: req.method ?? "", route: routeTemplate(url.pathname), status, ms: Math.round(performance.now() - started) });
    }
  }

  return { handle };
}
