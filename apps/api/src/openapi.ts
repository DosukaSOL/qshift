/**
 * Route table and OpenAPI 3.1 document. The document is generated from the same
 * table the logger uses to name routes, and a test checks every listed operation is
 * actually served, so the contract cannot drift silently.
 */
import { ENGINE_VERSION } from "@qshift/schemas";

export interface RouteDef {
  method: "get" | "post";
  path: string;
  match: RegExp;
  summary: string;
  readsChain: boolean;
  body?: Record<string, unknown>;
  query?: string[];
  status?: number[];
}

const ADDR = "[1-9A-HJ-NP-Za-km-z]{32,44}";
const clusterParam = { name: "cluster", in: "query", required: false, schema: { type: "string", enum: ["mainnet-beta", "devnet", "testnet", "localnet"], default: "mainnet-beta" } };

export const ROUTES: readonly RouteDef[] = [
  { method: "get", path: "/healthz", match: /^\/healthz$/, summary: "Liveness.", readsChain: false },
  { method: "get", path: "/readyz", match: /^\/readyz$/, summary: "Readiness: at least one RPC provider configured.", readsChain: false, status: [200, 503] },
  { method: "get", path: "/openapi.json", match: /^\/openapi\.json$/, summary: "This document.", readsChain: false },
  { method: "get", path: "/v1/capabilities", match: /^\/v1\/capabilities$/, summary: "Versioned capability manifest per cluster, with sources and milestones.", readsChain: false },
  { method: "get", path: "/v1/rules", match: /^\/v1\/rules$/, summary: "The complete public rule set.", readsChain: false },
  { method: "get", path: "/v1/network/metrics", match: /^\/v1\/network\/metrics$/, summary: "Transition metrics. Registry metrics are 'not-available' before activation.", readsChain: false, query: ["cluster"] },
  { method: "post", path: "/v1/scans", match: /^\/v1\/scans$/, summary: "Scan an address (read-only) and return its evidence manifest.", readsChain: true, body: { type: "object", required: ["address"], additionalProperties: false, properties: { address: { type: "string", pattern: `^${ADDR}$` }, cluster: clusterParam.schema } }, status: [200, 400, 409, 429, 503] },
  { method: "get", path: "/v1/accounts/{address}/readiness", match: new RegExp(`^/v1/accounts/${ADDR}/readiness$`), summary: "Report for any address.", readsChain: true, query: ["cluster"], status: [200, 400, 429, 503] },
  { method: "get", path: "/v1/tokens/{address}/readiness", match: new RegExp(`^/v1/tokens/${ADDR}/readiness$`), summary: "Report for a token mint. 400 if the address is not a mint.", readsChain: true, query: ["cluster"], status: [200, 400, 429, 503] },
  { method: "get", path: "/v1/programs/{address}/readiness", match: new RegExp(`^/v1/programs/${ADDR}/readiness$`), summary: "Report for a program. 400 if the address is not a program.", readsChain: true, query: ["cluster"], status: [200, 400, 429, 503] },
  { method: "get", path: "/v1/accounts/{address}/dependencies", match: new RegExp(`^/v1/accounts/${ADDR}/dependencies$`), summary: "Bounded dependency graph (nodes and typed edges).", readsChain: true, query: ["cluster", "limit"], status: [200, 400, 429, 503] },
  { method: "get", path: "/v1/accounts/{address}/registrations", match: new RegExp(`^/v1/accounts/${ADDR}/registrations$`), summary: "Recovery-key registrations. Always 501 until the native registry is activated and verified.", readsChain: false, query: ["cluster"], status: [501] },
  { method: "get", path: "/v1/reports/{id}", match: /^\/v1\/reports\/[0-9a-f]{64}$/, summary: "Fetch a manifest by its digest while the server still holds it.", readsChain: false, status: [200, 400, 404] },
  { method: "post", path: "/v1/verify", match: /^\/v1\/verify$/, summary: "Verify a manifest by local replay; optionally compare with a fresh read.", readsChain: true, body: { type: "object", required: ["manifest"], properties: { manifest: { type: "object" }, compareLive: { type: "boolean", default: false } } }, status: [200, 400, 413, 429] },
  { method: "post", path: "/v1/migration/plans", match: /^\/v1\/migration\/plans$/, summary: "Build a read-only migration plan from a report. Contains no transactions.", readsChain: false, body: { type: "object", properties: { reportId: { type: "string", pattern: "^[0-9a-f]{64}$" }, manifest: { type: "object" }, statedKeyOrigin: { type: "string", enum: ["seed-phrase", "imported-without-seed", "hardware", "custodial", "unsure"] } } }, status: [200, 400, 404, 422] },
  { method: "post", path: "/v1/compare", match: /^\/v1\/compare$/, summary: "Scan 2 to 5 addresses with the same rules and return who controls each. Not a ranking or a score.", readsChain: true, body: { type: "object", required: ["cluster", "addresses"], properties: { cluster: { type: "string" }, addresses: { type: "array", minItems: 2, maxItems: 5, items: { type: "string" } } } }, status: [200, 400, 422, 429] },
  { method: "post", path: "/v1/scenarios/evaluate", match: /^\/v1\/scenarios\/evaluate$/, summary: "Apply a what-if (stolen keys, broken classical signatures, revoked role, changed threshold) to a report. Simulated; reads and sends nothing.", readsChain: false, body: { type: "object", required: ["scenario"], properties: { reportId: { type: "string", pattern: "^[0-9a-f]{64}$" }, manifest: { type: "object" }, scenario: { type: "object", required: ["kind"], properties: { kind: { type: "string", enum: ["classical-signatures-broken", "signers-compromised", "role-revoked", "threshold-changed"] } } } } }, status: [200, 400, 404, 422] },
  { method: "get", path: "/v1/authorities/{address}/exposure", match: new RegExp(`^/v1/authorities/${ADDR}/exposure$`), summary: "Powers an address holds in the reports this server currently holds, alone or as one member of a threshold. The response states what was searched; it is never network-wide.", readsChain: false, query: ["cluster"], status: [200, 400, 422] },
  { method: "post", path: "/v1/launch/validate", match: /^\/v1\/launch\/validate$/, summary: "Validate a token launch configuration and return a plain-language dry run. Builds no transactions.", readsChain: false, body: { type: "object", required: ["config"], properties: { config: { type: "object" } } }, status: [200, 400] },
  { method: "post", path: "/v1/webhooks", match: /^\/v1\/webhooks$/, summary: "Not implemented in this release (501).", readsChain: false, status: [501] },
];

const errorSchema = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message", "requestId"],
      properties: {
        code: { type: "string", enum: ["invalid-input", "unsupported", "unavailable", "stale", "malformed", "not-found", "authorization", "partial-coverage", "cluster-mismatch", "rate-limited", "too-large"] },
        message: { type: "string" },
        requestId: { type: "string" },
      },
    },
  },
};

export function openApiDocument(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) {
    const parameters: unknown[] = [];
    if (r.path.includes("{address}")) parameters.push({ name: "address", in: "path", required: true, schema: { type: "string", pattern: `^${ADDR}$` } });
    if (r.path.includes("{id}")) parameters.push({ name: "id", in: "path", required: true, schema: { type: "string", pattern: "^[0-9a-f]{64}$" } });
    for (const q of r.query ?? []) parameters.push(q === "cluster" ? clusterParam : { name: q, in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 500 } });
    const responses: Record<string, unknown> = {};
    for (const s of r.status ?? [200]) {
      responses[String(s)] = s < 300
        ? { description: "OK", content: { "application/json": { schema: { type: "object" } } } }
        : { description: "Typed error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
    }
    (paths[r.path] ??= {})[r.method] = {
      summary: r.summary,
      description: r.readsChain ? "Reads public chain data through the server's read-only RPC provider. Never initiates a transaction." : "Does not touch the chain.",
      parameters,
      ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: r.body } } } } : {}),
      responses,
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "QSHIFT API",
      version: ENGINE_VERSION,
      description: "Read-only evidence API for Solana's post-quantum transition. Independent; not affiliated with the Solana Foundation. No endpoint builds, signs or submits a transaction. Response bodies follow the TypeScript contracts in packages/schemas.",
    },
    paths,
    components: { schemas: { Error: errorSchema } },
  };
}
