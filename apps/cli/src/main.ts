#!/usr/bin/env node
/**
 * qshift — local CLI over the open-source engine. No hosted account or API key.
 * Read-only: it reads public chain data from the RPC endpoint you choose and never
 * asks for, reads or stores a key or seed phrase.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CLUSTERS, LABEL_TEXT, type ClusterId, type EvidenceManifest } from "@qshift/schemas";
import { MAX_MANIFEST_BYTES, PERMISSION_TEXT, QshiftError, RULES, RULESET_VERSION, assertAddress, compareLive, controlPaths, evaluateScenario, isQshiftError, parseScenario, scan, validateManifest, verifyManifest, type Constraint } from "@qshift/core";
import { CAPABILITY_MANIFEST_VERSION, SOURCES, allCapabilities, getCapability } from "@qshift/protocol-adapters";
import { DEFAULT_ENDPOINTS, JsonRpcAdapter } from "@qshift/solana-adapters";
import { validateLaunchConfig } from "@qshift/tx-planner";

const HELP = `qshift — read-only evidence for Solana's post-quantum transition
Independent. Not affiliated with the Solana Foundation.

Usage:
  qshift scan <address> [--cluster mainnet-beta|devnet|testnet] [--rpc <https-url>] [--json] [--out <file>]
  qshift verify <manifest.json> [--live] [--rpc <https-url>] [--json]
  qshift paths <manifest.json> [--json]                       who controls what in a saved report (offline)
  qshift whatif <manifest.json> --quantum | --stolen <addr,addr> | --revoke <path-id> [--json]   simulated, offline
  qshift capabilities [--json]
  qshift rules [--json]
  qshift launch-check <config.json> [--json]
  qshift fixture [<label-number>] [--json] [--out <file>]     (synthetic data, clearly labelled)

The RPC endpoint comes from --rpc, then $QSHIFT_RPC_URL, then the public endpoint for the cluster.
Exit codes: 0 ok, 1 error, 2 verification failed.`;

interface Args {
  positional: string[];
  flags: Map<string, string | true>;
}

const VALUE_FLAGS = new Set(["cluster", "rpc", "out", "stolen", "revoke"]);
const BOOL_FLAGS = new Set(["json", "live", "help", "quantum"]);

export function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const name = a.slice(2);
    if (BOOL_FLAGS.has(name)) flags.set(name, true);
    else if (VALUE_FLAGS.has(name)) {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new QshiftError("invalid-input", `--${name} needs a value`);
      flags.set(name, v);
    } else throw new QshiftError("invalid-input", `unknown option --${name}`);
  }
  return { positional, flags };
}

function clusterOf(args: Args): ClusterId {
  const v = args.flags.get("cluster") ?? "mainnet-beta";
  if (typeof v !== "string" || !CLUSTERS.includes(v as ClusterId) || v === "localnet") {
    throw new QshiftError("invalid-input", "--cluster must be mainnet-beta, devnet or testnet");
  }
  return v as ClusterId;
}

function adapter(args: Args, cluster: ClusterId, env: Record<string, string | undefined>): JsonRpcAdapter {
  const flag = args.flags.get("rpc");
  const endpoint = (typeof flag === "string" ? flag : undefined) ?? env.QSHIFT_RPC_URL ?? DEFAULT_ENDPOINTS[cluster];
  if (!endpoint) throw new QshiftError("invalid-input", "no RPC endpoint: pass --rpc");
  return new JsonRpcAdapter({ cluster, endpoint });
}

const short = (a: string) => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

export function renderReport(m: EvidenceManifest, fixture = false): string {
  const r = m.report;
  const lines: string[] = [];
  if (fixture) lines.push("*** SYNTHETIC FIXTURE DATA — not on-chain state ***", "");
  lines.push(`QSHIFT report  ${r.target}`);
  lines.push(`  cluster      ${r.cluster}   slots ${r.coverage.slotMin ?? "?"}–${r.coverage.slotMax ?? "?"} (${m.bundle.commitment})`);
  lines.push(`  kind         ${r.targetDescription}`);
  lines.push(`  status       ${r.summary.text}`);
  lines.push(`  coverage     ${r.coverage.complete ? "complete within bounds" : "INCOMPLETE"} — ${r.coverage.nodesFetched} accounts read, ${r.coverage.nodesUnfetched} not retrieved`);
  lines.push(`  report id    ${m.digest.value}`);
  for (const [title, dimension] of [["Authorization (cryptographic transition)", "cryptographic-transition"], ["Admin controls", "admin-control"], ["Coverage", "coverage"]] as const) {
    const fs = r.findings.filter((f) => f.dimension === dimension);
    if (!fs.length) continue;
    lines.push("", title);
    for (const f of fs) {
      const label = dimension === "cryptographic-transition" ? ` [${LABEL_TEXT[f.state]}]` : "";
      lines.push(`  ${f.severity.padEnd(9)} ${f.ruleId}  ${f.title}${label}`);
      lines.push(`            subject ${short(f.subject)}${f.dependencyPath.length > 1 ? `  via ${f.dependencyPath.map(short).join(" → ")}` : ""}`);
    }
  }
  if (r.inventory) {
    lines.push("", `Inventory: ${r.inventory.lamports} lamports, ${r.inventory.tokenAccounts.length} token accounts, ${r.inventory.stakeAccounts.length} stake accounts${r.inventory.truncated ? " (truncated)" : ""}`);
  }
  for (const n of r.coverage.notes) lines.push(`  note: ${n}`);
  lines.push("", "Classical authorization is a conditional future exposure, not a present problem. No action is needed today.", "QSHIFT is independent and not affiliated with the Solana Foundation.");
  return lines.join("\n");
}

function emit(args: Args, manifest: EvidenceManifest, out: (s: string) => void, fixture = false): void {
  const file = args.flags.get("out");
  if (typeof file === "string") {
    writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
    out(`Wrote manifest to ${file}`);
  }
  out(args.flags.has("json") ? JSON.stringify(manifest, null, 2) : renderReport(manifest, fixture));
}

export async function run(argv: string[], io: { out: (s: string) => void; err: (s: string) => void; env: Record<string, string | undefined> }): Promise<number> {
  try {
    const args = parseArgs(argv);
    const [command, ...rest] = args.positional;
    const json = args.flags.has("json");
    const now = () => new Date();
    if (!command || args.flags.has("help") || command === "help") {
      io.out(HELP);
      return 0;
    }
    switch (command) {
      case "scan": {
        const target = assertAddress(rest[0], "address");
        const cluster = clusterOf(args);
        emit(args, await scan(adapter(args, cluster, io.env), getCapability(cluster), { cluster, target, now }), io.out);
        return 0;
      }
      case "paths":
      case "whatif": {
        // Offline: works on a saved report only. The report must verify before anything is derived from it.
        if (!rest[0]) throw new QshiftError("invalid-input", `${command} needs a manifest file`);
        const text = readFileSync(rest[0], "utf8");
        if (text.length > MAX_MANIFEST_BYTES) throw new QshiftError("too-large", "manifest file is too large");
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new QshiftError("malformed", "manifest file is not valid JSON");
        }
        const check = await verifyManifest(parsed, { now, knownCapabilities: allCapabilities() });
        if (check.outcome !== "reproduced") throw new QshiftError("malformed", `the report could not be verified (${check.outcome}); nothing is derived from it`);
        const manifest = validateManifest(parsed);
        const describe = (c: Constraint) => (c.kind === "single-signer" ? "one key" : c.kind === "threshold" ? `${c.m}-of-${c.n} multisig` : c.kind === "program" ? "a program (not analysed)" : "not resolved");
        if (command === "paths") {
          const paths = controlPaths(manifest);
          if (json) io.out(JSON.stringify({ target: manifest.report.target, cluster: manifest.report.cluster, paths }, null, 2));
          else {
            io.out(`Who controls what in ${manifest.report.target} (${manifest.report.cluster}), ${paths.length} power(s):`);
            for (const p of paths) io.out(`  ${p.role} on ${p.asset}: ${p.controller} (${describe(p.constraint)}) can ${PERMISSION_TEXT[p.permission]}\n    id ${p.id}`);
          }
          return 0;
        }
        const stolen = args.flags.get("stolen");
        const revoke = args.flags.get("revoke");
        const scenario = parseScenario(
          args.flags.has("quantum") ? { kind: "classical-signatures-broken" }
            : typeof stolen === "string" ? { kind: "signers-compromised", signers: stolen.split(",") }
            : typeof revoke === "string" ? { kind: "role-revoked", pathId: revoke }
            : null,
        );
        const result = evaluateScenario(manifest, scenario);
        if (json) io.out(JSON.stringify(result, null, 2));
        else {
          io.out("SIMULATED — a what-if on a saved report. Not an observation. Nothing was read or sent.");
          for (const x of result.paths) io.out(`  ${x.attackerCanExercise.toUpperCase().padEnd(8)} ${x.path.role} on ${x.path.asset} — ${x.reason}`);
          for (const n of result.notes) io.out(`  note: ${n}`);
        }
        return 0;
      }
      case "verify": {
        if (!rest[0]) throw new QshiftError("invalid-input", "verify needs a manifest file");
        const text = readFileSync(rest[0], "utf8");
        if (text.length > MAX_MANIFEST_BYTES) throw new QshiftError("too-large", "manifest file is too large");
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new QshiftError("malformed", "manifest file is not valid JSON");
        }
        const result = await verifyManifest(parsed, { now, knownCapabilities: allCapabilities() });
        let live = null;
        if (args.flags.has("live") && result.ok) {
          const manifest = validateManifest(parsed);
          const cluster = manifest.bundle.cluster;
          if (cluster === "localnet") throw new QshiftError("unsupported", "a fixture manifest cannot be compared with a live cluster");
          live = await compareLive(manifest, adapter(args, cluster, io.env), getCapability(cluster), { now });
        }
        if (json) io.out(JSON.stringify({ verification: result, live }, null, 2));
        else {
          const word = { reproduced: "PASSED (reproduced)", "integrity-only": "INTEGRITY ONLY (capability provenance not checked)", inconclusive: "INCONCLUSIVE (not verified)", failed: "FAILED" }[result.outcome];
          io.out(`Local replay verification: ${word}${result.stale ? " (report is stale)" : ""}`);
          for (const c of result.checks) io.out(`  ${c.status.toUpperCase().padEnd(7)} ${c.title} — ${c.detail}`);
          if (live) {
            io.out(`Fresh RPC comparison: ${live.identical ? "no differences" : "state differs"}`);
            for (const f of live.findingsAdded) io.out(`  + ${f.title}`);
            for (const f of live.findingsRemoved) io.out(`  - ${f.title}`);
            for (const f of live.findingsChanged) io.out(`  ~ ${f.title}`);
          }
        }
        return result.ok ? 0 : 2;
      }
      case "capabilities": {
        if (json) io.out(JSON.stringify({ manifestVersion: CAPABILITY_MANIFEST_VERSION, capabilities: allCapabilities(), sources: SOURCES }, null, 2));
        else {
          const cap = getCapability("mainnet-beta");
          io.out(`Capability manifest ${CAPABILITY_MANIFEST_VERSION} (sources checked ${cap.sourcesVerifiedAt}) — mainnet-beta`);
          io.out(`  transaction signatures accepted: ${cap.transactionSignatureSchemes.join(", ")}`);
          for (const [name, f] of Object.entries(cap.features)) io.out(`  ${name.padEnd(22)} ${f.state.padEnd(18)} ${f.enabled ? "enabled" : "disabled"}  ${f.summary}`);
        }
        return 0;
      }
      case "rules": {
        if (json) io.out(JSON.stringify({ ruleset: RULESET_VERSION, rules: RULES }, null, 2));
        else {
          io.out(`Ruleset ${RULESET_VERSION}`);
          for (const r of RULES) io.out(`  ${r.id} v${r.version}  [${r.dimension}] ${r.title} — ${r.summary}`);
        }
        return 0;
      }
      case "launch-check": {
        if (!rest[0]) throw new QshiftError("invalid-input", "launch-check needs a config file");
        let config: unknown;
        try {
          config = JSON.parse(readFileSync(rest[0], "utf8"));
        } catch {
          throw new QshiftError("malformed", "config file is not valid JSON");
        }
        const result = validateLaunchConfig(config);
        if (json) io.out(JSON.stringify(result, null, 2));
        else {
          io.out(result.valid ? "Configuration is valid (dry run only; QSHIFT builds no transactions)." : "Configuration is NOT valid.");
          for (const i of result.issues) io.out(`  ${i.level.toUpperCase().padEnd(7)} ${i.field}: ${i.message}`);
          for (const s of result.steps) io.out(`  ${String(s.order).padStart(2)}. ${s.action}${s.irreversible ? "  [IRREVERSIBLE]" : ""}`);
        }
        return result.valid ? 0 : 2;
      }
      case "fixture": {
        const fx = await import("@qshift/test-fixtures");
        const world = await fx.demoWorld();
        if (!rest[0]) {
          io.out("SYNTHETIC fixtures (not on-chain state):");
          world.directory.forEach((d, i) => io.out(`  ${String(i + 1).padStart(2)}. ${d.label} — ${d.description}`));
          return 0;
        }
        const entry = world.directory[Number(rest[0]) - 1];
        if (!entry) throw new QshiftError("invalid-input", "no such fixture number");
        const manifest = await scan(new fx.FixtureRpcAdapter(world.accounts), getCapability("localnet"), { cluster: "localnet", target: entry.address, now });
        emit(args, manifest, io.out, true);
        return 0;
      }
      default:
        throw new QshiftError("invalid-input", `unknown command "${command}". Run qshift help.`);
    }
  } catch (e) {
    if (isQshiftError(e)) io.err(`error [${e.code}]: ${e.message}`);
    else if (e instanceof Error && (e as NodeJS.ErrnoException).code === "ENOENT") io.err("error [not-found]: file not found");
    else if (e instanceof Error && (e as NodeJS.ErrnoException).code === "EEXIST") io.err("error [invalid-input]: output file already exists; refusing to overwrite");
    else io.err("error: unexpected failure");
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  run(process.argv.slice(2), { out: (s) => console.log(s), err: (s) => console.error(s), env: process.env }).then((code) => {
    process.exitCode = code;
  });
}
