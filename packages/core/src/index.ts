/**
 * @qshift/core — the public, deterministic analysis engine.
 *
 *   RPC/provider -> acquire() -> SnapshotBundle -> evaluate() -> ScanReport
 *                                     \-> buildManifest() -> EvidenceManifest -> verifyManifest()
 *
 * Runs in Node >= 22 and in browsers with no dependencies. Never signs, never holds
 * secrets, never sends transactions.
 */
export * from "./primitives.ts";
export * from "./parsers.ts";
export * from "./evaluate.ts";
export * from "./acquire.ts";
export * from "./manifest.ts";
export * from "./control.ts";
export * from "./pulse.ts";
export { RULES, RULESET_VERSION, ruleVersions } from "@qshift/rules";
