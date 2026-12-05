/**
 * Differential validation against live chain data.
 *
 * Every Solana RPC node can decode well-known accounts itself ("jsonParsed"
 * encoding; the decoder ships with the validator). This script reads the same
 * accounts twice from a public endpoint: once as raw bytes decoded by QSHIFT's
 * own parsers, once as decoded by the node, and compares field by field. A
 * mismatch means one of the two decoders is wrong about real on-chain data.
 *
 * It then runs a full scan of a real wallet with many holdings, found at run
 * time (the owner of a large token account), to exercise the portfolio path on
 * data nobody on this project wrote.
 *
 * Read-only. No address of a private person is stored in the repository, and
 * discovered addresses are printed in shortened form only.
 *
 *   node scripts/live-diff.ts
 *
 * Exit codes: 0 no mismatch, 1 a mismatch (a real defect), 3 provider
 * unreachable or method not offered (nothing learned).
 */
import { PROGRAM_IDS, QshiftError, parseAccount, scan, verifyManifest } from "@qshift/core";
import { allCapabilities, getCapability } from "@qshift/protocol-adapters";
import { DEFAULT_ENDPOINTS, JsonRpcAdapter } from "@qshift/solana-adapters";
import type { AccountSnapshot, ParsedAccount } from "@qshift/schemas";

const cluster = "mainnet-beta" as const;
const endpoint = process.env.QSHIFT_RPC_URL || DEFAULT_ENDPOINTS[cluster]!;
const adapter = new JsonRpcAdapter({ cluster, endpoint, timeoutMs: 20_000 });
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

// Methods that public endpoints often refuse are tried on each known endpoint in turn,
// with one pause-and-retry when rate limited.
const ENDPOINTS = [...new Set([endpoint, "https://api.mainnet-beta.solana.com"])];
let nextId = 1;
async function rpcAt(url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new QshiftError(res.status === 429 ? "rate-limited" : "unavailable", `HTTP ${res.status}`);
  const json = (await res.json()) as { result?: unknown; error?: { code: number } };
  if (json.error) throw new QshiftError("unavailable", `RPC error ${json.error.code}`);
  return json.result;
}
async function rpc(method: string, params: unknown[]): Promise<unknown> {
  let last: unknown = null;
  for (const url of ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await rpcAt(url, method, params);
      } catch (e) {
        last = e;
        if (!(e instanceof QshiftError && e.code === "rate-limited")) break;
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  }
  throw last;
}

type NodeParsed = { type: string; info: Record<string, unknown> } | null;
async function both(address: string, maxBytes = 8192): Promise<{ mine: ParsedAccount; node: NodeParsed; slotGap: number }> {
  const raw = await adapter.getMultipleAccounts([address], { commitment: "finalized", maxBytes });
  const account = raw.accounts[0];
  const snapshot: AccountSnapshot = {
    cluster,
    genesisHash: "",
    address,
    exists: account != null,
    owner: account?.owner ?? null,
    executable: account?.executable ?? false,
    lamports: account?.lamports ?? "0",
    dataBase64: account ? Buffer.from(account.data).toString("base64") : "",
    dataLength: account?.space ?? 0,
    dataTruncated: account ? account.space > account.data.length : false,
    dataSha256: "",
    slot: raw.slot,
  } as AccountSnapshot;
  const mine = parseAccount(snapshot);
  const res = (await rpc("getAccountInfo", [address, { encoding: "jsonParsed", commitment: "finalized" }])) as { context: { slot: number }; value: { data: { parsed?: NodeParsed } | unknown } | null };
  const data = res.value?.data as { parsed?: NodeParsed } | undefined;
  return { mine, node: data && typeof data === "object" && "parsed" in data ? (data.parsed ?? null) : null, slotGap: Math.abs(res.context.slot - raw.slot) };
}

let mismatches = 0;
let compared = 0;
let skipped = 0;
function eq(what: string, mine: unknown, node: unknown): void {
  compared++;
  const same = JSON.stringify(mine) === JSON.stringify(node);
  if (!same) {
    mismatches++;
    console.log(`  MISMATCH ${what}: qshift=${JSON.stringify(mine)} node=${JSON.stringify(node)}`);
  }
}
const lower = (s: string) => s.toLowerCase();

async function diffMint(name: string, address: string, liveSupply: boolean): Promise<void> {
  const { mine, node, slotGap } = await both(address);
  console.log(`mint        ${name}`);
  if (mine.kind !== "mint" || node?.type !== "mint") {
    mismatches++;
    return console.log(`  MISMATCH kind: qshift=${mine.kind} node=${node?.type ?? "not decoded"}`);
  }
  const i = node.info;
  eq("mintAuthority", mine.mintAuthority, i.mintAuthority ?? null);
  eq("freezeAuthority", mine.freezeAuthority, i.freezeAuthority ?? null);
  eq("decimals", mine.decimals, i.decimals);
  eq("isInitialized", mine.initialized, i.isInitialized);
  // Supply changes between the two reads on busy mints; only compare it when both reads saw the same slot.
  if (!liveSupply || slotGap === 0) eq("supply", mine.supply, i.supply);
  else console.log(`  note: supply not compared (reads ${slotGap} slots apart on a mint whose supply moves)`);
  const theirs = Array.isArray(i.extensions) ? (i.extensions as { extension: string }[]).map((e) => lower(e.extension)).sort() : [];
  const ours = mine.extensions.map((e) => lower(e.name)).sort();
  eq("extension list", ours, theirs);
  console.log(`  compared with the node's decoder: authorities, decimals, ${ours.length} extension(s)`);
}

async function diffProgram(name: string, address: string): Promise<void> {
  const { mine, node } = await both(address);
  console.log(`program     ${name}`);
  if (mine.kind !== "program" || mine.loader !== "upgradeable" || node?.type !== "program") {
    mismatches++;
    return console.log(`  MISMATCH kind: qshift=${mine.kind} node=${node?.type ?? "not decoded"}`);
  }
  eq("programData address", mine.programData, node.info.programData);
  // Only the 45-byte header is needed; the node decodes the same header.
  const data = await both(mine.programData, 64);
  if (data.mine.kind !== "program-data" || data.node?.type !== "programData") {
    mismatches++;
    return console.log(`  MISMATCH program data kind: qshift=${data.mine.kind} node=${data.node?.type ?? "not decoded"}`);
  }
  eq("upgrade authority", data.mine.upgradeAuthority, data.node.info.authority ?? null);
  eq("last deploy slot", data.mine.lastDeploySlot, String(data.node.info.slot));
}

async function largestAccounts(mint: string): Promise<string[]> {
  const res = (await rpc("getTokenLargestAccounts", [mint, { commitment: "finalized" }])) as { value: { address: string }[] };
  return res.value.map((v) => v.address);
}

const seenTokenAccounts = new Set<string>();
async function diffTokenAccount(address: string): Promise<string | null> {
  if (seenTokenAccounts.has(address)) return null; // already compared before a retry
  await pause(1200);
  const { mine, node, slotGap } = await both(address);
  seenTokenAccounts.add(address);
  if (mine.kind !== "token-account" || node?.type !== "account") {
    mismatches++;
    console.log(`  MISMATCH kind for ${short(address)}: qshift=${mine.kind} node=${node?.type ?? "not decoded"}`);
    return null;
  }
  const i = node.info as { mint: string; owner: string; state: string; isNative: boolean; delegate?: string; closeAuthority?: string; tokenAmount: { amount: string } };
  eq(`mint of ${short(address)}`, mine.mint, i.mint);
  eq(`owner of ${short(address)}`, mine.owner, i.owner);
  eq(`state of ${short(address)}`, mine.state, i.state);
  eq(`isNative of ${short(address)}`, mine.isNative, i.isNative);
  eq(`delegate of ${short(address)}`, mine.delegate, i.delegate ?? null);
  eq(`closeAuthority of ${short(address)}`, mine.closeAuthority, i.closeAuthority ?? null);
  if (slotGap === 0) eq(`amount of ${short(address)}`, mine.amount, i.tokenAmount.amount);
  return mine.owner;
}

const unreachable = (e: unknown) => e instanceof QshiftError && (e.code === "unavailable" || e.code === "rate-limited");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Public endpoints rate-limit shared CI runners, so a refused step is retried once after a pause. */
async function step(label: string, run: () => Promise<void>): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await pause(attempt === 0 ? 1500 : 25_000);
      await run();
      return;
    } catch (e) {
      if (!unreachable(e) && !(e instanceof Error && /fetch failed|timeout|aborted/i.test(e.message))) throw e;
      if (attempt === 0) continue;
      skipped++;
      console.log(`SKIPPED     ${label}: provider did not answer (${e instanceof Error ? e.message.replace(/https?:\/\/\S+/g, "<endpoint>") : "error"})`);
    }
  }
}

await step("USDC mint", () => diffMint("USDC (SPL Token)", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", true));
await step("Wrapped SOL mint", () => diffMint("Wrapped SOL (SPL Token)", "So11111111111111111111111111111111111111112", false));
await step("PayPal USD mint", () => diffMint("PayPal USD (Token-2022 with extensions)", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", true));
await step("Token-2022 program", () => diffProgram("Token-2022 program", PROGRAM_IDS.token2022));
await step("SPL Token program", () => diffProgram("SPL Token program", PROGRAM_IDS.splToken));

// Token accounts and real wallets, discovered at run time. First choice: the largest
// holders of a mint (often refused by public endpoints). Fallback: the role holders
// named inside the mints themselves (issuer addresses, read from the chain just now)
// and whatever token accounts those addresses own.
const owners: string[] = [];
const PYUSD = "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
let tokenAccountsCompared = 0;
await step("token accounts (largest holders)", async () => {
  const accounts = (await largestAccounts(PYUSD)).slice(0, 6);
  console.log(`accounts    ${accounts.length} largest PayPal USD token accounts (Token-2022, with extensions)`);
  for (const a of accounts) {
    const owner = await diffTokenAccount(a);
    if (owner) owners.push(owner);
    tokenAccountsCompared++;
  }
});
if (tokenAccountsCompared === 0) {
  await step("token accounts (owned by on-chain role holders)", async () => {
    const roleHolders = new Set<string>();
    for (const mint of [PYUSD, USDC]) {
      const { mine } = await both(mint);
      if (mine.kind !== "mint") continue;
      for (const a of [mine.mintAuthority, mine.freezeAuthority, ...mine.extensions.flatMap((e) => e.authorities.map((x) => x.address))]) if (a) roleHolders.add(a);
    }
    console.log(`discovery   ${roleHolders.size} role holder(s) named by the USDC and PayPal USD mints`);
    for (const holder of roleHolders) {
      owners.push(holder);
      for (const programId of [PROGRAM_IDS.splToken, PROGRAM_IDS.token2022]) {
        if (tokenAccountsCompared >= 8) break;
        const res = await adapter.getTokenAccountsByOwner(holder, programId, { commitment: "finalized", maxBytes: 8192, limit: 4 });
        for (const { address } of res.accounts) {
          await diffTokenAccount(address);
          tokenAccountsCompared++;
        }
      }
    }
    console.log(`accounts    ${tokenAccountsCompared} token account(s) owned by those role holders compared with the node's decoder`);
  });
}

await step("portfolio scan", async () => {
  let best: { owner: string; holdings: number; coverage: boolean; outcome: string; unfetched: number; truncated: boolean } | null = null;
  for (const owner of [...new Set(owners)].slice(0, 4)) {
    await pause(3000);
    const m = await scan(adapter, getCapability(cluster), { cluster, target: owner, now: () => new Date() });
    if (m.report.targetKind === "not-retrieved") continue;
    const v = await verifyManifest(JSON.parse(JSON.stringify(m)), { now: () => new Date(), knownCapabilities: allCapabilities() });
    const holdings = m.report.inventory?.tokenAccounts.length ?? 0;
    console.log(`portfolio   ${short(owner)} kind=${m.report.targetKind} holdings=${holdings}${m.report.inventory?.truncated ? "+" : ""} accounts read=${m.report.coverage.nodesFetched} not read=${m.bundle.unfetched.length} coverage=${m.report.coverage.complete ? "complete" : "incomplete"} verification=${v.outcome}`);
    eq(`replay of ${short(owner)}`, v.outcome, "reproduced");
    // Honesty check: anything left unread or cut off must show as incomplete coverage.
    if (m.bundle.unfetched.length > 0 || m.report.inventory?.truncated) eq(`coverage honesty for ${short(owner)}`, m.report.coverage.complete, false);
    if (!best || holdings > best.holdings) best = { owner, holdings, coverage: m.report.coverage.complete, outcome: v.outcome, unfetched: m.bundle.unfetched.length, truncated: m.report.inventory?.truncated ?? false };
  }
  if (!best) {
    skipped++;
    console.log("SKIPPED     portfolio scan: no owner could be read");
  } else console.log(`  largest portfolio scanned held ${best.holdings}${best.truncated ? "+" : ""} token account(s)`);
});

console.log(`\nlive differential: ${compared} field comparison(s), ${mismatches} mismatch(es), ${skipped} step(s) skipped`);
process.exitCode = mismatches > 0 ? 1 : compared === 0 ? 3 : 0;
