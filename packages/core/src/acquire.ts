/**
 * Acquisition: the only part of the engine that performs I/O, and only through an
 * injected RpcAdapter. It never signs, never sends transactions and never needs a
 * wallet. Output is a SnapshotBundle that `evaluate` consumes deterministically.
 */
import type {
  AccountSnapshot,
  ClusterId,
  Commitment,
  DerivedAddress,
  RpcCallRecord,
  ScanBounds,
  SnapshotBundle,
  UnfetchedAddress,
} from "@qshift/schemas";
import { edgesOf } from "./evaluate.ts";
import { GENESIS_HASHES, PROGRAM_IDS, parseAccount } from "./parsers.ts";
import { QshiftError, assertAddress, bytesToBase64, decodeBase58, findProgramAddress, isQshiftError, sha256Hex } from "./primitives.ts";

export interface RpcAccount {
  owner: string;
  executable: boolean;
  lamports: string;
  /** Retrieved bytes (at most the requested maxBytes). */
  data: Uint8Array;
  /** Full data length on chain. */
  space: number;
}

export interface RpcReadOptions {
  commitment: Commitment;
  maxBytes: number;
  signal?: AbortSignal;
}

/** Read-only provider interface. There is deliberately no method that can write. */
export interface RpcAdapter {
  readonly cluster: ClusterId;
  getGenesisHash(signal?: AbortSignal): Promise<string>;
  getMultipleAccounts(addresses: string[], opts: RpcReadOptions): Promise<{ slot: number; accounts: (RpcAccount | null)[] }>;
  getTokenAccountsByOwner(
    owner: string,
    programId: string,
    opts: RpcReadOptions & { limit: number },
  ): Promise<{ slot: number; accounts: { address: string; account: RpcAccount }[]; truncated: boolean }>;
  /** Optional: many public providers disable the underlying query. */
  getStakeAccountsByWithdrawer?(
    withdrawer: string,
    opts: RpcReadOptions & { limit: number },
  ): Promise<{ slot: number; accounts: { address: string; account: RpcAccount }[]; truncated: boolean }>;
}

export const DEFAULT_BOUNDS: ScanBounds = {
  maxDepth: 3,
  maxNodes: 64,
  maxAccountBytes: 8192,
  maxTotalBytes: 512 * 1024,
  maxInventoryAccounts: 200,
};

/** Hard ceilings. Caller-supplied bounds are clamped to these. */
export const HARD_BOUNDS: ScanBounds = {
  maxDepth: 5,
  maxNodes: 256,
  maxAccountBytes: 16 * 1024,
  maxTotalBytes: 2 * 1024 * 1024,
  maxInventoryAccounts: 1000,
};

export function clampBounds(b: Partial<ScanBounds> | undefined): ScanBounds {
  const out = { ...DEFAULT_BOUNDS };
  for (const key of Object.keys(DEFAULT_BOUNDS) as (keyof ScanBounds)[]) {
    const v = b?.[key];
    if (v === undefined) continue;
    if (!Number.isSafeInteger(v) || v < 0) throw new QshiftError("invalid-input", `bound ${key} must be a non-negative integer`);
    out[key] = Math.min(v, HARD_BOUNDS[key]);
  }
  return out;
}

export interface AcquireOptions {
  cluster: ClusterId;
  target: string;
  commitment?: Commitment;
  bounds?: Partial<ScanBounds>;
  /** Injected clock, so tests and replays control time. */
  now: () => Date;
  signal?: AbortSignal;
}

const BATCH = 100;
const META_SEED = new TextEncoder().encode("metadata");

export async function acquire(rpc: RpcAdapter, opts: AcquireOptions): Promise<SnapshotBundle> {
  const target = assertAddress(opts.target, "target");
  if (rpc.cluster !== opts.cluster) {
    throw new QshiftError("cluster-mismatch", "RPC adapter is bound to a different cluster", { adapter: rpc.cluster, requested: opts.cluster });
  }
  const commitment: Commitment = opts.commitment ?? "finalized";
  const bounds = clampBounds(opts.bounds);
  const read: RpcReadOptions = { commitment, maxBytes: bounds.maxAccountBytes, signal: opts.signal };

  const rpcCalls: RpcCallRecord[] = [];
  const slots: number[] = [];
  const record = (method: string, count: number, slot: number | null, error?: unknown) => {
    if (slot !== null) slots.push(slot);
    rpcCalls.push({
      method,
      ok: error === undefined,
      slot,
      count,
      errorCode: error === undefined ? null : isQshiftError(error) ? error.code : "unavailable",
      errorMessage: error === undefined ? null : (error instanceof Error ? error.message : "provider error").slice(0, 200),
    });
  };

  // Establish chain identity first. Without it nothing else is meaningful.
  let genesisHash: string;
  try {
    genesisHash = await rpc.getGenesisHash(opts.signal);
  } catch (e) {
    throw new QshiftError("unavailable", `could not establish cluster identity: ${e instanceof Error ? e.message : "provider error"}`);
  }
  const expected = GENESIS_HASHES[opts.cluster];
  if (expected !== null && expected !== undefined && genesisHash !== expected) {
    throw new QshiftError("cluster-mismatch", "provider reported a genesis hash that is not this cluster's", { cluster: opts.cluster });
  }
  record("getGenesisHash", 0, null);

  const snapshots = new Map<string, AccountSnapshot>();
  const unfetched: UnfetchedAddress[] = [];
  const derived: DerivedAddress[] = [];
  const inventoryTokenAccounts: string[] = [];
  const inventoryStakeAccounts: string[] = [];
  let inventoryTruncated = false;
  let totalBytes = 0;

  const toSnapshot = async (address: string, account: RpcAccount | null, slot: number): Promise<AccountSnapshot> => {
    const data = account?.data ?? new Uint8Array(0);
    return {
      cluster: opts.cluster,
      genesisHash,
      address,
      exists: account !== null,
      owner: account?.owner ?? null,
      executable: account?.executable ?? false,
      lamports: account?.lamports ?? "0",
      dataBase64: bytesToBase64(data),
      dataLength: account?.space ?? 0,
      dataTruncated: account !== null && account.space > data.length,
      dataSha256: await sha256Hex(data),
      slot,
      commitment,
      retrievedAt: opts.now().toISOString(),
    };
  };

  const admit = async (address: string, account: RpcAccount | null, slot: number): Promise<boolean> => {
    const size = account?.data.length ?? 0;
    if (totalBytes + size > bounds.maxTotalBytes) {
      unfetched.push({ address, reason: "byte-bound" });
      return false;
    }
    totalBytes += size;
    snapshots.set(address, await toSnapshot(address, account, slot));
    return true;
  };

  const seen = new Set<string>([target]);
  // Graph nodes and inventory accounts have separate budgets: a wallet holding many
  // tokens must not use up the budget for the accounts those tokens point to.
  let graphNodes = 1;
  let frontier: string[] = [target];

  for (let depth = 0; frontier.length > 0; depth++) {
    if (depth > bounds.maxDepth) {
      for (const address of frontier) unfetched.push({ address, reason: "depth-bound" });
      break;
    }
    const fetchedThisLevel: string[] = [];
    for (let i = 0; i < frontier.length; i += BATCH) {
      const batch = frontier.slice(i, i + BATCH);
      try {
        const res = await rpc.getMultipleAccounts(batch, read);
        if (res.accounts.length !== batch.length) throw new QshiftError("malformed", "provider returned a different number of accounts than requested");
        record("getMultipleAccounts", batch.length, res.slot);
        for (let j = 0; j < batch.length; j++) {
          if (await admit(batch[j]!, res.accounts[j] ?? null, res.slot)) fetchedThisLevel.push(batch[j]!);
        }
      } catch (e) {
        record("getMultipleAccounts", batch.length, null, e);
        for (const address of batch) unfetched.push({ address, reason: "provider-failure" });
      }
    }

    const next: string[] = [];
    const enqueue = (address: string) => {
      if (seen.has(address) || address === PROGRAM_IDS.system) return;
      seen.add(address);
      if (graphNodes >= bounds.maxNodes) unfetched.push({ address, reason: "node-bound" });
      else {
        graphNodes++;
        next.push(address);
      }
    };

    // Owner inventory and metadata derivation apply to the scan target only.
    if (depth === 0 && snapshots.has(target)) {
      const tp = parseAccount(snapshots.get(target)!);
      if (tp.kind === "wallet" || tp.kind === "off-curve-system" || tp.kind === "missing") {
        for (const programId of [PROGRAM_IDS.splToken, PROGRAM_IDS.token2022]) {
          try {
            const remaining = bounds.maxInventoryAccounts - inventoryTokenAccounts.length;
            if (remaining <= 0) {
              inventoryTruncated = true;
              break;
            }
            const res = await rpc.getTokenAccountsByOwner(target, programId, { ...read, limit: remaining });
            record("getTokenAccountsByOwner", res.accounts.length, res.slot);
            if (res.truncated) inventoryTruncated = true;
            for (const { address, account } of res.accounts.slice(0, remaining)) {
              assertAddress(address, "token account address");
              if (seen.has(address)) continue;
              seen.add(address);
              if (await admit(address, account, res.slot)) {
                inventoryTokenAccounts.push(address);
                fetchedThisLevel.push(address);
              }
            }
          } catch (e) {
            record("getTokenAccountsByOwner", 0, null, e);
          }
        }
        if (rpc.getStakeAccountsByWithdrawer) {
          try {
            const res = await rpc.getStakeAccountsByWithdrawer(target, { ...read, limit: 50 });
            record("getProgramAccounts(stake by withdrawer)", res.accounts.length, res.slot);
            if (res.truncated) inventoryTruncated = true;
            for (const { address, account } of res.accounts) {
              assertAddress(address, "stake account address");
              if (seen.has(address)) continue;
              seen.add(address);
              if (await admit(address, account, res.slot)) {
                inventoryStakeAccounts.push(address);
                fetchedThisLevel.push(address);
              }
            }
          } catch (e) {
            record("getProgramAccounts(stake by withdrawer)", 0, null, e);
          }
        }
      }
      if (tp.kind === "mint") {
        const pda = await findProgramAddress(
          [META_SEED, decodeBase58(PROGRAM_IDS.metaplexTokenMetadata), decodeBase58(target)],
          PROGRAM_IDS.metaplexTokenMetadata,
        );
        derived.push({ kind: "metaplex-metadata", for: target, address: pda.address, bump: pda.bump });
        enqueue(pda.address);
      }
    }

    const inventory = new Set([...inventoryTokenAccounts, ...inventoryStakeAccounts]);
    for (const address of fetchedThisLevel) {
      const parsed = parseAccount(snapshots.get(address)!);
      for (const edge of edgesOf(address, parsed)) {
        if (inventory.has(address) && edge.type === "token-mint") continue;
        enqueue(edge.to);
      }
    }
    frontier = next;
  }

  return {
    cluster: opts.cluster,
    genesisHash,
    target,
    commitment,
    bounds,
    snapshots: [...snapshots.values()].sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0)),
    derived,
    unfetched,
    inventoryTokenAccounts,
    inventoryStakeAccounts,
    inventoryTruncated,
    rpcCalls,
    slotMin: slots.length ? Math.min(...slots) : null,
    slotMax: slots.length ? Math.max(...slots) : null,
    acquiredAt: opts.now().toISOString(),
  };
}
