/**
 * @qshift/sdk — typed client for the QSHIFT HTTP API plus a facade over the local
 * engine. Read-only: there is no method that signs or submits anything.
 *
 *   const qshift = new QshiftClient({ baseUrl: "https://your-qshift-host" });
 *   const { manifest } = await qshift.scan("mainnet-beta", mint);
 *   const check = await verifyLocally(manifest);      // runs the engine in-process
 */
import type { ClusterCapability, ClusterId, EvidenceManifest, LiveDiff, MigrationPlan, PulseMetric, ScanReport, VerificationResult } from "@qshift/schemas";
import { QshiftError, isValidAddress, scan as scanLocal, verifyManifest, type RpcAdapter } from "@qshift/core";

export interface ClientOptions {
  baseUrl: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}

export interface Freshness {
  createdAt: string;
  servedFromCache: boolean;
  cacheSeconds: number;
  slotMin: number | null;
  slotMax: number | null;
  commitment: string;
  fixtureData: boolean;
}

const CODES = new Set(["invalid-input", "unsupported", "unavailable", "stale", "malformed", "not-found", "authorization", "partial-coverage", "cluster-mismatch", "rate-limited", "too-large"]);

export class QshiftClient {
  private readonly base: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly timeoutMs: number;

  constructor(opts: ClientOptions) {
    const url = new URL(opts.baseUrl);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw new QshiftError("invalid-input", "baseUrl must use HTTPS (plain HTTP only for loopback)");
    this.base = url.origin;
    this.fetchImpl = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  private async request<T>(path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: body === undefined ? { accept: "application/json" } : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: "error",
      });
    } catch {
      throw new QshiftError("unavailable", "could not reach the QSHIFT API");
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new QshiftError("malformed", `QSHIFT API returned a non-JSON response (HTTP ${res.status})`);
    }
    if (!res.ok) {
      const err = (json as { error?: { code?: unknown; message?: unknown } } | null)?.error;
      const code = typeof err?.code === "string" && CODES.has(err.code) ? err.code : "unavailable";
      throw new QshiftError(code as QshiftError["code"], typeof err?.message === "string" ? err.message.slice(0, 500) : `HTTP ${res.status}`);
    }
    return json as T;
  }

  private static address(address: string): string {
    if (!isValidAddress(address)) throw new QshiftError("invalid-input", "not a valid Solana address");
    return address;
  }

  capabilities(): Promise<{ manifestVersion: string; capabilities: ClusterCapability[]; clustersConfigured: string[]; fixtureMode: boolean }> {
    return this.request("/v1/capabilities");
  }
  scan(cluster: ClusterId, address: string): Promise<{ reportId: string; freshness: Freshness; manifest: EvidenceManifest }> {
    return this.request("/v1/scans", { cluster, address: QshiftClient.address(address) });
  }
  readiness(kind: "accounts" | "tokens" | "programs", cluster: ClusterId, address: string): Promise<{ reportId: string; freshness: Freshness; report: ScanReport }> {
    return this.request(`/v1/${kind}/${QshiftClient.address(address)}/readiness?cluster=${encodeURIComponent(cluster)}`);
  }
  dependencies(cluster: ClusterId, address: string, limit = 200): Promise<{ reportId: string; nodes: ScanReport["nodes"]; edges: ScanReport["edges"]; truncated: boolean }> {
    return this.request(`/v1/accounts/${QshiftClient.address(address)}/dependencies?cluster=${encodeURIComponent(cluster)}&limit=${Math.trunc(limit)}`);
  }
  report(id: string): Promise<EvidenceManifest> {
    if (!/^[0-9a-f]{64}$/.test(id)) throw new QshiftError("invalid-input", "a report ID is 64 lowercase hex characters");
    return this.request(`/v1/reports/${id}`);
  }
  verify(manifest: EvidenceManifest, compareLive = false): Promise<{ verification: VerificationResult; live: LiveDiff | null }> {
    return this.request("/v1/verify", { manifest, compareLive });
  }
  migrationPlan(reportId: string): Promise<MigrationPlan> {
    return this.request("/v1/migration/plans", { reportId });
  }
  networkMetrics(cluster: ClusterId): Promise<{ cluster: ClusterId; metrics: PulseMetric[] }> {
    return this.request(`/v1/network/metrics?cluster=${encodeURIComponent(cluster)}`);
  }
}

/** Verify a manifest in-process with the open-source engine. No network. */
export function verifyLocally(manifest: unknown, knownCapabilities?: readonly ClusterCapability[]): Promise<VerificationResult> {
  return verifyManifest(manifest, { now: () => new Date(), knownCapabilities });
}

/** Scan in-process with your own read-only RPC adapter. No QSHIFT server involved. */
export function scanWithOwnProvider(rpc: RpcAdapter, capability: ClusterCapability, target: string): Promise<EvidenceManifest> {
  return scanLocal(rpc, capability, { cluster: rpc.cluster, target, now: () => new Date() });
}
