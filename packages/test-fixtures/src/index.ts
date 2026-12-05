/**
 * @qshift/test-fixtures — SYNTHETIC DATA. Nothing here is on-chain state.
 *
 * Builders for account bytes, an in-memory RpcAdapter bound to "localnet", a small
 * demo world, and a mock registry adapter. All of it refuses mainnet-beta, devnet
 * and testnet. Used by tests and by the explicitly-labelled fixture mode
 * (QSHIFT_FIXTURE_MODE=1), which the server refuses to enable in production.
 */
import { createHash } from "node:crypto";
import type { ClusterId, FeatureCapability, RegistrationObservation, TransactionIntent } from "@qshift/schemas";
import {
  PROGRAM_IDS,
  QshiftError,
  decodeBase58,
  encodeBase58,
  findProgramAddress,
  isOnCurve,
  parseAccount,
  type RpcAccount,
  type RpcAdapter,
  type RpcReadOptions,
} from "@qshift/core";
import type { RegistrationRequest, RegistryAdapter, SimulationResult } from "@qshift/protocol-adapters";

/** Deterministic synthetic address with the requested curve membership. */
export function fixtureAddress(label: string, onCurve = true): string {
  for (let i = 0; i < 1000; i++) {
    const bytes = new Uint8Array(createHash("sha256").update(`qshift-fixture:${label}:${i}`).digest());
    if (isOnCurve(bytes) === onCurve) return encodeBase58(bytes);
  }
  throw new Error("no fixture address found");
}

const key = (address: string | null): Uint8Array => (address === null ? new Uint8Array(32) : decodeBase58(address));

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const u8 = (n: number) => Uint8Array.of(n);
const u16 = (n: number) => Uint8Array.of(n & 255, (n >> 8) & 255);
const u32 = (n: number) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
};
const u64 = (n: bigint | string | number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
};
const cOption = (address: string | null) => concat(u32(address === null ? 0 : 1), key(address));
const borshString = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  return concat(u32(bytes.length), bytes);
};

export interface MintFields {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supply: bigint | string;
  decimals: number;
}

export function encodeMint(f: MintFields): Uint8Array {
  return concat(cOption(f.mintAuthority), u64(f.supply), u8(f.decimals), u8(1), cOption(f.freezeAuthority));
}

export interface TokenAccountFields {
  mint: string;
  owner: string;
  amount: bigint | string;
  delegate?: string | null;
  delegatedAmount?: bigint | string;
  state?: 0 | 1 | 2;
  closeAuthority?: string | null;
}

export function encodeTokenAccount(f: TokenAccountFields): Uint8Array {
  return concat(
    key(f.mint),
    key(f.owner),
    u64(f.amount),
    cOption(f.delegate ?? null),
    u8(f.state ?? 1),
    u32(0),
    u64(0),
    u64(f.delegatedAmount ?? 0),
    cOption(f.closeAuthority ?? null),
  );
}

export function encodeMultisig(m: number, signers: string[]): Uint8Array {
  const slots = new Uint8Array(11 * 32);
  signers.forEach((s, i) => slots.set(key(s), i * 32));
  return concat(u8(m), u8(signers.length), u8(1), slots);
}

export interface Tlv {
  type: number;
  data: Uint8Array;
}
export const ext = {
  transferFee: (configAuthority: string | null, withdrawAuthority: string | null, bps: number, max: bigint): Tlv => ({
    type: 1,
    data: concat(key(configAuthority), key(withdrawAuthority), u64(0), u64(0), u64(max), u16(bps), u64(0), u64(max), u16(bps)),
  }),
  mintCloseAuthority: (authority: string | null): Tlv => ({ type: 3, data: key(authority) }),
  defaultAccountState: (state: 1 | 2): Tlv => ({ type: 6, data: u8(state) }),
  nonTransferable: (): Tlv => ({ type: 9, data: new Uint8Array(0) }),
  permanentDelegate: (delegate: string | null): Tlv => ({ type: 12, data: key(delegate) }),
  transferHook: (authority: string | null, program: string | null): Tlv => ({ type: 14, data: concat(key(authority), key(program)) }),
  metadataPointer: (authority: string | null, address: string | null): Tlv => ({ type: 18, data: concat(key(authority), key(address)) }),
  tokenMetadata: (updateAuthority: string | null, mint: string, name: string, symbol: string, uri: string): Tlv => ({
    type: 19,
    data: concat(key(updateAuthority), key(mint), borshString(name), borshString(symbol), borshString(uri), u32(0)),
  }),
  pausable: (authority: string | null, paused: boolean): Tlv => ({ type: 26, data: concat(key(authority), u8(paused ? 1 : 0)) }),
  immutableOwner: (): Tlv => ({ type: 7, data: new Uint8Array(0) }),
  raw: (type: number, data: Uint8Array): Tlv => ({ type, data }),
};

function tlvBytes(extensions: Tlv[]): Uint8Array {
  return concat(...extensions.map((e) => concat(u16(e.type), u16(e.data.length), e.data)));
}

export function encodeToken2022Mint(f: MintFields, extensions: Tlv[]): Uint8Array {
  if (extensions.length === 0) return encodeMint(f);
  return concat(encodeMint(f), new Uint8Array(165 - 82), u8(1), tlvBytes(extensions));
}

export function encodeToken2022Account(f: TokenAccountFields, extensions: Tlv[]): Uint8Array {
  if (extensions.length === 0) return encodeTokenAccount(f);
  return concat(encodeTokenAccount(f), u8(2), tlvBytes(extensions));
}

export const encodeProgram = (programData: string): Uint8Array => concat(u32(2), key(programData));
export const encodeProgramData = (slot: bigint, upgradeAuthority: string | null): Uint8Array =>
  concat(u32(3), u64(slot), upgradeAuthority === null ? u8(0) : concat(u8(1), key(upgradeAuthority)), new Uint8Array(64));

export function encodeStake(staker: string, withdrawer: string, custodian: string | null = null): Uint8Array {
  return concat(u32(2), u64(2282880), key(staker), key(withdrawer), u64(0), u64(0), key(custodian), new Uint8Array(76));
}

export function encodeMetaplexMetadata(updateAuthority: string, mint: string, name: string, symbol: string, uri: string, isMutable: boolean): Uint8Array {
  return concat(u8(4), key(updateAuthority), key(mint), borshString(name.padEnd(32, "\0")), borshString(symbol.padEnd(10, "\0")), borshString(uri), u16(0), u8(0), u8(0), u8(isMutable ? 1 : 0));
}

export function account(owner: string, data: Uint8Array, opts: { executable?: boolean; lamports?: string } = {}): RpcAccount {
  return { owner, executable: opts.executable ?? false, lamports: opts.lamports ?? "2039280", data, space: data.length };
}

// --- in-memory adapter ----------------------------------------------------------------

export interface FixtureAdapterOptions {
  genesisHash?: string;
  startSlot?: number;
  /** Slots advanced per call, to exercise multi-call slot drift. */
  slotStep?: number;
  /** Methods that fail with `unavailable`, to exercise partial reports. */
  failMethods?: string[];
  /** Addresses whose batch fails, to exercise partial reports. */
  failAddresses?: string[];
}

/** SYNTHETIC. Bound to "localnet"; there is no way to construct it for a real cluster. */
export class FixtureRpcAdapter implements RpcAdapter {
  readonly cluster: ClusterId = "localnet";
  readonly accounts: Map<string, RpcAccount>;
  readonly calls: string[] = [];
  private slot: number;
  private readonly o: FixtureAdapterOptions;

  constructor(accounts: Map<string, RpcAccount>, options: FixtureAdapterOptions = {}) {
    this.accounts = accounts;
    this.o = options;
    this.slot = options.startSlot ?? 1000;
  }
  private tick(method: string): number {
    this.calls.push(method);
    if (this.o.failMethods?.includes(method)) throw new QshiftError("unavailable", `fixture: ${method} is configured to fail`);
    const s = this.slot;
    this.slot += this.o.slotStep ?? 0;
    return s;
  }
  private slice(a: RpcAccount, maxBytes: number): RpcAccount {
    return { ...a, data: a.data.subarray(0, maxBytes) };
  }
  async getGenesisHash(): Promise<string> {
    this.tick("getGenesisHash");
    return this.o.genesisHash ?? FIXTURE_GENESIS;
  }
  async getMultipleAccounts(addresses: string[], opts: RpcReadOptions) {
    const slot = this.tick("getMultipleAccounts");
    if (addresses.some((a) => this.o.failAddresses?.includes(a))) throw new QshiftError("unavailable", "fixture: batch configured to fail");
    return { slot, accounts: addresses.map((a) => (this.accounts.has(a) ? this.slice(this.accounts.get(a)!, opts.maxBytes) : null)) };
  }
  async getTokenAccountsByOwner(owner: string, programId: string, opts: RpcReadOptions & { limit: number }) {
    const slot = this.tick("getTokenAccountsByOwner");
    const found: { address: string; account: RpcAccount }[] = [];
    for (const [address, a] of this.accounts) {
      if (a.owner !== programId || a.data.length < 165 || a.data.length === 355) continue;
      if (a.data.length > 165 && a.data[165] !== 2) continue;
      if (encodeBase58(a.data.subarray(32, 64)) === owner) found.push({ address, account: this.slice(a, opts.maxBytes) });
    }
    found.sort((x, y) => (x.address < y.address ? -1 : 1));
    return { slot, accounts: found.slice(0, opts.limit), truncated: found.length > opts.limit };
  }
  async getStakeAccountsByWithdrawer(withdrawer: string, opts: RpcReadOptions & { limit: number }) {
    const slot = this.tick("getProgramAccounts");
    const found: { address: string; account: RpcAccount }[] = [];
    for (const [address, a] of this.accounts) {
      if (a.owner === PROGRAM_IDS.stake && a.data.length >= 76 && encodeBase58(a.data.subarray(44, 76)) === withdrawer) {
        found.push({ address, account: this.slice(a, opts.maxBytes) });
      }
    }
    return { slot, accounts: found.slice(0, opts.limit), truncated: found.length > opts.limit };
  }
}

export const FIXTURE_GENESIS = fixtureAddress("genesis");

// --- demo world ---------------------------------------------------------------------

export interface DemoEntry {
  label: string;
  address: string;
  description: string;
}

export interface DemoWorld {
  accounts: Map<string, RpcAccount>;
  directory: DemoEntry[];
  a: Record<string, string>;
}

/** A small synthetic world covering the Scan acceptance cases. */
export async function demoWorld(): Promise<DemoWorld> {
  const A = (label: string, onCurve = true) => fixtureAddress(label, onCurve);
  const a = {
    alice: A("wallet-alice"),
    team: A("wallet-team"),
    signer1: A("signer-1"),
    signer2: A("signer-2"),
    signer3: A("signer-3"),
    governancePda: A("governance-pda", false),
    spender: A("spender"),
    mintRevoked: A("mint-revoked"),
    mintActive: A("mint-active"),
    mintT22: A("mint-token2022"),
    mintMultisig: A("mint-multisig"),
    mintUnknownExt: A("mint-unknown-extension"),
    multisig: A("token-multisig"),
    hookProgram: A("hook-program"),
    hookProgramData: A("hook-program-data", false),
    frozenProgram: A("immutable-program"),
    frozenProgramData: A("immutable-program-data", false),
    legacyProgram: A("loader2-program"),
    v4Program: A("loader-v4-program"),
    aliceTokenRevoked: A("alice-ata-revoked", false),
    aliceTokenActive: A("alice-ata-active", false),
    aliceTokenT22: A("alice-ata-t22", false),
    aliceStake: A("alice-stake"),
    malformed: A("malformed-mint"),
    foreign: A("foreign-owned-account", false),
    foreignProgram: A("some-other-program"),
    unfunded: A("unfunded-wallet"),
  };
  const sys = (lamports: string) => account(PROGRAM_IDS.system, new Uint8Array(0), { lamports });
  const accounts = new Map<string, RpcAccount>();
  accounts.set(a.alice, sys("4200000000"));
  accounts.set(a.team, sys("1000000000"));
  for (const s of [a.signer1, a.signer2, a.signer3]) accounts.set(s, sys("50000000"));
  accounts.set(a.governancePda, sys("890880"));
  accounts.set(a.spender, sys("10000000"));

  accounts.set(a.mintRevoked, account(PROGRAM_IDS.splToken, encodeMint({ mintAuthority: null, freezeAuthority: null, supply: 1_000_000_000_000_000n, decimals: 6 })));
  accounts.set(a.mintActive, account(PROGRAM_IDS.splToken, encodeMint({ mintAuthority: a.team, freezeAuthority: a.team, supply: 500_000_000_000n, decimals: 9 })));
  accounts.set(a.mintMultisig, account(PROGRAM_IDS.splToken, encodeMint({ mintAuthority: a.multisig, freezeAuthority: null, supply: 21_000_000_00000000n, decimals: 8 })));
  accounts.set(a.multisig, account(PROGRAM_IDS.splToken, encodeMultisig(2, [a.signer1, a.signer2, a.signer3])));
  accounts.set(
    a.mintT22,
    account(
      PROGRAM_IDS.token2022,
      encodeToken2022Mint({ mintAuthority: a.team, freezeAuthority: null, supply: 10_000_000_000n, decimals: 6 }, [
        ext.permanentDelegate(a.team),
        ext.transferHook(a.team, a.hookProgram),
        ext.transferFee(a.team, a.team, 50, 5000n),
        ext.metadataPointer(a.team, a.mintT22),
        ext.tokenMetadata(a.team, a.mintT22, "Fixture Token", "FIXT", "https://example.invalid/fixt.json"),
      ]),
    ),
  );
  accounts.set(
    a.mintUnknownExt,
    account(PROGRAM_IDS.token2022, encodeToken2022Mint({ mintAuthority: null, freezeAuthority: null, supply: 1n, decimals: 0 }, [ext.raw(200, new Uint8Array(12))])),
  );

  accounts.set(a.hookProgram, account(PROGRAM_IDS.bpfLoaderUpgradeable, encodeProgram(a.hookProgramData), { executable: true }));
  accounts.set(a.hookProgramData, account(PROGRAM_IDS.bpfLoaderUpgradeable, encodeProgramData(271828n, a.governancePda)));
  accounts.set(a.frozenProgram, account(PROGRAM_IDS.bpfLoaderUpgradeable, encodeProgram(a.frozenProgramData), { executable: true }));
  accounts.set(a.frozenProgramData, account(PROGRAM_IDS.bpfLoaderUpgradeable, encodeProgramData(161803n, null)));
  accounts.set(a.legacyProgram, account(PROGRAM_IDS.bpfLoader2, new Uint8Array(64), { executable: true }));
  accounts.set(a.v4Program, account(PROGRAM_IDS.loaderV4, new Uint8Array(64), { executable: true }));

  accounts.set(a.aliceTokenRevoked, account(PROGRAM_IDS.splToken, encodeTokenAccount({ mint: a.mintRevoked, owner: a.alice, amount: 2_500_000n })));
  accounts.set(a.aliceTokenActive, account(PROGRAM_IDS.splToken, encodeTokenAccount({ mint: a.mintActive, owner: a.alice, amount: 9_000_000_000n, delegate: a.spender, delegatedAmount: 1_000_000_000n })));
  accounts.set(a.aliceTokenT22, account(PROGRAM_IDS.token2022, encodeToken2022Account({ mint: a.mintT22, owner: a.alice, amount: 77_000_000n }, [ext.immutableOwner()])));
  accounts.set(a.aliceStake, account(PROGRAM_IDS.stake, encodeStake(a.alice, a.alice), { lamports: "5002282880" }));

  const bad = encodeMint({ mintAuthority: null, freezeAuthority: null, supply: 1n, decimals: 0 });
  bad[0] = 7; // invalid COption tag
  accounts.set(a.malformed, account(PROGRAM_IDS.splToken, bad));
  accounts.set(a.foreign, account(a.foreignProgram, new Uint8Array(120)));

  const meta = await findProgramAddress(
    [new TextEncoder().encode("metadata"), decodeBase58(PROGRAM_IDS.metaplexTokenMetadata), decodeBase58(a.mintActive)],
    PROGRAM_IDS.metaplexTokenMetadata,
  );
  accounts.set(meta.address, account(PROGRAM_IDS.metaplexTokenMetadata, encodeMetaplexMetadata(a.team, a.mintActive, "Fixture Active", "FACT", "https://example.invalid/fact.json", true)));
  const withMeta = { ...a, mintActiveMetadata: meta.address };

  const directory: DemoEntry[] = [
    { label: "Mint, authorities revoked", address: a.mintRevoked, description: "SPL Token mint with no mint or freeze authority." },
    { label: "Mint, active authorities", address: a.mintActive, description: "SPL Token mint whose mint and freeze authority is one wallet; has Metaplex metadata." },
    { label: "Token-2022 mint with permanent delegate", address: a.mintT22, description: "Permanent delegate, transfer hook into an upgradeable program, transfer fee, metadata." },
    { label: "Mint held by a 2-of-3 multisig", address: a.mintMultisig, description: "Mint authority is an SPL Token multisig." },
    { label: "Mint with an unknown extension", address: a.mintUnknownExt, description: "Token-2022 mint carrying an extension QSHIFT cannot decode." },
    { label: "Wallet", address: a.alice, description: "System account with three token accounts (one delegated) and a stake account." },
    { label: "Upgradeable program", address: a.hookProgram, description: "Upgrade authority is an off-curve (program-controlled) address." },
    { label: "Program, upgrade authority removed", address: a.frozenProgram, description: "Upgradeable loader, no upgrade authority." },
    { label: "Program, unsupported loader", address: a.v4Program, description: "Loader v4: reported as unknown." },
    { label: "Malformed mint", address: a.malformed, description: "Token-owned account with invalid bytes." },
    { label: "Unfunded address", address: a.unfunded, description: "No account on chain." },
  ];
  // Self-check: the fixture world must decode the way its labels say.
  const now = "2026-12-05T00:00:00.000Z";
  const probe = accounts.get(a.mintT22)!;
  const parsed = parseAccount({ cluster: "localnet", genesisHash: FIXTURE_GENESIS, address: a.mintT22, exists: true, owner: probe.owner, executable: false, lamports: "0", dataBase64: Buffer.from(probe.data).toString("base64"), dataLength: probe.data.length, dataTruncated: false, dataSha256: "0".repeat(64), slot: 1, commitment: "finalized", retrievedAt: now });
  if (parsed.kind !== "mint") throw new Error("fixture self-check failed");
  return { accounts, directory, a: withMeta };
}

// --- mock registry adapter -----------------------------------------------------------

/**
 * MOCK. Models nothing about Solana's real registry (its interface is unpublished).
 * Exists only to test planner state handling. Refuses every cluster but localnet.
 */
export class MockRegistryAdapter implements RegistryAdapter {
  readonly id = "mock-registry";
  readonly kind = "mock" as const;
  readonly cluster: ClusterId;
  private readonly registrations: RegistrationObservation[] = [];
  private slot = 1;

  constructor(opts: { cluster: ClusterId; acknowledgeMock: true }) {
    if (opts.cluster !== "localnet") throw new QshiftError("unsupported", `the mock registry adapter cannot be used on ${opts.cluster}`);
    if (opts.acknowledgeMock !== true) throw new QshiftError("unsupported", "the mock registry adapter must be acknowledged as a mock");
    this.cluster = opts.cluster;
  }
  async discover(): Promise<FeatureCapability> {
    return { state: "experimental", enabled: false, summary: "MOCK registry for tests only. Not Solana's registry.", sourceIds: [] };
  }
  async readRegistration(acct: string): Promise<RegistrationObservation[]> {
    return this.registrations.filter((r) => r.account === acct);
  }
  async buildRegistrationIntent(request: RegistrationRequest): Promise<TransactionIntent> {
    return {
      cluster: this.cluster,
      programIds: ["MOCK-REGISTRY-NOT-A-PROGRAM"],
      writableAccounts: [request.account],
      feePayer: request.feePayer,
      humanReadableEffects: [`MOCK: register a ${request.scheme} recovery key for ${request.account}`],
      estimatedFeeLamports: null,
    };
  }
  async simulate(intent: TransactionIntent): Promise<SimulationResult> {
    const ok = intent.programIds.length === 1 && intent.programIds[0] === "MOCK-REGISTRY-NOT-A-PROGRAM";
    return { ok, logs: [ok ? "mock: ok" : "mock: unexpected program"], unitsConsumed: null };
  }
  async observeConfirmation(): Promise<{ state: "confirmed" | "finalized" | "failed" | "unknown"; slot: number | null }> {
    return { state: "finalized", slot: this.slot++ };
  }
  async verifyReceipt(receipt: { cluster: ClusterId; account: string; slot: number }): Promise<{ ok: boolean; detail: string }> {
    if (receipt.cluster !== this.cluster) return { ok: false, detail: "receipt is for a different cluster" };
    if (receipt.slot >= this.slot) return { ok: false, detail: "receipt slot is ahead of observed state" };
    return { ok: true, detail: "mock receipt accepted" };
  }
}
