/**
 * Evidence manifests: build, validate, verify by local replay, and compare with a
 * fresh read.
 *
 * What a matching digest means: the manifest content is unchanged since the digest
 * was computed. It does NOT prove who produced the manifest, that the embedded
 * snapshots match chain state, or anything about post-quantum security. Manifests in
 * this release are unsigned; authenticity is always reported as not established.
 */
import {
  CLUSTERS,
  ENGINE_VERSION,
  SCHEMA_VERSION,
  type ClusterCapability,
  type EvidenceManifest,
  type LiveDiff,
  type ScanReport,
  type SnapshotBundle,
  type VerificationCheck,
  type VerificationOutcome,
  type VerificationResult,
} from "@qshift/schemas";
import { RULESET_VERSION } from "@qshift/rules";
import { acquire, type RpcAdapter } from "./acquire.ts";
import { evaluate } from "./evaluate.ts";
import { QshiftError, base64ToBytes, canonicalize, isValidAddress, sha256Hex } from "./primitives.ts";
import { MAX_DECODE_BYTES } from "./parsers.ts";

const enc = new TextEncoder();

/** Largest manifest (as JSON text) any QSHIFT surface will accept. */
export const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

export async function digestOf(manifest: Omit<EvidenceManifest, "digest">): Promise<string> {
  return sha256Hex(enc.encode(canonicalize(manifest)));
}

export async function buildManifest(
  bundle: SnapshotBundle,
  capability: ClusterCapability,
  report: ScanReport,
  createdAt: Date,
): Promise<EvidenceManifest> {
  const body = { schema: SCHEMA_VERSION, createdAt: createdAt.toISOString(), bundle, capability, report };
  return { ...body, digest: { algorithm: "sha-256", canonicalization: "RFC8785-integers-only", value: await digestOf(body) } };
}

/** Acquire + evaluate + manifest in one call. Read-only end to end. */
export async function scan(
  rpc: RpcAdapter,
  capability: ClusterCapability,
  opts: Parameters<typeof acquire>[1],
): Promise<EvidenceManifest> {
  const bundle = await acquire(rpc, opts);
  const report = evaluate(bundle, capability);
  return buildManifest(bundle, capability, report, opts.now());
}

// --- structural validation ------------------------------------------------------

function fail(path: string, what: string): never {
  throw new QshiftError("malformed", `manifest.${path}: ${what}`);
}
function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown, path: string, max = 512): string {
  if (typeof v !== "string" || v.length > max) fail(path, "expected a string");
  return v;
}
function int(v: unknown, path: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) fail(path, "expected a non-negative integer");
  return v;
}
function intOrNull(v: unknown, path: string): number | null {
  return v === null ? null : int(v, path);
}
function bool(v: unknown, path: string): boolean {
  if (typeof v !== "boolean") fail(path, "expected a boolean");
  return v;
}
function arr(v: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max) fail(path, `expected an array of at most ${max} items`);
  return v;
}
function addr(v: unknown, path: string): string {
  if (!isValidAddress(v)) fail(path, "expected a Solana address");
  return v;
}
function u64(v: unknown, path: string): string {
  if (typeof v !== "string" || !/^(0|[1-9][0-9]{0,19})$/.test(v)) fail(path, "expected a u64 decimal string");
  return v;
}

/**
 * Validates everything the replay consumes. `report` is only compared canonically
 * and is not interpreted, so it is checked for being JSON-plain, not for shape.
 */
export function validateManifest(input: unknown): EvidenceManifest {
  if (!isObj(input)) fail("", "expected an object");
  if (input.schema !== SCHEMA_VERSION) throw new QshiftError("unsupported", `manifest schema ${String(input.schema).slice(0, 40)} is not supported; expected ${SCHEMA_VERSION}`);
  str(input.createdAt, "createdAt", 40);
  if (Number.isNaN(Date.parse(input.createdAt as string))) fail("createdAt", "expected an ISO timestamp");

  const b = input.bundle;
  if (!isObj(b)) fail("bundle", "expected an object");
  if (!CLUSTERS.includes(b.cluster as never)) fail("bundle.cluster", "unknown cluster");
  str(b.genesisHash, "bundle.genesisHash", 64);
  addr(b.target, "bundle.target");
  if (b.commitment !== "finalized" && b.commitment !== "confirmed") fail("bundle.commitment", "unknown commitment");
  if (!isObj(b.bounds)) fail("bundle.bounds", "expected an object");
  for (const k of ["maxDepth", "maxNodes", "maxAccountBytes", "maxTotalBytes", "maxInventoryAccounts"]) int(b.bounds[k], `bundle.bounds.${k}`);
  arr(b.snapshots, "bundle.snapshots", 2000).forEach((s, i) => {
    const p = `bundle.snapshots[${i}]`;
    if (!isObj(s)) fail(p, "expected an object");
    if (!CLUSTERS.includes(s.cluster as never)) fail(`${p}.cluster`, "unknown cluster");
    str(s.genesisHash, `${p}.genesisHash`, 64);
    addr(s.address, `${p}.address`);
    bool(s.exists, `${p}.exists`);
    if (s.owner !== null) addr(s.owner, `${p}.owner`);
    bool(s.executable, `${p}.executable`);
    u64(s.lamports, `${p}.lamports`);
    str(s.dataBase64, `${p}.dataBase64`, Math.ceil(MAX_DECODE_BYTES / 3) * 4 + 4);
    int(s.dataLength, `${p}.dataLength`);
    bool(s.dataTruncated, `${p}.dataTruncated`);
    if (typeof s.dataSha256 !== "string" || !/^[0-9a-f]{64}$/.test(s.dataSha256)) fail(`${p}.dataSha256`, "expected hex SHA-256");
    int(s.slot, `${p}.slot`);
    if (s.commitment !== "finalized" && s.commitment !== "confirmed") fail(`${p}.commitment`, "unknown commitment");
    str(s.retrievedAt, `${p}.retrievedAt`, 40);
  });
  arr(b.derived, "bundle.derived", 64).forEach((d, i) => {
    if (!isObj(d) || d.kind !== "metaplex-metadata") fail(`bundle.derived[${i}]`, "unknown derivation");
    addr(d.for, `bundle.derived[${i}].for`);
    addr(d.address, `bundle.derived[${i}].address`);
    int(d.bump, `bundle.derived[${i}].bump`);
  });
  arr(b.unfetched, "bundle.unfetched", 5000).forEach((u, i) => {
    if (!isObj(u)) fail(`bundle.unfetched[${i}]`, "expected an object");
    addr(u.address, `bundle.unfetched[${i}].address`);
    str(u.reason, `bundle.unfetched[${i}].reason`, 32);
  });
  arr(b.inventoryTokenAccounts, "bundle.inventoryTokenAccounts", 2000).forEach((a, i) => addr(a, `bundle.inventoryTokenAccounts[${i}]`));
  arr(b.inventoryStakeAccounts, "bundle.inventoryStakeAccounts", 2000).forEach((a, i) => addr(a, `bundle.inventoryStakeAccounts[${i}]`));
  bool(b.inventoryTruncated, "bundle.inventoryTruncated");
  arr(b.rpcCalls, "bundle.rpcCalls", 2000).forEach((c, i) => {
    const p = `bundle.rpcCalls[${i}]`;
    if (!isObj(c)) fail(p, "expected an object");
    str(c.method, `${p}.method`, 80);
    bool(c.ok, `${p}.ok`);
    intOrNull(c.slot, `${p}.slot`);
    int(c.count, `${p}.count`);
    if (c.errorCode !== null) str(c.errorCode, `${p}.errorCode`, 32);
    if (c.errorMessage !== null) str(c.errorMessage, `${p}.errorMessage`, 256);
  });
  intOrNull(b.slotMin, "bundle.slotMin");
  intOrNull(b.slotMax, "bundle.slotMax");
  str(b.acquiredAt, "bundle.acquiredAt", 40);

  const c = input.capability;
  if (!isObj(c)) fail("capability", "expected an object");
  str(c.manifestVersion, "capability.manifestVersion", 40);
  if (!CLUSTERS.includes(c.cluster as never)) fail("capability.cluster", "unknown cluster");
  arr(c.transactionSignatureSchemes, "capability.transactionSignatureSchemes", 16).forEach((s, i) => str(s, `capability.transactionSignatureSchemes[${i}]`, 40));
  if (!isObj(c.features)) fail("capability.features", "expected an object");
  for (const k of ["recoveryKeyRegistry", "pqSpendAuthorization", "ed25519Pokos", "transactionV1", "keccakP1600Syscall", "quantumglowConsensus"]) {
    const f = c.features[k];
    if (!isObj(f)) fail(`capability.features.${k}`, "expected an object");
    str(f.state, `capability.features.${k}.state`, 40);
    bool(f.enabled, `capability.features.${k}.enabled`);
    str(f.summary, `capability.features.${k}.summary`, 1000);
  }

  if (!isObj(input.report)) fail("report", "expected an object");
  const d = input.digest;
  if (!isObj(d) || d.algorithm !== "sha-256" || d.canonicalization !== "RFC8785-integers-only") fail("digest", "unsupported digest parameters");
  if (typeof d.value !== "string" || !/^[0-9a-f]{64}$/.test(d.value)) fail("digest.value", "expected hex SHA-256");
  return input as unknown as EvidenceManifest;
}

// --- verification ---------------------------------------------------------------

export interface VerifyOptions {
  now: () => Date;
  /** Reports older than this are marked stale (default 24 h). */
  maxAgeSeconds?: number;
  /** Capability manifests this engine build ships with, for provenance checking. */
  knownCapabilities?: readonly ClusterCapability[];
}

/**
 * Local replay verification. Uses only the manifest's own contents — no network.
 * A pass means: well-formed, unmodified since digest, embedded bytes match their
 * hashes, and this engine reproduces the same report from the same snapshots.
 */
export async function verifyManifest(input: unknown, opts: VerifyOptions): Promise<VerificationResult> {
  const checks: VerificationCheck[] = [];
  const push = (id: string, title: string, status: VerificationCheck["status"], detail: string) => checks.push({ id, title, status, detail });
  const done = (digest: string | null, stale = false, ageSeconds: number | null = null): VerificationResult => {
    const status = (id: string) => checks.find((c) => c.id === id)?.status;
    let outcome: VerificationOutcome;
    if (checks.some((c) => c.status === "fail")) outcome = "failed";
    else if (status("replay") !== "pass" || status("capability") === "warn" || status("timestamp") === "warn") outcome = "inconclusive";
    else if (status("capability") === undefined) outcome = "integrity-only";
    else outcome = "reproduced";
    return result(outcome, digest, stale, ageSeconds);
  };
  const result = (outcome: VerificationOutcome, digest: string | null, stale: boolean, ageSeconds: number | null): VerificationResult => ({
    ok: outcome === "reproduced",
    outcome,
    mode: "local-replay",
    checks,
    digest,
    stale,
    ageSeconds,
  });

  let manifest: EvidenceManifest;
  try {
    manifest = validateManifest(input);
    push("structure", "Manifest is well-formed", "pass", `Schema ${manifest.schema}.`);
  } catch (e) {
    push("structure", "Manifest is well-formed", "fail", e instanceof Error ? e.message : "invalid manifest");
    return done(null);
  }

  const { digest, ...body } = manifest;
  let recomputed: string | null = null;
  try {
    recomputed = await digestOf(body);
    if (recomputed === digest.value) push("digest", "Content matches its digest", "pass", `sha-256 ${recomputed}`);
    else push("digest", "Content matches its digest", "fail", `Recomputed ${recomputed}, manifest states ${digest.value}. The manifest was modified after its digest was computed.`);
  } catch (e) {
    push("digest", "Content matches its digest", "fail", e instanceof Error ? e.message : "canonicalization failed");
  }

  let hashMismatch = 0;
  for (const s of manifest.bundle.snapshots) {
    try {
      const bytes = base64ToBytes(s.dataBase64, MAX_DECODE_BYTES);
      if ((await sha256Hex(bytes)) !== s.dataSha256) hashMismatch++;
    } catch {
      hashMismatch++;
    }
  }
  push(
    "snapshot-hashes",
    "Embedded account bytes match their recorded hashes",
    hashMismatch === 0 ? "pass" : "fail",
    hashMismatch === 0 ? `${manifest.bundle.snapshots.length} snapshots checked.` : `${hashMismatch} snapshot(s) do not match their recorded SHA-256.`,
  );

  const sameEngine = manifest.report.engine?.version === ENGINE_VERSION && manifest.report.engine?.ruleset === RULESET_VERSION;
  push(
    "engine",
    "Produced by this engine and ruleset version",
    sameEngine ? "pass" : "warn",
    sameEngine
      ? `${ENGINE_VERSION} / ruleset ${RULESET_VERSION}.`
      : `Manifest was produced by engine ${String(manifest.report.engine?.version)} / ruleset ${String(manifest.report.engine?.ruleset)}; this is ${ENGINE_VERSION} / ${RULESET_VERSION}. Replay differences may be legitimate.`,
  );

  try {
    const replayed = evaluate(manifest.bundle, manifest.capability);
    const same = canonicalize(replayed) === canonicalize(manifest.report);
    push(
      "replay",
      "Rules replayed against the embedded snapshots reproduce the report",
      same ? "pass" : sameEngine ? "fail" : "warn",
      same ? `${replayed.findings.length} findings reproduced identically.` : "The replayed report differs from the report in the manifest.",
    );
  } catch (e) {
    push("replay", "Rules replayed against the embedded snapshots reproduce the report", "fail", e instanceof Error ? e.message : "replay failed");
  }

  if (opts.knownCapabilities) {
    const known = opts.knownCapabilities.some((k) => canonicalize(k) === canonicalize(manifest.capability));
    push(
      "capability",
      "Capability manifest is one shipped with this engine",
      known ? "pass" : "warn",
      known
        ? `Capability manifest ${manifest.capability.manifestVersion} for ${manifest.capability.cluster}.`
        : "The embedded capability manifest is not one this engine ships. Labels that depend on protocol capabilities should not be trusted without checking its sources.",
    );
  }

  // Freshness. A timestamp in the future (beyond a few minutes of clock skew) is not
  // "recent": it means a wrong clock or an invented date, so no age is reported.
  const SKEW_SECONDS = 300;
  const rawAge = Math.floor((opts.now().getTime() - Date.parse(manifest.createdAt)) / 1000);
  const acquiredAge = Math.floor((opts.now().getTime() - Date.parse(manifest.bundle.acquiredAt)) / 1000);
  const maxAge = opts.maxAgeSeconds ?? 24 * 3600;
  const future = !Number.isFinite(rawAge) || !Number.isFinite(acquiredAge) || rawAge < -SKEW_SECONDS || acquiredAge < -SKEW_SECONDS;
  const ageSeconds = future ? null : Math.max(0, rawAge, acquiredAge);
  const stale = future || ageSeconds! > maxAge;
  if (future) {
    push("timestamp", "Timestamps are plausible", "warn", "The report or its evidence is dated in the future. Its age cannot be established, so it is not treated as recent.");
  } else {
    push("timestamp", "Timestamps are plausible", "pass", "Report and evidence are dated in the past.");
  }
  push(
    "freshness",
    "Report is recent",
    stale ? "warn" : "pass",
    future
      ? "Age unknown."
      : stale
        ? `Evidence read ${Math.floor(ageSeconds! / 3600)} h ago. On-chain state may have changed; compare with live state.`
        : `Evidence read ${Math.floor(ageSeconds! / 60)} min ago. On-chain state can still have changed since.`,
  );
  push(
    "authenticity",
    "Issuer authenticity",
    "skipped",
    "Manifests are not signed in this release. A matching digest shows the content is intact; it does not show who produced it, and embedded RPC responses are not state proofs.",
  );
  return done(recomputed, stale, ageSeconds);
}

/**
 * Fresh RPC comparison: re-acquire the same target with the same bounds and diff.
 * Differences usually mean state changed; they do not by themselves mean the
 * original report was wrong.
 */
export async function compareLive(
  manifest: EvidenceManifest,
  rpc: RpcAdapter,
  capability: ClusterCapability,
  opts: { now: () => Date; signal?: AbortSignal },
): Promise<LiveDiff> {
  if (rpc.cluster !== manifest.bundle.cluster) {
    throw new QshiftError("cluster-mismatch", "manifest and RPC adapter are for different clusters", { manifest: manifest.bundle.cluster, adapter: rpc.cluster });
  }
  const bundle = await acquire(rpc, {
    cluster: manifest.bundle.cluster,
    target: manifest.bundle.target,
    commitment: manifest.bundle.commitment,
    bounds: manifest.bundle.bounds,
    now: opts.now,
    signal: opts.signal,
  });
  if (bundle.genesisHash !== manifest.bundle.genesisHash) {
    throw new QshiftError("cluster-mismatch", "live genesis hash differs from the manifest's");
  }
  const live = evaluate(bundle, capability);
  const before = new Map(manifest.bundle.snapshots.map((s) => [s.address, s.dataSha256 + ":" + s.lamports + ":" + String(s.owner)]));
  const after = new Map(bundle.snapshots.map((s) => [s.address, s.dataSha256 + ":" + s.lamports + ":" + String(s.owner)]));
  const changedAccounts: LiveDiff["changedAccounts"] = [];
  for (const address of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    if (before.get(address) !== after.get(address)) {
      changedAccounts.push({ address, before: before.get(address)?.slice(0, 64) ?? null, after: after.get(address)?.slice(0, 64) ?? null });
    }
  }
  // Compare findings ignoring slot numbers and data hashes, which change with every read.
  const strip = (f: ScanReport["findings"][number]) =>
    canonicalize({ ...f, evidence: f.evidence.map((e) => ({ address: e.address, field: e.field, value: e.value })) });
  const old = new Map(manifest.report.findings.map((f) => [f.id, f]));
  const now = new Map(live.findings.map((f) => [f.id, f]));
  const added = [...now.values()].filter((f) => !old.has(f.id)).map((f) => ({ id: f.id, title: f.title }));
  const removed = [...old.values()].filter((f) => !now.has(f.id)).map((f) => ({ id: f.id, title: f.title }));
  const changed = [...now.values()].filter((f) => old.has(f.id) && strip(old.get(f.id)!) !== strip(f)).map((f) => ({ id: f.id, title: f.title }));
  const notes = ["Compared against a fresh provider read. RPC responses are not state proofs."];
  if (!live.coverage.complete) notes.push("The live read has incomplete coverage; some differences may be read failures rather than state changes.");
  return {
    mode: "fresh-rpc-comparison",
    comparedAt: opts.now().toISOString(),
    changedAccounts,
    findingsAdded: added,
    findingsRemoved: removed,
    findingsChanged: changed,
    identical: changedAccounts.length === 0 && added.length === 0 && removed.length === 0 && changed.length === 0,
    notes,
  };
}
