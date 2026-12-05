/**
 * Account decoders. Pure: bytes in, typed description out. Decoders never throw to
 * the caller — malformed or unsupported data becomes `{ kind: "unknown" }` so one
 * bad account cannot take down a scan.
 *
 * Layout provenance: implemented from the published SPL Token, Token-2022, upgradeable
 * BPF loader, stake program and Metaplex Token Metadata account layouts. They have not
 * been differentially tested against the official SDKs in this repository yet (see
 * docs/BUILD_STATUS.md); anything not listed here is reported as unknown.
 */
import type { AccountSnapshot, ParsedAccount, TokenExtension, TokenProgramName } from "@qshift/schemas";
import { QshiftError, Reader, base64ToBytes, decodeBase58, isOnCurve } from "./primitives.ts";

/** Program IDs QSHIFT recognizes. Native/SPL IDs only; see docs/protocol-sources.md. */
export const PROGRAM_IDS = {
  system: "11111111111111111111111111111111",
  splToken: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  token2022: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  associatedToken: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  bpfLoaderUpgradeable: "BPFLoaderUpgradeab1e11111111111111111111111",
  bpfLoader2: "BPFLoader2111111111111111111111111111111111",
  bpfLoader1: "BPFLoader1111111111111111111111111111111111",
  loaderV4: "LoaderV411111111111111111111111111111111111",
  nativeLoader: "NativeLoader1111111111111111111111111111111",
  stake: "Stake11111111111111111111111111111111111111",
  vote: "Vote111111111111111111111111111111111111111",
  metaplexTokenMetadata: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
} as const;

const PROGRAM_LABELS: Record<string, string> = {
  [PROGRAM_IDS.system]: "System Program",
  [PROGRAM_IDS.splToken]: "SPL Token",
  [PROGRAM_IDS.token2022]: "Token-2022",
  [PROGRAM_IDS.associatedToken]: "Associated Token Account program",
  [PROGRAM_IDS.bpfLoaderUpgradeable]: "Upgradeable BPF loader",
  [PROGRAM_IDS.bpfLoader2]: "BPF loader 2 (non-upgradeable)",
  [PROGRAM_IDS.bpfLoader1]: "BPF loader 1 (deprecated, non-upgradeable)",
  [PROGRAM_IDS.loaderV4]: "Loader v4",
  [PROGRAM_IDS.nativeLoader]: "Native loader",
  [PROGRAM_IDS.stake]: "Stake program",
  [PROGRAM_IDS.vote]: "Vote program",
  [PROGRAM_IDS.metaplexTokenMetadata]: "Metaplex Token Metadata",
};

export function programLabel(programId: string | null): string | null {
  return programId === null ? null : (PROGRAM_LABELS[programId] ?? null);
}

/**
 * Programs QSHIFT can name but cannot yet read. Identification only: an account owned
 * by one of these is still reported as "no parser" and still makes coverage incomplete.
 * Mainnet-beta addresses, each taken from the project's own publication (see
 * docs/protocol-sources.md) and checked to be an executable account by the live smoke test.
 * Nothing about layouts, pools or safety is inferred from a name.
 */
export const KNOWN_PROGRAMS: Readonly<Record<string, { name: string; source: string }>> = {
  "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P": { name: "Pump.fun (bonding curve)", source: "https://github.com/pump-fun/pump-public-docs" },
  pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA: { name: "PumpSwap (Pump AMM)", source: "https://github.com/pump-fun/pump-public-docs" },
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": { name: "Raydium AMM v4", source: "https://docs.raydium.io/reference/program-addresses" },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { name: "Raydium CPMM", source: "https://docs.raydium.io/reference/program-addresses" },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { name: "Raydium CLMM", source: "https://docs.raydium.io/reference/program-addresses" },
  SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf: { name: "Squads v4 multisig", source: "https://github.com/Squads-Protocol/v4" },
};

/** Name of a known-but-unparsed program on mainnet-beta, or null. */
export function knownProgramName(programId: string | null, cluster: string): string | null {
  return programId !== null && cluster === "mainnet-beta" ? (KNOWN_PROGRAMS[programId]?.name ?? null) : null;
}

/** Expected genesis hashes. A scan fails closed if the provider reports another chain. */
export const GENESIS_HASHES: Record<string, string | null> = {
  "mainnet-beta": "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  devnet: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
  testnet: "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY",
  localnet: null,
};

const ZERO_KEY = "11111111111111111111111111111111";
const MAX_TLV_ENTRIES = 64;
const MAX_TEXT = 256;

function cOptionPubkey(r: Reader): string | null {
  const tag = r.u32();
  const key = r.pubkey();
  if (tag === 0) return null;
  if (tag === 1) return key;
  throw new QshiftError("malformed", `COption tag ${tag}`);
}

/** Token-2022 OptionalNonZeroPubkey: 32 zero bytes mean "none". */
function optionalNonZeroPubkey(r: Reader): string | null {
  const key = r.pubkey();
  return key === ZERO_KEY ? null : key;
}

function cleanText(bytes: Uint8Array): string {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // Strip NUL padding and control characters; cap length. Display code must still
  // treat this as untrusted text.
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim().slice(0, MAX_TEXT);
}

function borshString(r: Reader): string {
  const len = r.u32();
  if (len > 4096) throw new QshiftError("malformed", `string length ${len}`);
  return cleanText(r.bytes(len));
}

// --- Token-2022 extensions ------------------------------------------------------

const EXTENSION_NAMES: Record<number, string> = {
  1: "TransferFeeConfig",
  2: "TransferFeeAmount",
  3: "MintCloseAuthority",
  4: "ConfidentialTransferMint",
  5: "ConfidentialTransferAccount",
  6: "DefaultAccountState",
  7: "ImmutableOwner",
  8: "MemoTransfer",
  9: "NonTransferable",
  10: "InterestBearingConfig",
  11: "CpiGuard",
  12: "PermanentDelegate",
  13: "NonTransferableAccount",
  14: "TransferHook",
  15: "TransferHookAccount",
  16: "ConfidentialTransferFeeConfig",
  17: "ConfidentialTransferFeeAmount",
  18: "MetadataPointer",
  19: "TokenMetadata",
  20: "GroupPointer",
  21: "TokenGroup",
  22: "GroupMemberPointer",
  23: "TokenGroupMember",
  24: "ConfidentialMintBurn",
  25: "ScaledUiAmount",
  26: "Pausable",
  27: "PausableAccount",
};

/** Extensions with no authority and no fields QSHIFT reports on: recognized flags. */
const FLAG_ONLY = new Set([2, 5, 7, 8, 9, 11, 13, 15, 17, 23, 27]);

function decodeExtension(type: number, value: Uint8Array): TokenExtension {
  const name = EXTENSION_NAMES[type] ?? `Unknown(${type})`;
  const ext: TokenExtension = { type, name, supported: true, malformed: false, authorities: [], details: {} };
  const r = new Reader(value);
  try {
    switch (type) {
      case 1: {
        ext.authorities.push({ role: "transfer fee config authority", address: optionalNonZeroPubkey(r) });
        ext.authorities.push({ role: "withheld fees withdraw authority", address: optionalNonZeroPubkey(r) });
        ext.details.withheldAmount = r.u64();
        const older = { epoch: r.u64(), max: r.u64(), bps: r.u16() };
        const newer = { epoch: r.u64(), max: r.u64(), bps: r.u16() };
        ext.details.olderFeeBasisPoints = older.bps;
        ext.details.newerFeeEpoch = newer.epoch;
        ext.details.newerFeeBasisPoints = newer.bps;
        ext.details.newerMaximumFee = newer.max;
        break;
      }
      case 3:
        ext.authorities.push({ role: "mint close authority", address: optionalNonZeroPubkey(r) });
        break;
      case 4:
        ext.authorities.push({ role: "confidential transfer authority", address: optionalNonZeroPubkey(r) });
        ext.details.autoApproveNewAccounts = r.u8() !== 0;
        break;
      case 6: {
        const state = r.u8();
        ext.details.defaultState = state === 2 ? "frozen" : state === 1 ? "initialized" : "uninitialized";
        break;
      }
      case 10:
        ext.authorities.push({ role: "interest rate authority", address: optionalNonZeroPubkey(r) });
        r.i64();
        r.i16();
        r.i64();
        ext.details.currentRateBasisPoints = r.i16();
        break;
      case 12:
        ext.authorities.push({ role: "permanent delegate", address: optionalNonZeroPubkey(r) });
        break;
      case 14:
        ext.authorities.push({ role: "transfer hook authority", address: optionalNonZeroPubkey(r) });
        ext.details.hookProgram = optionalNonZeroPubkey(r);
        break;
      case 16:
        ext.authorities.push({ role: "confidential transfer fee authority", address: optionalNonZeroPubkey(r) });
        break;
      case 18:
        ext.authorities.push({ role: "metadata pointer authority", address: optionalNonZeroPubkey(r) });
        ext.details.metadataAddress = optionalNonZeroPubkey(r);
        break;
      case 19:
        ext.authorities.push({ role: "token metadata update authority", address: optionalNonZeroPubkey(r) });
        ext.details.mint = r.pubkey();
        ext.details.name = borshString(r);
        ext.details.symbol = borshString(r);
        ext.details.uri = borshString(r);
        break;
      case 20:
        ext.authorities.push({ role: "group pointer authority", address: optionalNonZeroPubkey(r) });
        ext.details.groupAddress = optionalNonZeroPubkey(r);
        break;
      case 21:
        ext.authorities.push({ role: "token group update authority", address: optionalNonZeroPubkey(r) });
        break;
      case 22:
        ext.authorities.push({ role: "group member pointer authority", address: optionalNonZeroPubkey(r) });
        ext.details.memberAddress = optionalNonZeroPubkey(r);
        break;
      case 25:
        if (value.length !== 56) throw new QshiftError("unsupported", "unexpected ScaledUiAmount length");
        ext.authorities.push({ role: "scaled UI amount authority", address: optionalNonZeroPubkey(r) });
        break;
      case 26:
        if (value.length !== 33) throw new QshiftError("unsupported", "unexpected Pausable length");
        ext.authorities.push({ role: "pause authority", address: optionalNonZeroPubkey(r) });
        ext.details.paused = r.u8() !== 0;
        break;
      default:
        if (!FLAG_ONLY.has(type)) ext.supported = false;
    }
  } catch (e) {
    if (e instanceof QshiftError && e.code === "unsupported") ext.supported = false;
    else ext.malformed = true;
    ext.authorities = [];
    ext.details = {};
  }
  return ext;
}

function parseTlv(data: Uint8Array, start: number, truncated: boolean): { extensions: TokenExtension[]; cut: boolean } {
  const extensions: TokenExtension[] = [];
  let off = start;
  let cut = truncated;
  while (off + 4 <= data.length && extensions.length < MAX_TLV_ENTRIES) {
    const type = data[off]! | (data[off + 1]! << 8);
    const length = data[off + 2]! | (data[off + 3]! << 8);
    if (type === 0) break; // Uninitialized: end of extensions.
    const from = off + 4;
    if (from + length > data.length) {
      cut = true;
      extensions.push({
        type,
        name: EXTENSION_NAMES[type] ?? `Unknown(${type})`,
        supported: true,
        malformed: !truncated,
        authorities: [],
        details: {},
      });
      break;
    }
    extensions.push(decodeExtension(type, data.subarray(from, from + length)));
    off = from + length;
  }
  if (extensions.length >= MAX_TLV_ENTRIES) cut = true;
  return { extensions, cut };
}

// --- Token program accounts -------------------------------------------------------

const MINT_LEN = 82;
const ACCOUNT_LEN = 165;
const MULTISIG_LEN = 355;
const ACCOUNT_TYPE_OFFSET = 165;

function parseMintBase(data: Uint8Array) {
  const r = new Reader(data);
  const mintAuthority = cOptionPubkey(r);
  const supply = r.u64();
  const decimals = r.u8();
  const initialized = r.u8() !== 0;
  const freezeAuthority = cOptionPubkey(r);
  return { mintAuthority, supply, decimals, initialized, freezeAuthority };
}

function parseTokenAccountBase(data: Uint8Array) {
  const r = new Reader(data);
  const mint = r.pubkey();
  const owner = r.pubkey();
  const amount = r.u64();
  const delegate = cOptionPubkey(r);
  const stateByte = r.u8();
  const nativeTag = r.u32();
  r.u64();
  const delegatedAmount = r.u64();
  const closeAuthority = cOptionPubkey(r);
  if (stateByte > 2) throw new QshiftError("malformed", `token account state ${stateByte}`);
  const state = (["uninitialized", "initialized", "frozen"] as const)[stateByte]!;
  return { mint, owner, amount, delegate, state, isNative: nativeTag === 1, delegatedAmount, closeAuthority };
}

function parseTokenProgramAccount(data: Uint8Array, dataLength: number, truncated: boolean, program: TokenProgramName): ParsedAccount {
  if (dataLength === MULTISIG_LEN) {
    const r = new Reader(data);
    const m = r.u8();
    const n = r.u8();
    const initialized = r.u8() !== 0;
    if (!initialized) return { kind: "unknown", reason: "uninitialized", detail: "uninitialized token multisig" };
    if (n < 1 || n > 11 || m < 1 || m > n) throw new QshiftError("malformed", `multisig ${m} of ${n}`);
    const signers: string[] = [];
    for (let i = 0; i < n; i++) signers.push(r.pubkey());
    return { kind: "token-multisig", program, m, n, signers };
  }
  let type: "mint" | "account";
  if (dataLength === MINT_LEN) type = "mint";
  else if (dataLength === ACCOUNT_LEN) type = "account";
  else if (program === "token-2022" && dataLength > ACCOUNT_LEN) {
    if (data.length <= ACCOUNT_TYPE_OFFSET) throw new QshiftError("malformed", "missing account type byte");
    const t = data[ACCOUNT_TYPE_OFFSET];
    if (t === 1) type = "mint";
    else if (t === 2) type = "account";
    else throw new QshiftError("malformed", `account type ${t}`);
  } else {
    throw new QshiftError("malformed", `unexpected ${program} account length ${dataLength}`);
  }
  const tlv =
    program === "token-2022" && dataLength > ACCOUNT_LEN
      ? parseTlv(data, ACCOUNT_TYPE_OFFSET + 1, truncated)
      : { extensions: [], cut: false };
  if (type === "mint") {
    const base = parseMintBase(data);
    if (!base.initialized) return { kind: "unknown", reason: "uninitialized", detail: "uninitialized mint" };
    return { kind: "mint", program, ...base, extensions: tlv.extensions, extensionsTruncated: tlv.cut };
  }
  const base = parseTokenAccountBase(data);
  if (base.state === "uninitialized") return { kind: "unknown", reason: "uninitialized", detail: "uninitialized token account" };
  return { kind: "token-account", program, ...base, extensions: tlv.extensions, extensionsTruncated: tlv.cut };
}

// --- Loaders, stake, metadata -------------------------------------------------------

function parseUpgradeableLoaderAccount(data: Uint8Array): ParsedAccount {
  const r = new Reader(data);
  const tag = r.u32();
  const option = (): string | null => {
    const t = r.u8();
    if (t === 0) return null;
    if (t === 1) return r.pubkey();
    throw new QshiftError("malformed", `Option tag ${t}`);
  };
  switch (tag) {
    case 0:
      return { kind: "unknown", reason: "uninitialized", detail: "uninitialized loader account" };
    case 1:
      return { kind: "program-buffer", authority: option() };
    case 2:
      return { kind: "program", loader: "upgradeable", programData: r.pubkey() };
    case 3: {
      const lastDeploySlot = r.u64();
      return { kind: "program-data", lastDeploySlot, upgradeAuthority: option() };
    }
    default:
      throw new QshiftError("malformed", `loader state tag ${tag}`);
  }
}

function parseStakeAccount(data: Uint8Array): ParsedAccount {
  const r = new Reader(data);
  const tag = r.u32();
  if (tag === 0) return { kind: "unknown", reason: "uninitialized", detail: "uninitialized stake account" };
  if (tag !== 1 && tag !== 2) return { kind: "unknown", reason: "unsupported-owner", detail: `stake state ${tag}` };
  r.u64(); // rent-exempt reserve
  const staker = r.pubkey();
  const withdrawer = r.pubkey();
  const lockupUnixTimestamp = r.i64();
  const lockupEpoch = r.u64();
  const lockupCustodian = r.pubkey();
  return {
    kind: "stake",
    state: tag === 1 ? "initialized" : "delegated",
    staker,
    withdrawer,
    lockupCustodian,
    lockupEpoch,
    lockupUnixTimestamp,
  };
}

function parseMetaplexMetadata(data: Uint8Array): ParsedAccount {
  const r = new Reader(data);
  const key = r.u8();
  if (key !== 4) return { kind: "unknown", reason: "unsupported-owner", detail: `Metaplex account key ${key} is not MetadataV1` };
  const updateAuthority = r.pubkey();
  const mint = r.pubkey();
  const name = borshString(r);
  const symbol = borshString(r);
  const uri = borshString(r);
  let isMutable: boolean | null = null;
  try {
    r.u16(); // seller fee basis points
    if (r.u8() === 1) {
      const count = r.u32();
      if (count > 10) throw new QshiftError("malformed", "creator count");
      r.bytes(count * 34);
    }
    r.u8(); // primary sale happened
    isMutable = r.u8() !== 0;
  } catch {
    isMutable = null; // tail not decodable: report as unknown rather than guess.
  }
  return { kind: "metaplex-metadata", updateAuthority, mint, name, symbol, uri, isMutable };
}

// --- Entry point ------------------------------------------------------------------

/** Maximum retrieved bytes the engine will decode for one account. */
export const MAX_DECODE_BYTES = 16 * 1024;

export function parseAccount(snapshot: AccountSnapshot): ParsedAccount {
  try {
    const onCurve = isOnCurve(decodeBase58(snapshot.address, 32));
    if (!snapshot.exists || snapshot.owner === null) return { kind: "missing", onCurve };
    const data = base64ToBytes(snapshot.dataBase64, MAX_DECODE_BYTES);
    const owner = snapshot.owner;

    if (snapshot.executable) {
      if (owner === PROGRAM_IDS.bpfLoaderUpgradeable) return parseUpgradeableLoaderAccount(data);
      if (owner === PROGRAM_IDS.bpfLoader2) return { kind: "program", loader: "bpf-loader-2", programData: null };
      if (owner === PROGRAM_IDS.bpfLoader1) return { kind: "program", loader: "bpf-loader-1", programData: null };
      if (owner === PROGRAM_IDS.nativeLoader) return { kind: "program", loader: "native", programData: null };
      return {
        kind: "unknown",
        reason: "unsupported-loader",
        detail: `executable owned by ${programLabel(owner) ?? owner}: loader not supported`,
      };
    }
    switch (owner) {
      case PROGRAM_IDS.system:
        return onCurve ? { kind: "wallet" } : { kind: "off-curve-system" };
      case PROGRAM_IDS.splToken:
        return parseTokenProgramAccount(data, snapshot.dataLength, snapshot.dataTruncated, "spl-token");
      case PROGRAM_IDS.token2022:
        return parseTokenProgramAccount(data, snapshot.dataLength, snapshot.dataTruncated, "token-2022");
      case PROGRAM_IDS.bpfLoaderUpgradeable:
        return parseUpgradeableLoaderAccount(data);
      case PROGRAM_IDS.stake:
        return parseStakeAccount(data);
      case PROGRAM_IDS.metaplexTokenMetadata:
        return parseMetaplexMetadata(data);
      default:
        return {
          kind: "unknown",
          reason: "unsupported-owner",
          detail: knownProgramName(owner, snapshot.cluster)
            ? `owned by ${knownProgramName(owner, snapshot.cluster)} (${owner}), identified by its program address: QSHIFT has no parser for this program yet`
            : `owned by ${programLabel(owner) ?? owner}: no parser for this program`,
        };
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : "decode failure";
    return { kind: "unknown", reason: "malformed", detail: message.slice(0, 200) };
  }
}

export function describeParsed(p: ParsedAccount): string {
  switch (p.kind) {
    case "mint":
      return p.program === "token-2022" ? "Token-2022 mint" : "SPL Token mint";
    case "token-account":
      return p.program === "token-2022" ? "Token-2022 token account" : "SPL Token account";
    case "token-multisig":
      return `Token multisig (${p.m} of ${p.n})`;
    case "program":
      return p.loader === "upgradeable" ? "Program (upgradeable loader)" : `Program (${p.loader}, non-upgradeable)`;
    case "program-data":
      return "Program data account";
    case "program-buffer":
      return "Program buffer account";
    case "stake":
      return "Stake account";
    case "metaplex-metadata":
      return "Metaplex metadata account";
    case "wallet":
      return "System account (on-curve address)";
    case "off-curve-system":
      return "System account at an off-curve address (program-controlled)";
    case "missing":
      return p.onCurve ? "No account on chain (on-curve address)" : "No account on chain (off-curve address)";
    case "unknown":
      return `Unknown: ${p.detail}`;
  }
}

