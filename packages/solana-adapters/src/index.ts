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
  isQshiftError,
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
  // Credentials in the URL's userinfo would be sent as a Basic auth header and are easy to leak.
  if (url.username || url.password) throw new QshiftError("invalid-input", "RPC endpoint must not contain a username or password");
  if (url.protocol === "https:") return url;
  if (url.protocol === "http:" && LOOPBACK.has(url.hostname)) return url;
  throw new QshiftError("invalid-input", "RPC endpoint must use HTTPS (plain HTTP is allowed only for loopback)");
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const U64_MAX = (1n << 64n) - 1n;

/**
 * JSON numbers above 2^53 are silently rounded by JSON.parse, and lamports are u64.
 * Before parsing, every `"lamports": <digits>` is rewritten as a string so the exact
 * value survives. Account data is base64 and cannot contain a quote, so the pattern
 * cannot match inside it.
 */
export function protectLamports(json: string): string {
  return json.replace(/"lamports"\s*:\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g, '"lamports":"$1"');
}

function parseLamports(v: unknown): string {
  const text = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : v;
  if (typeof text !== "string" || !/^(0|[1-9][0-9]{0,19})$/.test(text) || BigInt(text) > U64_MAX) {
    throw new QshiftError("malformed", "provider returned lamports that are not a u64 integer");
  }
  return text;
}

/** @param sliceBytes the data-slice length that was requested for this account. */
function parseAccountValue(v: unknown, sliceBytes: number): RpcAccount | null {
  if (v === null) return null;
  if (!isObj(v)) throw new QshiftError("malformed", "provider returned a non-object account");
  const { owner, executable, lamports, data, space } = v;
  if (!isValidAddress(owner)) throw new QshiftError("malformed", "provider returned an invalid owner");
  if (typeof executable !== "boolean") throw new QshiftError("malformed", "provider returned an invalid executable flag");
  if (!Array.isArray(data) || data.length !== 2 || typeof data[0] !== "string" || data[1] !== "base64") {
    throw new QshiftError("malformed", "provider returned account data in an unexpected encoding");
  }
  const bytes = base64ToBytes(data[0], sliceBytes);
  let fullLength: number;
  if (space === undefined || space === null) {
    // No size reported. If the slice came back full we cannot know whether more data
    // exists, so the account is treated as truncated rather than assumed complete.
    fullLength = bytes.length >= sliceBytes ? bytes.length + 1 : bytes.length;
  } else if (typeof space === "number" && Number.isSafeInteger(space) && space >= bytes.length) {
    fullLength = space;
  } else {
    throw new QshiftError("malformed", "provider returned an account size smaller than its data");
  }
  return { owner, executable, lamports: parseLamports(lamports), data: bytes, space: fullLength };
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
    const id = this.nextId++;
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await this.fetchImpl(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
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
      let step: ReadableStreamReadResult<Uint8Array>;
      try {
        step = await reader.read();
      } catch {
        throw new QshiftError("unavailable", `RPC ${method} response was interrupted`);
      }
      const { done, value } = step;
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
      json = JSON.parse(protectLamports(new TextDecoder().decode(buf)));
    } catch {
      throw new QshiftError("malformed", `RPC ${method} returned invalid JSON`);
    }
    if (!isObj(json)) throw new QshiftError("malformed", `RPC ${method} returned a non-object response`);
    if (json.jsonrpc !== "2.0") throw new QshiftError("malformed", `RPC ${method} response is not JSON-RPC 2.0`);
    if (json.id !== id) throw new QshiftError("malformed", `RPC ${method} response answers a different request`);
    const hasResult = Object.hasOwn(json, "result");
    const hasError = Object.hasOwn(json, "error") && json.error !== null;
    if (hasResult && hasError) throw new QshiftError("malformed", `RPC ${method} response has both a result and an error`);
    if (hasError) {
      const code = isObj(json.error) && typeof json.error.code === "number" ? json.error.code : 0;
      throw new QshiftError(code === 429 || code === -32005 ? "rate-limited" : "unavailable", `RPC ${method} returned error code ${code}`);
    }
    if (!hasResult) throw new QshiftError("malformed", `RPC ${method} response has neither a result nor an error`);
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

  /** @param owner every returned account must be owned by this program, as the query asked. */
  private keyed(value: unknown, sliceBytes: number, limit: number, owner: string) {
    if (!Array.isArray(value)) throw new QshiftError("malformed", "provider returned a non-array account list");
    const truncated = value.length > limit;
    const seen = new Set<string>();
    const accounts = value.slice(0, limit).map((entry) => {
      if (!isObj(entry) || !isValidAddress(entry.pubkey)) throw new QshiftError("malformed", "provider returned an invalid account entry");
      if (seen.has(entry.pubkey)) throw new QshiftError("malformed", "provider returned the same account twice");
      seen.add(entry.pubkey);
      const account = parseAccountValue(entry.account, sliceBytes);
      if (account === null) throw new QshiftError("malformed", "provider returned an empty account entry");
      if (account.owner !== owner) throw new QshiftError("malformed", "provider returned an account owned by a different program than the one queried");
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
    return { slot, ...this.keyed(value, opts.maxBytes, opts.limit, programId) };
  }

  async getStakeAccountsByWithdrawer(withdrawer: string, opts: RpcReadOptions & { limit: number }) {
    const slice = Math.min(opts.maxBytes, 200);
    const config = {
      commitment: opts.commitment,
      encoding: "base64",
      withContext: true,
      dataSlice: { offset: 0, length: slice },
      // Withdrawer authority sits at byte 44 of an initialized stake account.
      filters: [{ memcmp: { offset: 44, bytes: withdrawer } }],
    };
    const { slot, value } = JsonRpcAdapter.context(
      await this.call("getProgramAccounts", [PROGRAM_IDS.stake, config], opts.signal),
      "getProgramAccounts",
    );
    return { slot, ...this.keyed(value, slice, opts.limit, PROGRAM_IDS.stake) };
  }
}

// --- failover across several providers ------------------------------------------------

export interface FailoverProvider {
  /** Shown to the user and recorded as provenance. Must not contain a secret (use the host). */
  label: string;
  adapter: RpcAdapter;
}

export interface FailoverOptions {
  /** The cluster's known genesis hash. A provider reporting another one is rejected. */
  expectedGenesis: string | null;
  cooldownMs?: number;
  now?: () => number;
}

interface ProviderState extends FailoverProvider {
  genesis: string | null;
  rejected: boolean;
  badUntil: number;
}

const RETRYABLE = new Set(["unavailable", "rate-limited", "too-large", "malformed"]);

/**
 * Reads through the first healthy provider and moves to the next when one fails.
 *  - every provider must prove its chain identity (genesis hash) before any read is
 *    trusted, independently of the others;
 *  - a provider that fails is rested for a cooldown, not retried in a loop;
 *  - an aborted request stops immediately and is never retried elsewhere;
 *  - which providers answered is recorded in `used`, so a scan that drew on two
 *    providers says so instead of mixing them silently.
 */
export class FailoverRpcAdapter implements RpcAdapter {
  readonly cluster: ClusterId;
  /** Labels of providers that answered at least one read. */
  readonly used = new Set<string>();
  private readonly providers: ProviderState[];
  private readonly expected: string | null;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private genesis: string | null = null;

  constructor(cluster: ClusterId, providers: FailoverProvider[], opts: FailoverOptions) {
    if (providers.length === 0) throw new QshiftError("invalid-input", "at least one RPC provider is required");
    for (const p of providers) if (p.adapter.cluster !== cluster) throw new QshiftError("cluster-mismatch", "provider is bound to a different cluster");
    this.cluster = cluster;
    this.providers = providers.map((p) => ({ ...p, genesis: null, rejected: false, badUntil: 0 }));
    this.expected = opts.expectedGenesis;
    this.cooldownMs = opts.cooldownMs ?? 30_000;
    this.now = opts.now ?? (() => Date.now());
  }

  private async run<T>(signal: AbortSignal | undefined, read: (adapter: RpcAdapter) => Promise<T>): Promise<T> {
    const eligible = this.providers.filter((p) => !p.rejected);
    const rested = eligible.filter((p) => p.badUntil <= this.now());
    // If every provider is resting, try them anyway rather than fail without asking.
    const order = rested.length ? rested : eligible;
    let last: unknown = null;
    for (const p of order) {
      if (signal?.aborted) throw new QshiftError("unavailable", "the request was cancelled");
      try {
        if (p.genesis === null) {
          const g = await p.adapter.getGenesisHash(signal);
          if ((this.expected !== null && g !== this.expected) || (this.genesis !== null && g !== this.genesis)) {
            p.rejected = true;
            last = new QshiftError("cluster-mismatch", `provider ${p.label} serves a different chain than ${this.cluster}`);
            continue;
          }
          p.genesis = g;
          this.genesis ??= g;
        }
        const out = await read(p.adapter);
        this.used.add(p.label);
        return out;
      } catch (e) {
        last = e;
        if (signal?.aborted) throw e;
        if (isQshiftError(e) && RETRYABLE.has(e.code)) {
          p.badUntil = this.now() + this.cooldownMs;
          continue;
        }
        throw e;
      }
    }
    throw last ?? new QshiftError("unavailable", "no data source answered");
  }

  async getGenesisHash(signal?: AbortSignal): Promise<string> {
    return this.run(signal, async () => this.genesis!);
  }
  getMultipleAccounts(addresses: string[], opts: RpcReadOptions) {
    return this.run(opts.signal, (a) => a.getMultipleAccounts(addresses, opts));
  }
  getTokenAccountsByOwner(owner: string, programId: string, opts: RpcReadOptions & { limit: number }) {
    return this.run(opts.signal, (a) => a.getTokenAccountsByOwner(owner, programId, opts));
  }
}

/** Public endpoints used when no provider is configured. Rate-limited; fine for trying things out. */
export const DEFAULT_ENDPOINTS: Partial<Record<ClusterId, string>> = {
  "mainnet-beta": "https://api.mainnet-beta.solana.com",
  devnet: "https://api.devnet.solana.com",
  testnet: "https://api.testnet.solana.com",
};
