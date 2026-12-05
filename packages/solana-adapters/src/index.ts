/**
 * @qshift/solana-adapters — read-only JSON-RPC adapter.
 *
 * Only read methods are implemented: getGenesisHash, getMultipleAccounts,
 * getTokenAccountsByOwner and getProgramAccounts. Nothing in this package can
 * submit, simulate or sign a transaction, or request an airdrop.
 *
 * The provider is treated as untrusted input: every field of every response is
 * validated, response size and time are bounded, and the endpoint URL (which may
 * embed an API key) never appears in an error message.
 */
import type { ClusterId, Commitment } from "@qshift/schemas";
import {
  PROGRAM_IDS,
  QshiftError,
  base64ToBytes,
  isValidAddress,
  type RpcAccount,
  type RpcAdapter,
  type RpcReadOptions,
} from "@qshift/core";

export interface JsonRpcAdapterOptions {
  cluster: ClusterId;
  /** HTTPS endpoint. Plain HTTP is accepted only for loopback (local validator). */
  endpoint: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  /** Injected for tests. Defaults to the global fetch. */
  fetch?: typeof globalThis.fetch;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function assertSafeEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new QshiftError("invalid-input", "RPC endpoint is not a valid URL");
  }
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && LOOPBACK.has(url.hostname)) return url;
  throw new QshiftError("invalid-input", "RPC endpoint must use HTTPS (plain HTTP is allowed only for loopback)");
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function parseAccountValue(v: unknown, maxBytes: number): RpcAccount | null {
  if (v === null) return null;
  if (!isObj(v)) throw new QshiftError("malformed", "provider returned a non-object account");
  const { owner, executable, lamports, data, space } = v;
  if (!isValidAddress(owner)) throw new QshiftError("malformed", "provider returned an invalid owner");
  if (typeof executable !== "boolean") throw new QshiftError("malformed", "provider returned an invalid executable flag");
  if (typeof lamports !== "number" || !Number.isFinite(lamports) || lamports < 0 || !Number.isInteger(lamports)) {
    throw new QshiftError("malformed", "provider returned invalid lamports");
  }
  if (!Array.isArray(data) || data.length !== 2 || typeof data[0] !== "string" || data[1] !== "base64") {
    throw new QshiftError("malformed", "provider returned account data in an unexpected encoding");
  }
  const bytes = base64ToBytes(data[0], maxBytes);
  const fullLength = typeof space === "number" && Number.isSafeInteger(space) && space >= bytes.length ? space : bytes.length;
  // u64 lamports above 2^53 lose precision in JSON; total supply (~6e17) exceeds it only in
  // aggregate, never per account in practice, but mark the string as what was received.
  return { owner, executable, lamports: BigInt(lamports).toString(), data: bytes, space: fullLength };
}

export class JsonRpcAdapter implements RpcAdapter {
  readonly cluster: ClusterId;
  private readonly url: URL;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;
  private readonly fetchImpl: typeof globalThis.fetch;
  private nextId = 1;

  constructor(opts: JsonRpcAdapterOptions) {
    this.cluster = opts.cluster;
    this.url = assertSafeEndpoint(opts.endpoint);
    this.timeoutMs = opts.timeoutMs ?? 10_000;
    this.maxResponseBytes = opts.maxResponseBytes ?? 8 * 1024 * 1024;
    // Wrapped, not stored bare: browsers reject fetch called with another `this`.
    this.fetchImpl = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async call(method: string, params: unknown[], signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params }),
        signal: combined,
        redirect: "error",
        credentials: "omit",
      });
    } catch (e) {
      const why = e instanceof Error && e.name === "TimeoutError" ? "timed out" : "request failed";
      // Never include the endpoint: it may embed a provider API key.
      throw new QshiftError("unavailable", `RPC ${method} ${why}`);
    }
    if (res.status === 429) throw new QshiftError("rate-limited", `RPC ${method} was rate limited by the provider`);
    if (!res.ok) throw new QshiftError("unavailable", `RPC ${method} returned HTTP ${res.status}`);

    // Bounded read: do not trust content-length.
    const reader = res.body?.getReader();
    if (!reader) throw new QshiftError("unavailable", `RPC ${method} returned no body`);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > this.maxResponseBytes) {
        await reader.cancel();
        throw new QshiftError("too-large", `RPC ${method} response exceeded ${this.maxResponseBytes} bytes`);
      }
      chunks.push(value);
    }
    const buf = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      buf.set(c, at);
      at += c.length;
    }
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(buf));
    } catch {
      throw new QshiftError("malformed", `RPC ${method} returned invalid JSON`);
    }
    if (!isObj(json)) throw new QshiftError("malformed", `RPC ${method} returned a non-object response`);
    if (json.error !== undefined) {
      const code = isObj(json.error) && typeof json.error.code === "number" ? json.error.code : 0;
      throw new QshiftError("unavailable", `RPC ${method} returned error code ${code}`);
    }
    return json.result;
  }

  private static context(result: unknown, method: string): { slot: number; value: unknown } {
    if (!isObj(result) || !isObj(result.context)) throw new QshiftError("malformed", `RPC ${method} returned no context`);
    const slot = result.context.slot;
    if (typeof slot !== "number" || !Number.isSafeInteger(slot) || slot < 0) throw new QshiftError("malformed", `RPC ${method} returned an invalid slot`);
    return { slot, value: result.value };
  }

  async getGenesisHash(signal?: AbortSignal): Promise<string> {
    const result = await this.call("getGenesisHash", [], signal);
    if (!isValidAddress(result)) throw new QshiftError("malformed", "provider returned an invalid genesis hash");
    return result;
  }

  async getMultipleAccounts(addresses: string[], opts: RpcReadOptions): Promise<{ slot: number; accounts: (RpcAccount | null)[] }> {
    if (addresses.length === 0) return { slot: 0, accounts: [] };
    if (addresses.length > 100) throw new QshiftError("invalid-input", "at most 100 addresses per call");
    const config = { commitment: opts.commitment satisfies Commitment, encoding: "base64", dataSlice: { offset: 0, length: opts.maxBytes } };
    const { slot, value } = JsonRpcAdapter.context(await this.call("getMultipleAccounts", [addresses, config], opts.signal), "getMultipleAccounts");
    if (!Array.isArray(value)) throw new QshiftError("malformed", "getMultipleAccounts returned a non-array value");
    return { slot, accounts: value.map((v) => parseAccountValue(v, opts.maxBytes)) };
  }

  private keyed(value: unknown, maxBytes: number, limit: number) {
    if (!Array.isArray(value)) throw new QshiftError("malformed", "provider returned a non-array account list");
    const truncated = value.length > limit;
    const accounts = value.slice(0, limit).map((entry) => {
      if (!isObj(entry) || !isValidAddress(entry.pubkey)) throw new QshiftError("malformed", "provider returned an invalid account entry");
      const account = parseAccountValue(entry.account, maxBytes);
      if (account === null) throw new QshiftError("malformed", "provider returned an empty account entry");
      return { address: entry.pubkey, account };
    });
    return { accounts, truncated };
  }

  async getTokenAccountsByOwner(owner: string, programId: string, opts: RpcReadOptions & { limit: number }) {
    const config = { commitment: opts.commitment, encoding: "base64", dataSlice: { offset: 0, length: opts.maxBytes } };
    const { slot, value } = JsonRpcAdapter.context(
      await this.call("getTokenAccountsByOwner", [owner, { programId }, config], opts.signal),
      "getTokenAccountsByOwner",
    );
    return { slot, ...this.keyed(value, opts.maxBytes, opts.limit) };
  }

  async getStakeAccountsByWithdrawer(withdrawer: string, opts: RpcReadOptions & { limit: number }) {
    const config = {
      commitment: opts.commitment,
      encoding: "base64",
      withContext: true,
      dataSlice: { offset: 0, length: Math.min(opts.maxBytes, 200) },
      // Withdrawer authority sits at byte 44 of an initialized stake account.
      filters: [{ memcmp: { offset: 44, bytes: withdrawer } }],
    };
    const { slot, value } = JsonRpcAdapter.context(
      await this.call("getProgramAccounts", [PROGRAM_IDS.stake, config], opts.signal),
      "getProgramAccounts",
    );
    return { slot, ...this.keyed(value, opts.maxBytes, opts.limit) };
  }
}

/** Public endpoints used when no provider is configured. Rate-limited; fine for trying things out. */
export const DEFAULT_ENDPOINTS: Partial<Record<ClusterId, string>> = {
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
  devnet: "https://api.devnet.solana.com",
  testnet: "https://api.testnet.solana.com",
};
