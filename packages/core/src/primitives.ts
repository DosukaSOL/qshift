/**
 * Encoding and arithmetic helpers. Isomorphic: runs unchanged in Node >= 22 and browsers.
 *
 * Nothing here handles secrets. Hashing is delegated to the platform's WebCrypto
 * (`crypto.subtle`), not reimplemented. The on-curve test is public-key arithmetic
 * used only for address classification.
 */
import type { ErrorCode } from "@qshift/schemas";

export class QshiftError extends Error {
  readonly code: ErrorCode;
  readonly detail: Record<string, string | number | boolean | null>;
  constructor(code: ErrorCode, message: string, detail: Record<string, string | number | boolean | null> = {}) {
    super(message);
    this.name = "QshiftError";
    this.code = code;
    this.detail = detail;
  }
}

export function isQshiftError(e: unknown): e is QshiftError {
  return e instanceof QshiftError;
}

// --- hex / base64 -----------------------------------------------------------

const HEX = "0123456789abcdef";

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += HEX[b >> 4]! + HEX[b & 15]!;
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function base64ToBytes(b64: string, maxBytes: number): Uint8Array {
  if (typeof b64 !== "string" || b64.length > Math.ceil(maxBytes / 3) * 4 + 4) {
    throw new QshiftError("too-large", "base64 payload exceeds the configured bound");
  }
  if (!BASE64_RE.test(b64)) throw new QshiftError("malformed", "invalid base64");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  if (out.length > maxBytes) throw new QshiftError("too-large", "decoded payload exceeds the configured bound");
  return out;
}

// --- base58 (Bitcoin alphabet, as used by Solana addresses) -----------------

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const B58_MAP = new Int8Array(128).fill(-1);
for (let i = 0; i < B58.length; i++) B58_MAP[B58.charCodeAt(i)] = i;

export function encodeBase58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)]! + out;
    n /= 58n;
  }
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out = "1" + out;
  return out;
}

/** Decodes base58 into exactly `length` bytes or throws `invalid-input`. */
export function decodeBase58(text: string, length = 32): Uint8Array {
  if (typeof text !== "string" || text.length === 0 || text.length > 64) {
    throw new QshiftError("invalid-input", "not a base58 string of plausible length");
  }
  let n = 0n;
  let leading = 0;
  let seenNonOne = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const v = c < 128 ? B58_MAP[c]! : -1;
    if (v < 0) throw new QshiftError("invalid-input", "character outside the base58 alphabet");
    if (!seenNonOne && v === 0) leading++;
    else seenNonOne = true;
    n = n * 58n + BigInt(v);
  }
  const body: number[] = [];
  while (n > 0n) {
    body.push(Number(n & 0xffn));
    n >>= 8n;
  }
  const total = leading + body.length;
  if (total !== length) throw new QshiftError("invalid-input", `decodes to ${total} bytes, expected ${length}`);
  const out = new Uint8Array(length);
  for (let i = 0; i < body.length; i++) out[length - 1 - i] = body[i]!;
  return out;
}

/** A syntactically valid Solana address: base58 that decodes to exactly 32 bytes. */
export function isValidAddress(text: unknown): text is string {
  if (typeof text !== "string" || text.length < 32 || text.length > 44) return false;
  try {
    decodeBase58(text, 32);
    return true;
  } catch {
    return false;
  }
}

export function assertAddress(text: unknown, what = "address"): string {
  if (!isValidAddress(text)) throw new QshiftError("invalid-input", `${what} is not a valid Solana address`);
  return text;
}

// --- bounds-checked reader ---------------------------------------------------

/** Little-endian reader. Every read is bounds-checked and throws `malformed`. */
export class Reader {
  private off = 0;
  private readonly buf: Uint8Array;
  private readonly view: DataView;
  constructor(bytes: Uint8Array) {
    this.buf = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get offset(): number {
    return this.off;
  }
  get remaining(): number {
    return this.buf.length - this.off;
  }
  seek(offset: number): this {
    if (!Number.isInteger(offset) || offset < 0 || offset > this.buf.length) {
      throw new QshiftError("malformed", `seek to ${offset} outside ${this.buf.length} bytes`);
    }
    this.off = offset;
    return this;
  }
  private need(n: number): number {
    if (!Number.isInteger(n) || n < 0 || this.off + n > this.buf.length) {
      throw new QshiftError("malformed", `read of ${n} bytes at offset ${this.off} exceeds ${this.buf.length} bytes`);
    }
    const at = this.off;
    this.off += n;
    return at;
  }
  u8(): number {
    return this.view.getUint8(this.need(1));
  }
  u16(): number {
    return this.view.getUint16(this.need(2), true);
  }
  i16(): number {
    return this.view.getInt16(this.need(2), true);
  }
  u32(): number {
    return this.view.getUint32(this.need(4), true);
  }
  u64(): string {
    return this.view.getBigUint64(this.need(8), true).toString();
  }
  i64(): string {
    return this.view.getBigInt64(this.need(8), true).toString();
  }
  bytes(n: number): Uint8Array {
    const at = this.need(n);
    return this.buf.subarray(at, at + n);
  }
  pubkey(): string {
    return encodeBase58(this.bytes(32));
  }
}

// --- hashing -----------------------------------------------------------------

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return new Uint8Array(digest);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return bytesToHex(await sha256(bytes));
}

// --- canonical JSON (RFC 8785, restricted value domain) ----------------------

/**
 * RFC 8785 (JSON Canonicalization Scheme) restricted to the value domain QSHIFT
 * manifests use: null, booleans, strings, safe integers, arrays and plain objects.
 * Non-integer or unsafe numbers and `undefined` are rejected rather than serialized,
 * so two implementations cannot disagree about number formatting. For this domain
 * the output is byte-identical to full JCS (ECMAScript string escaping; keys sorted
 * by UTF-16 code units).
 */
export function canonicalize(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "string":
      return JSON.stringify(value);
    case "number":
      if (!Number.isSafeInteger(value)) {
        throw new QshiftError("malformed", "canonical form allows only safe integers; encode other numbers as strings");
      }
      return String(value);
    case "object": {
      if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        throw new QshiftError("malformed", "canonical form allows only plain objects");
      }
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj).sort();
      const parts: string[] = [];
      for (const k of keys) {
        if (obj[k] === undefined) throw new QshiftError("malformed", `undefined value at key "${k}"`);
        parts.push(JSON.stringify(k) + ":" + canonicalize(obj[k]));
      }
      return "{" + parts.join(",") + "}";
    }
    default:
      throw new QshiftError("malformed", `unsupported type in canonical form: ${typeof value}`);
  }
}

// --- Ed25519 curve membership --------------------------------------------------

const P = (1n << 255n) - 19n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;

function modPow(base: bigint, exp: bigint, mod: bigint): bigint {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

/**
 * true when the 32 bytes decompress to a point on the Ed25519 curve, i.e. when
 * x^2 = (y^2 - 1) / (d*y^2 + 1) has a solution mod p. Semantics follow
 * curve25519-dalek's `CompressedEdwardsY::decompress`, which Solana uses for
 * `is_on_curve`: the sign bit is ignored and y is reduced mod p.
 *
 * What this does NOT tell you: how a key was generated, whether a seed phrase
 * exists, who holds the key, or whether the address has ever signed.
 */
export function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) throw new QshiftError("invalid-input", "curve check needs 32 bytes");
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i]! & 0x7f : bytes[i]!);
  y %= P;
  const y2 = (y * y) % P;
  const u = (y2 - 1n + P) % P;
  const v = (D * y2 + 1n) % P;
  if (u === 0n) return true;
  // v is never zero: -1/d is not a square mod p.
  const w = (u * modPow(v, P - 2n, P)) % P;
  return modPow(w, (P - 1n) / 2n, P) === 1n;
}

export function isAddressOnCurve(address: string): boolean {
  return isOnCurve(decodeBase58(address, 32));
}

// --- program-derived addresses -------------------------------------------------

const PDA_MARKER = new TextEncoder().encode("ProgramDerivedAddress");

/** sha256(seeds || programId || "ProgramDerivedAddress"); null if the result is on-curve. */
export async function createProgramAddress(seeds: Uint8Array[], programId: string): Promise<string | null> {
  if (seeds.length > 16) throw new QshiftError("invalid-input", "at most 16 seeds");
  let total = 32 + PDA_MARKER.length;
  for (const s of seeds) {
    if (s.length > 32) throw new QshiftError("invalid-input", "a seed is at most 32 bytes");
    total += s.length;
  }
  const buf = new Uint8Array(total);
  let at = 0;
  for (const s of seeds) {
    buf.set(s, at);
    at += s.length;
  }
  buf.set(decodeBase58(programId, 32), at);
  buf.set(PDA_MARKER, at + 32);
  const hash = await sha256(buf);
  return isOnCurve(hash) ? null : encodeBase58(hash);
}

export async function findProgramAddress(
  seeds: Uint8Array[],
  programId: string,
): Promise<{ address: string; bump: number }> {
  for (let bump = 255; bump >= 0; bump--) {
    const address = await createProgramAddress([...seeds, Uint8Array.of(bump)], programId);
    if (address !== null) return { address, bump };
  }
  throw new QshiftError("unsupported", "no off-curve address found for these seeds");
}
