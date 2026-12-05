/**
 * Live read-only smoke test. Scans a handful of long-standing public accounts on
 * mainnet-beta and devnet and compares the result with facts that are public
 * knowledge. It reads public data only; it cannot write anything.
 *
 *   node scripts/live-smoke.ts            # public endpoints, or QSHIFT_RPC_URL for mainnet
 *
 * Exit codes: 0 all expectations met, 1 an expectation failed (a real defect),
 * 3 the provider was unreachable or rate limited (nothing learned).
 */
import { KNOWN_PROGRAMS, PROGRAM_IDS, QshiftError, parseAccount, scan, verifyManifest } from "@qshift/core";
import { allCapabilities, getCapability } from "@qshift/protocol-adapters";
import { DEFAULT_ENDPOINTS, JsonRpcAdapter } from "@qshift/solana-adapters";
import type { ClusterId, EvidenceManifest } from "@qshift/schemas";

interface Case {
  /** Informational: a miss is reported but does not fail the run. */
  optional?: boolean;
  name: string;
  cluster: ClusterId;
  address: string;
  expect: (m: EvidenceManifest) => string[];
}

const has = (m: EvidenceManifest, rule: string) => m.report.findings.some((f) => f.ruleId === rule);
const need = (ok: boolean, message: string): string[] => (ok ? [] : [message]);
const target = (m: EvidenceManifest) => {
  const snap = m.bundle.snapshots.find((s) => s.address === m.bundle.target);
  return snap ? parseAccount(snap) : null;
};

const CASES: Case[] = [
  {
    name: "USDC mint (SPL Token, 6 decimals, issuer keeps mint and freeze authority)",
    cluster: "mainnet-beta",
    address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    expect: (m) => {
      const p = target(m);
      return [
        ...need(p?.kind === "mint" && p.program === "spl-token", "expected an SPL Token mint"),
        ...need(p?.kind === "mint" && p.decimals === 6, "expected 6 decimals"),
        ...need(has(m, "QS-TOK-001"), "expected an active mint authority"),
        ...need(has(m, "QS-TOK-003"), "expected an active freeze authority"),
      ];
    },
  },
  {
    name: "Wrapped SOL mint (9 decimals, no freeze authority)",
    cluster: "mainnet-beta",
    address: "So11111111111111111111111111111111111111112",
    expect: (m) => {
      const p = target(m);
      return [
        ...need(p?.kind === "mint" && p.decimals === 9, "expected a mint with 9 decimals"),
        ...need(has(m, "QS-TOK-004"), "expected no freeze authority"),
      ];
    },
  },
  {
    // The first live run (5 Dec 2026) showed this program now sits under the upgradeable
    // loader with no upgrade authority, not under BPF loader 2 as older references say.
    name: "SPL Token program (code cannot be replaced)",
    cluster: "mainnet-beta",
    address: PROGRAM_IDS.splToken,
    expect: (m) => [
      ...need(m.report.targetKind === "program", "expected a program"),
      ...need(has(m, "QS-PRG-002") || has(m, "QS-PRG-003"), "expected no upgrade authority"),
      ...need(m.report.coverage.complete, "expected complete coverage"),
    ],
  },
  {
    name: "Token-2022 program (upgradeable loader)",
    cluster: "mainnet-beta",
    address: PROGRAM_IDS.token2022,
    expect: (m) => {
      const p = target(m);
      return [
        ...need(p?.kind === "program" && p.loader === "upgradeable", "expected a program under the upgradeable loader"),
        ...need(has(m, "QS-PRG-001") || has(m, "QS-PRG-002"), "expected the upgrade authority to be resolved"),
        ...need(m.report.coverage.truncatedAccounts.length === 0, "program data header should not count as truncated"),
      ];
    },
  },
  {
    // Confirmed live on 5 Dec 2026: a Token-2022 mint with eight extensions, all decoded.
    name: "PayPal USD mint (Token-2022 with extensions)",
    cluster: "mainnet-beta",
    address: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo",
    expect: (m) => {
      const p = target(m);
      if (p?.kind === "mint") console.log(`            extensions=${p.extensions.map((e) => `${e.name}${e.supported ? "" : "(not decoded)"}${e.malformed ? "(malformed)" : ""}`).join(",") || "none"}`);
      return [
        ...need(p?.kind === "mint" && p.program === "token-2022", "expected a Token-2022 mint"),
        ...need(p?.kind === "mint" && p.extensions.length > 0 && p.extensions.every((e) => !e.malformed), "expected extensions that decode cleanly"),
      ];
    },
  },
  {
    name: "System Program (native)",
    cluster: "mainnet-beta",
    address: PROGRAM_IDS.system,
    expect: (m) => need(m.report.targetKind === "program", "expected a program"),
  },
  {
    name: "Devnet genesis and SPL Token program",
    cluster: "devnet",
    address: PROGRAM_IDS.splToken,
    expect: (m) => need(m.report.targetKind === "program", "expected a program"),
  },
];

// Every program QSHIFT names without parsing must at least exist as a program on mainnet.
for (const [address, entry] of Object.entries(KNOWN_PROGRAMS)) {
  CASES.push({
    name: `Named program exists on chain: ${entry.name}`,
    cluster: "mainnet-beta",
    address,
    expect: (m) => need(m.report.targetKind === "program", `expected ${address} to be an executable program`),
  });
}

const adapters = new Map<ClusterId, JsonRpcAdapter>();
function adapterFor(cluster: ClusterId): JsonRpcAdapter {
  if (!adapters.has(cluster)) {
    const endpoint = (cluster === "mainnet-beta" ? process.env.QSHIFT_RPC_URL : undefined) || DEFAULT_ENDPOINTS[cluster]!;
    adapters.set(cluster, new JsonRpcAdapter({ cluster, endpoint, timeoutMs: 20_000 }));
  }
  return adapters.get(cluster)!;
}

let failed = 0;
let unreachable = 0;
let passed = 0;
for (const c of CASES) {
  try {
    const m = await scan(adapterFor(c.cluster), getCapability(c.cluster), { cluster: c.cluster, target: c.address, now: () => new Date() });
    const verification = await verifyManifest(JSON.parse(JSON.stringify(m)), { now: () => new Date(), knownCapabilities: allCapabilities() });
    const providerDown = m.report.targetKind === "not-retrieved";
    const problems = providerDown ? [] : [...c.expect(m), ...need(verification.ok, "manifest did not verify by local replay")];
    const status = providerDown ? "UNREACHABLE" : problems.length ? (c.optional ? "NOTE" : "FAIL") : "ok";
    if (providerDown) unreachable++;
    else if (problems.length && !c.optional) failed++;
    else if (!problems.length) passed++;
    console.log(`${status.padEnd(11)} ${c.cluster.padEnd(12)} ${c.name}`);
    console.log(`            kind=${m.report.targetDescription}; label=${m.report.summary.label}; accounts=${m.report.coverage.nodesFetched}; coverage=${m.report.coverage.complete ? "complete" : "incomplete"}; slots=${m.bundle.slotMin}-${m.bundle.slotMax}`);
    console.log(`            rules=${[...new Set(m.report.findings.map((f) => f.ruleId))].sort().join(",")}`);
    if (!m.report.coverage.complete) {
      const reasons = new Map<string, number>();
      for (const u of m.bundle.unfetched) reasons.set(u.reason, (reasons.get(u.reason) ?? 0) + 1);
      console.log(`            incomplete because: not read=${[...reasons].map(([r, n]) => `${r}×${n}`).join(",") || "0"}; truncated=${m.report.coverage.truncatedAccounts.length}; no parser for=${m.report.coverage.unsupportedParsers.length}; provider failures=${m.report.coverage.providerFailures.length}`);
    }
    for (const p of problems) console.log(`            PROBLEM: ${p}`);
    for (const f of m.report.coverage.providerFailures) console.log(`            provider failure: ${f.method} ${f.errorCode}`);
  } catch (e) {
    const code = e instanceof QshiftError ? e.code : "error";
    // A genesis mismatch means a compiled-in constant is wrong: that is a defect, not an outage.
    if (code === "cluster-mismatch") failed++;
    else unreachable++;
    console.log(`${(code === "cluster-mismatch" ? "FAIL" : "UNREACHABLE").padEnd(11)} ${c.cluster.padEnd(12)} ${c.name}`);
    console.log(`            ${code}: ${e instanceof Error ? e.message : "unknown"}`);
  }
  await new Promise((r) => setTimeout(r, 1500));
}
console.log(`\nlive smoke: ${passed} ok, ${failed} failed, ${unreachable} unreachable, of ${CASES.length}`);
process.exitCode = failed > 0 ? 1 : unreachable > 0 ? 3 : 0;
