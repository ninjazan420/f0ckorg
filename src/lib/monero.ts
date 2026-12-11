/**
 * Monero (XMR) payment support for Premium.
 *
 * This module is the single source of truth for everything that can be decided
 * *without* touching the database:
 *
 *   - the four Premium plans (USD price + period in months)
 *   - the wallet address (read from the environment, never hardcoded)
 *   - the XMR rate resolution (live API -> manual env values -> built-in default)
 *   - the `monero:` payment URI and its QR payload
 *
 * It deliberately has no imports besides itself so it can be unit-tested in
 * isolation (see tests/monero.test.ts) and reused on the server only.
 *
 * Operator-facing knobs (all optional unless noted):
 *
 *   MONERO_WALLET_ADDRESS   (required for the feature to work) standard XMR address
 *   MONERO_PUBLIC_SPEND_KEY public, informational (in .env.example)
 *   MONERO_PUBLIC_VIEW_KEY  public, informational (in .env.example)
 *   MONERO_SECRET_VIEW_KEY  SECRET - deployment .env only, never committed.
 *                           Only needed to provision a view-only wallet-RPC
 *                           instance; the app never reads it at runtime.
 *   MONERO_WALLET_RPC_URL   optional; enables the admin payment check
 *                           (GET /api/monero/check). Unset = staff approval only.
 *   MONERO_PRICE_API        URL returning a JSON price; default CoinGecko simple price
 *   MONERO_RATE_MODE        "auto" (default) or "manual"
 *   MONERO_RATES_JSON       {"monthly":0.012,...} fixed XMR amount per plan
 *   MONERO_USD_PER_XMR      fixed USD/XMR rate used to convert the USD prices
 *   MONERO_PRICE_API_TIMEOUT_MS  per-request timeout of the price API (default 4000)
 *   MONERO_RATE_CACHE_MS    in-process cache for the live rate (default 300000)
 *   MONERO_PENDING_TTL_HOURS  lifetime of an unanswered payment ticket (default 24)
 *
 * RECEIVE ONLY: this module has no spend path. Nothing here can move funds -
 * no outgoing code exists anywhere in the project, which
 * tests/monero-wallet-rpc.test.ts asserts against the real source tree.
 *
 * Rate precedence in `auto` mode:
 *   1. live MONERO_PRICE_API response
 *   2. fallback: MONERO_RATES_JSON (per plan) / MONERO_USD_PER_XMR
 *   3. fallback: DEFAULT_USD_PER_XMR (built-in, flagged as `rateSource: "default"`)
 *
 * In `manual` mode the live API is never called and steps 2/3 apply directly,
 * which is how an operator pins the XMR amounts.
 */

export const MONERO_PLANS = [
  { id: "monthly", label: "Monthly", usd: 2.99, months: 1, per: "/mo", save: null },
  { id: "quarterly", label: "3 Months", usd: 7.99, months: 3, per: "/3mo", save: "11%" },
  { id: "halfyearly", label: "6 Months", usd: 14.99, months: 6, per: "/6mo", save: "17%" },
  { id: "yearly", label: "Yearly", usd: 24.99, months: 12, per: "/yr", save: "31%" },
] as const;

export type MoneroPlanId = (typeof MONERO_PLANS)[number]["id"];

export const MONERO_PLAN_IDS: readonly MoneroPlanId[] = MONERO_PLANS.map(
  (plan) => plan.id,
);

/** Rate used only when neither a live quote nor a manual value is configured. */
export const DEFAULT_USD_PER_XMR = 250;

/**
 * Decimals kept in the `tx_amount` URI parameter. Monero settles far finer,
 * but sub-micro amounts for a ~$3 product are noise and make QR codes harder
 * to scan reliably.
 */
export const XMR_URI_DECIMALS = 6;

/** Public default price endpoint (no API key required for light use). */
export const DEFAULT_MONERO_PRICE_API =
  "https://api.coingecko.com/api/v3/simple/price?ids=monero&vs_currencies=usd";

/** Default lifetime of an unanswered payment ticket. */
export const DEFAULT_MONERO_PENDING_TTL_HOURS = 24;

export type EnvLike = Record<string, string | undefined>;

export function isMoneroPlanId(value: unknown): value is MoneroPlanId {
  return (
    typeof value === "string" &&
    (MONERO_PLAN_IDS as readonly string[]).includes(value)
  );
}

export function getMoneroPlan(plan: string | undefined | null) {
  return MONERO_PLANS.find((p) => p.id === plan);
}

/** Monero key material (spend/view keys) is 32 bytes, hex encoded. */
const MONERO_KEY_HEX = /^[0-9a-fA-F]{64}$/;

/**
 * Format check for a Monero key (public spend/public view/secret view):
 * 64 hex characters = 32 bytes.
 *
 * This is a *shape* check only. A key is never logged, never sent to the
 * client and never written to a payment ticket.
 */
export function isValidMoneroKey(value: unknown): value is string {
  return typeof value === "string" && MONERO_KEY_HEX.test(value.trim());
}

/**
 * Which Monero key material the operator has configured.
 *
 * Presence flags only - this function never returns and never logs a key
 * value. The public spend/view keys are safe to see (they are in `.env.example`
 * and in any block explorer); the *secret* view key is not, so only its
 * presence and shape are reported.
 */
export interface MoneroKeyEnvironment {
  /** Public spend key, or null when unset/invalid. */
  publicSpendKey: string | null;
  /** Public view key, or null when unset/invalid. */
  publicViewKey: string | null;
  /** Whether a secret view key is present at all. */
  hasSecretViewKey: boolean;
  /** Whether the present secret view key has the right shape (64 hex). */
  secretViewKeyValid: boolean;
}

export function readMoneroKeyEnvironment(env: EnvLike = process.env): MoneroKeyEnvironment {
  const spendKey = (env.MONERO_PUBLIC_SPEND_KEY || "").trim();
  const viewKey = (env.MONERO_PUBLIC_VIEW_KEY || "").trim();
  const secretViewKey = (env.MONERO_SECRET_VIEW_KEY || "").trim();
  return {
    publicSpendKey: isValidMoneroKey(spendKey) ? spendKey : null,
    publicViewKey: isValidMoneroKey(viewKey) ? viewKey : null,
    hasSecretViewKey: secretViewKey.length > 0,
    secretViewKeyValid: isValidMoneroKey(secretViewKey),
  };
}

export type MoneroNetType = "mainnet" | "testnet" | "stagenet";
export type MoneroAddressKind = "standard" | "integrated" | "subaddress";

/** Why a string is not a usable mainnet Monero address. */
export type MoneroAddressRejection =
  | "not_a_string"
  | "bad_length"
  | "bad_alphabet"
  | "bad_block_shape"
  | "bad_block_value"
  | "bad_decoded_length"
  | "bad_checksum"
  | "unknown_prefix"
  | "not_mainnet";

export interface MoneroAddressCheck {
  valid: boolean;
  /** Set when `valid` is false; short stable reason, safe to log. */
  reason?: MoneroAddressRejection;
  netType?: MoneroNetType;
  kind?: MoneroAddressKind;
}

/**
 * Address prefixes -> network + kind.
 *
 * 18 = standard mainnet, 19 = integrated mainnet, 42 = subaddress mainnet,
 * 53/54/63 = testnet, 24/25/36 = stagenet. An unknown prefix means the string
 * is not a Monero address at all.
 */
const MONERO_ADDRESS_PREFIXES: Record<number, { netType: MoneroNetType; kind: MoneroAddressKind }> = {
  18: { netType: "mainnet", kind: "standard" },
  19: { netType: "mainnet", kind: "integrated" },
  42: { netType: "mainnet", kind: "subaddress" },
  24: { netType: "stagenet", kind: "standard" },
  25: { netType: "stagenet", kind: "integrated" },
  36: { netType: "stagenet", kind: "subaddress" },
  53: { netType: "testnet", kind: "standard" },
  54: { netType: "testnet", kind: "integrated" },
  63: { netType: "testnet", kind: "subaddress" },
};

/** Monero Base58 alphabet (Bitcoin's minus 0, O, I and l). */
const MONERO_B58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const B58_VALUE = new Map<string, bigint>(
  [...MONERO_B58_ALPHABET].map((char, index) => [char, BigInt(index)]),
);

/**
 * Characters -> bytes for the base58 block shapes a Monero address uses:
 * 11 chars <-> 8 bytes (full block) and 7 chars <-> 5 bytes (the tail of a
 * 95-char address). Anything else is not a Monero address.
 */
const MONERO_B58_BLOCK_WIDTH: Record<number, number> = { 11: 8, 7: 5, 2: 1 };

/**
 * Keccak-256 (the *pre-NIST* variant, padding byte 0x01).
 *
 * Monero address checksums use Keccak-256, which `crypto.createHash` does not
 * offer (Node ships SHA-3 with the 0x06 padding). ~60 lines of the standard
 * Keccak-f[1600] permutation beat a new runtime dependency for one 69-byte
 * digest, and correctness is pinned by the empty-string vector in the tests:
 * keccak256("") = c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470.
 */
const KECCAK_PILN = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];
const KECCAK_ROTC = [
  1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
];
const KECCAK_RC_HEX = [
  "0x0000000000000001", "0x0000000000008082", "0x800000000000808a", "0x8000000080008000",
  "0x000000000000808b", "0x0000000080000001", "0x8000000080008081", "0x8000000000008009",
  "0x000000000000008a", "0x0000000000000088", "0x0000000080008009", "0x000000008000000a",
  "0x000000008000808b", "0x800000000000008b", "0x8000000000008089", "0x8000000000008003",
  "0x8000000000008002", "0x8000000000000080", "0x000000000000800a", "0x800000008000000a",
  "0x8000000080008081", "0x8000000000008080", "0x0000000080000001", "0x8000000080008008",
];

// Built through the constructor: `0n` literals need target ES2020, and this
// project stays on ES2017. Values are identical, only the spelling differs.
const KECCAK_RC: bigint[] = KECCAK_RC_HEX.map((hex) => BigInt(hex));
const MASK64 = BigInt("0xffffffffffffffff");
/** Spelling-out zero once: `0n` literals need target ES2020, this project stays on ES2017. */
const ZERO = BigInt(0);

function rotl64(value: bigint, shift: number): bigint {
  const s = BigInt(shift % 64);
  if (s === ZERO) return value & MASK64;
  return ((value << s) | (value >> (BigInt(64) - s))) & MASK64;
}

function keccakF1600(state: bigint[]): void {
  const bc = new Array<bigint>(5);
  for (let round = 0; round < 24; round++) {
    // Theta
    for (let i = 0; i < 5; i++) {
      bc[i] = state[i] ^ state[i + 5] ^ state[i + 10] ^ state[i + 15] ^ state[i + 20];
    }
    for (let i = 0; i < 5; i++) {
      const t = (bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1)) & MASK64;
      for (let j = 0; j < 25; j += 5) {
        state[j + i] = (state[j + i] ^ t) & MASK64;
      }
    }
    // Rho + Pi (reference lane walk: st[1] seeds the 24-step rotation)
    let t = state[1];
    for (let i = 0; i < 24; i++) {
      const j = KECCAK_PILN[i];
      const current = state[j];
      state[j] = rotl64(t, KECCAK_ROTC[i]);
      t = current;
    }
    // Chi
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i++) bc[i] = state[j + i];
      for (let i = 0; i < 5; i++) {
        state[j + i] = (state[j + i] ^ (~bc[(i + 1) % 5] & bc[(i + 2) % 5])) & MASK64;
      }
    }
    // Iota
    state[0] = (state[0] ^ KECCAK_RC[round]) & MASK64;
  }
}

function readUInt64LE(bytes: Uint8Array, offset: number): bigint {
  let value = ZERO;
  for (let i = 7; i >= 0; i--) value = (value << BigInt(8)) | BigInt(bytes[offset + i]);
  return value;
}

/** Keccak-256 digest of `input` (32 bytes). */
export function keccak256(input: Uint8Array): Uint8Array {
  const rate = 136; // 1088 bits for a 256-bit output
  const state = new Array<bigint>(25).fill(ZERO);
  const paddedLength = Math.floor(input.length / rate) * rate;

  for (let offset = 0; offset < paddedLength; offset += rate) {
    for (let i = 0; i < rate / 8; i++) {
      state[i] = (state[i] ^ readUInt64LE(input, offset + i * 8)) & MASK64;
    }
    keccakF1600(state);
  }

  const tailLength = input.length - paddedLength;
  const block = new Uint8Array(rate);
  block.set(input.subarray(paddedLength), 0);
  block[tailLength] = 0x01; // Keccak (not SHA-3) padding
  block[rate - 1] |= 0x80;
  for (let i = 0; i < rate / 8; i++) {
    state[i] = (state[i] ^ readUInt64LE(block, i * 8)) & MASK64;
  }
  keccakF1600(state);

  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    let lane = state[i];
    for (let b = 0; b < 8; b++) {
      out[i * 8 + b] = Number(lane & BigInt(0xff));
      lane >>= BigInt(8);
    }
  }
  return out;
}

/**
 * Decodes one base58 block. A full block is 11 chars <-> 8 bytes; the partial
 * tails that Monero addresses actually use are 7 chars <-> 5 bytes (95-char
 * addresses) and 2 chars <-> 1 byte. Anything else, or a block whose value
 * overflows its byte width, is rejected.
 */
function decodeMoneroBase58Block(chars: string): Uint8Array | null {
  let value = ZERO;
  for (const char of chars) {
    const digit = B58_VALUE.get(char);
    if (digit === undefined) return null;
    value = value * BigInt(58) + digit;
  }
  const width = MONERO_B58_BLOCK_WIDTH[chars.length];
  if (!width) return null;
  // A block must not encode more than its byte size allows (leading junk).
  if (value >= BigInt(256) ** BigInt(width)) return null;
  const out = new Uint8Array(width);
  let rest = value;
  for (let i = width - 1; i >= 0; i--) {
    out[i] = Number(rest & BigInt(0xff));
    rest >>= BigInt(8);
  }
  return out;
}

/**
 * Full offline address validation: length, alphabet, the Base58 block codec,
 * the prefix and the Keccak checksum - everything `validate_address` on the
 * wallet RPC checks, minus the network lookup.
 *
 * The operator's receive address comes from the environment, not from user
 * input, but a typo there silently sends money nowhere. The checksum is what
 * catches that, so it is verified instead of eyeballed.
 */
export function validateMoneroAddress(
  value: unknown,
  options: { allowTestnets?: boolean } = {},
): MoneroAddressCheck {
  if (typeof value !== "string") return { valid: false, reason: "not_a_string" };
  const address = value.trim();
  if (address.length !== 95 && address.length !== 106) {
    return { valid: false, reason: "bad_length" };
  }
  for (const char of address) {
    if (!B58_VALUE.has(char)) return { valid: false, reason: "bad_alphabet" };
  }

  const fullBlocks = Math.floor(address.length / 11);
  const tailLength = address.length % 11;
  if (tailLength !== 0 && tailLength !== 7) {
    return { valid: false, reason: "bad_block_shape" };
  }

  const parts: Uint8Array[] = [];
  for (let i = 0; i < fullBlocks; i++) {
    const block = decodeMoneroBase58Block(address.slice(i * 11, (i + 1) * 11));
    if (!block) return { valid: false, reason: "bad_block_value" };
    parts.push(block);
  }
  if (tailLength) {
    const tail = decodeMoneroBase58Block(address.slice(fullBlocks * 11));
    if (!tail) return { valid: false, reason: "bad_block_value" };
    parts.push(tail);
  }

  // 95 chars -> 69 bytes (prefix + 64 key bytes + 4 checksum);
  // 106 chars (integrated) -> 77 bytes (extra 8-byte payment id).
  const expectedLength = address.length === 95 ? 69 : 77;
  const raw = concatBytes(parts);
  if (raw.length !== expectedLength) {
    return { valid: false, reason: "bad_decoded_length" };
  }

  // 95 chars -> 69 bytes (prefix + 64 key bytes + 4 checksum);
  // 106 chars -> 77 bytes (prefix + 64 key bytes + 8-byte compact payment id
  // + 4 checksum). The checksum is always the last 4 bytes of the blob and
  // covers every byte in front of it, payment id included
  // (docs.getmonero.org/public-address/integrated-address/: index 65 holds
  // the payment id, index 73 the checksum over the previous 73 bytes).
  // Hashing only the 65 key bytes would compare the payment id's first half
  // against the checksum and reject every real integrated address.
  const body = raw.subarray(0, raw.length - 4);
  const checksum = raw.subarray(raw.length - 4);
  const digest = keccak256(body);
  for (let i = 0; i < 4; i++) {
    if (digest[i] !== checksum[i]) return { valid: false, reason: "bad_checksum" };
  }

  const prefix = MONERO_ADDRESS_PREFIXES[body[0]];
  if (!prefix) return { valid: false, reason: "unknown_prefix" };
  if (prefix.netType !== "mainnet" && !options.allowTestnets) {
    return { valid: false, reason: "not_mainnet" };
  }
  return { valid: true, netType: prefix.netType, kind: prefix.kind };
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * True for a mainnet Monero address with a valid checksum - any kind.
 * Use {@link isValidMoneroReceiveAddress} for money destinations.
 */
export function isValidMoneroAddress(address: unknown): address is string {
  return validateMoneroAddress(address).valid;
}

/**
 * True only for an address we are willing to *receive* on: mainnet, and
 * standard or subaddress. An integrated address embeds a payment id, which
 * collides with per-ticket tracking, so it is refused as a receive address.
 */
export function isValidMoneroReceiveAddress(address: unknown): address is string {
  const check = validateMoneroAddress(address);
  return check.valid && check.kind !== "integrated";
}

/** Monero transaction hashes are 64 lowercase-hex characters. */
export function isValidMoneroTxHash(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-fA-F]{64}$/.test(value.trim());
}

/**
 * Reads the receive address from the environment. Throws when unusable.
 *
 * The address is validated with the full Base58 + Keccak checksum, and must be
 * a *receive* address (mainnet standard or subaddress): a typo that still
 * decodes cleanly would otherwise silently route real money to a stranger.
 */
export function getMoneroWalletAddress(env: EnvLike = process.env): string {
  const address = (env.MONERO_WALLET_ADDRESS || "").trim();
  if (!address) {
    throw new Error(
      "MONERO_WALLET_ADDRESS is not set. Monero payments are disabled until it is configured.",
    );
  }
  const check = validateMoneroAddress(address);
  if (!check.valid) {
    throw new Error(
      `MONERO_WALLET_ADDRESS is not a valid mainnet Monero address (${check.reason}).`,
    );
  }
  if (check.kind === "integrated") {
    throw new Error(
      "MONERO_WALLET_ADDRESS is an integrated address. Its embedded payment id collides with per-ticket tracking - use a standard address or subaddress.",
    );
  }
  return address;
}

/** 1 XMR = 10^12 piconero. BigInt math only - floats never touch money. */
export const XMR_PICONERO_PER_XMR = BigInt("1000000000000");

/**
 * Converts an XMR amount (as frozen on a ticket) to piconero.
 *
 * Goes through the decimal string on purpose: `0.018077 * 1e12` in binary
 * floating point is 18077000000.000004, and an off-by-one-piconero amount
 * would silently never match the wallet.
 */
export function xmrToPiconero(xmr: number): bigint {
  if (!Number.isFinite(xmr) || xmr < 0) return ZERO;
  const fixed = xmr.toFixed(XMR_URI_DECIMALS);
  const [whole, fraction = ""] = fixed.split(".");
  const digits = `${fraction}000000000000`.slice(0, 12);
  return BigInt(whole) * XMR_PICONERO_PER_XMR + BigInt(digits);
}

/** Piconero -> XMR (for display in admin responses only). */
export function piconeroToXmr(piconero: bigint): number {
  return Number(piconero) / 1e12;
}

/** Converts a USD amount into an XMR amount rounded to XMR_URI_DECIMALS. */
export function usdToXmr(usd: number, usdPerXmr: number): number {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new Error("USD amount must be a non-negative number");
  }
  if (!Number.isFinite(usdPerXmr) || usdPerXmr <= 0) {
    throw new Error("USD per XMR rate must be a positive number");
  }
  const factor = 10 ** XMR_URI_DECIMALS;
  return Math.round((usd / usdPerXmr) * factor) / factor;
}

/** Trims trailing zeros: 0.011960 -> "0.01196", 1.000000 -> "1". */
export function formatXmr(xmr: number): string {
  if (!Number.isFinite(xmr)) return "0";
  const fixed = xmr.toFixed(XMR_URI_DECIMALS);
  const trimmed = fixed.replace(/\.?0+$/, "");
  return trimmed === "" || trimmed === "-" ? "0" : trimmed;
}

/**
 * Builds the `monero:` URI a wallet understands. `tx_amount` is enough for an
 * integrated/subaddress-free receive address - no payment ID is required.
 */
export function buildMoneroUri(address: string, xmr: number): string {
  if (!isValidMoneroReceiveAddress(address)) {
    throw new Error("Refusing to build a Monero URI for an invalid address");
  }
  if (!Number.isFinite(xmr) || xmr <= 0) {
    throw new Error("Refusing to build a Monero URI for a non-positive amount");
  }
  return `monero:${address.trim()}?tx_amount=${formatXmr(xmr)}`;
}

/** Parses `MONERO_RATES_JSON` into per-plan XMR amounts, ignoring junk. */
export function parseMoneroRatesJson(
  raw: string | undefined | null,
): Partial<Record<MoneroPlanId, number>> {
  const rates: Partial<Record<MoneroPlanId, number>> = {};
  if (!raw || !raw.trim()) return rates;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.warn("MONERO_RATES_JSON is not valid JSON - ignoring it:", error);
    return rates;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    console.warn("MONERO_RATES_JSON must be a JSON object - ignoring it");
    return rates;
  }

  for (const planId of MONERO_PLAN_IDS) {
    const value = toPositiveNumber(
      (parsed as Record<string, unknown>)[planId],
    );
    if (value !== null) rates[planId] = value;
  }
  return rates;
}

/**
 * Pulls a USD price out of an arbitrary price-API payload.
 *
 * Handles the CoinGecko `simple/price` shape (`{ monero: { usd: 123 } }`) and
 * the common wrapped variants, then falls back to a bounded search for the
 * first positive number so an operator can point MONERO_PRICE_API at a
 * different provider without a code change.
 */
export function extractUsdRate(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;

  const direct = [
    record.monero,
    (record.data as Record<string, unknown> | undefined)?.monero,
    record.usd,
    record.price,
    record.rate,
  ];

  for (const candidate of direct) {
    if (candidate && typeof candidate === "object") {
      const nested = toPositiveNumber(
        (candidate as Record<string, unknown>).usd,
      );
      if (nested !== null) return nested;
      const nestedPrice = toPositiveNumber(
        (candidate as Record<string, unknown>).price,
      );
      if (nestedPrice !== null) return nestedPrice;
      continue;
    }
    const flat = toPositiveNumber(candidate);
    if (flat !== null) return flat;
  }

  // Bounded last resort: first positive number at most 4 levels deep.
  return findFirstPositiveNumber(record, 0, 4);
}

function findFirstPositiveNumber(
  value: unknown,
  depth: number,
  maxDepth: number,
): number | null {
  if (depth > maxDepth) return null;
  const flat = toPositiveNumber(value);
  if (flat !== null) return flat;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findFirstPositiveNumber(item, depth + 1, maxDepth);
      if (found !== null) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const nested of Object.values(value as Record<string, unknown>)) {
      const found = findFirstPositiveNumber(nested, depth + 1, maxDepth);
      if (found !== null) return found;
    }
  }
  return null;
}

function toPositiveNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export type MoneroRateSource = "live" | "manual" | "default";

export interface MoneroPlanQuote {
  id: MoneroPlanId;
  label: string;
  usd: number;
  months: number;
  per: string;
  save: string | null;
  /** XMR amount the user has to send for this plan. */
  xmr: number;
  /** `monero:` URI for this plan, already carrying the address + amount. */
  uri: string;
}

export interface MoneroPricing {
  walletAddress: string;
  plans: MoneroPlanQuote[];
  /** Effective USD/XMR rate. `null` when every plan uses a fixed XMR amount. */
  rateUsdPerXmr: number | null;
  rateSource: MoneroRateSource;
  /** True when MONERO_RATES_JSON pinned at least one plan. */
  hasFixedPlanRates: boolean;
}

/**
 * Fetches the live USD price of 1 XMR. Returns `null` on any failure so the
 * caller can fall back to the manually maintained values.
 */
export async function fetchLiveUsdPerXmr(
  env: EnvLike = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<number | null> {
  const url = (env.MONERO_PRICE_API || DEFAULT_MONERO_PRICE_API).trim();
  if (!url || url.toLowerCase() === "off" || url.toLowerCase() === "none") {
    return null;
  }

  const timeoutMs = Number(env.MONERO_PRICE_API_TIMEOUT_MS || 4000);
  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(
        Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 4000,
      ),
      cache: "no-store",
    });
    if (!response.ok) {
      console.warn(
        `Monero price API responded ${response.status} - falling back to manual rates`,
      );
      return null;
    }
    const payload = await response.json().catch(() => null);
    const rate = extractUsdRate(payload);
    if (rate === null) {
      console.warn("Monero price API returned an unusable payload - falling back to manual rates");
      return null;
    }
    return rate;
  } catch (error) {
    console.warn("Monero price API request failed - falling back to manual rates:", error);
    return null;
  }
}

interface CachedRate {
  rate: number;
  at: number;
}

let cachedRate: CachedRate | null = null;

/** Test helper: drops the in-process live-rate cache. */
export function resetMoneroRateCache(): void {
  cachedRate = null;
}

export interface ResolveMoneroPricingOptions {
  fetchImpl?: typeof fetch;
  /** Skip the in-process cache and hit the price API directly. */
  forceLive?: boolean;
}

/**
 * Resolves wallet address + per-plan XMR amounts.
 *
 * Throws when MONERO_WALLET_ADDRESS is missing or malformed - that is an
 * operator misconfiguration and must be loud, never silently skipped.
 */
export async function resolveMoneroPricing(
  env: EnvLike = process.env,
  options: ResolveMoneroPricingOptions = {},
): Promise<MoneroPricing> {
  const walletAddress = getMoneroWalletAddress(env);

  const fixedPlanRates = parseMoneroRatesJson(env.MONERO_RATES_JSON);
  const manualUsdPerXmr = toPositiveNumber(env.MONERO_USD_PER_XMR);
  const mode = (env.MONERO_RATE_MODE || "auto").trim().toLowerCase();

  let liveRate: number | null = null;
  if (mode !== "manual") {
    const cacheMs = Number(env.MONERO_RATE_CACHE_MS ?? 300_000);
    const now = Date.now();
    const cacheValid =
      cacheMs > 0 && cachedRate !== null && now - cachedRate.at < cacheMs;

    if (cacheValid && !options.forceLive) {
      liveRate = cachedRate!.rate;
    } else {
      liveRate = await fetchLiveUsdPerXmr(env, options.fetchImpl);
      if (liveRate !== null && cacheMs > 0) {
        cachedRate = { rate: liveRate, at: now };
      }
    }
  }

  const rateUsdPerXmr = liveRate ?? manualUsdPerXmr ?? DEFAULT_USD_PER_XMR;
  const rateSource: MoneroRateSource = liveRate
    ? "live"
    : manualUsdPerXmr
      ? "manual"
      : "default";

  const plans: MoneroPlanQuote[] = MONERO_PLANS.map((plan) => {
    const fixed = fixedPlanRates[plan.id];
    const xmr = fixed ?? usdToXmr(plan.usd, rateUsdPerXmr);
    return {
      id: plan.id,
      label: plan.label,
      usd: plan.usd,
      months: plan.months,
      per: plan.per,
      save: plan.save,
      xmr,
      uri: buildMoneroUri(walletAddress, xmr),
    };
  });

  return {
    walletAddress,
    plans,
    rateUsdPerXmr:
      Object.keys(fixedPlanRates).length > 0 && liveRate === null
        ? null
        : rateUsdPerXmr,
    rateSource,
    hasFixedPlanRates: Object.keys(fixedPlanRates).length > 0,
  };
}

/**
 * Returns the XMR amount for one plan, honouring a fixed per-plan override.
 * Kept separate from `resolveMoneroPricing` so a payment ticket can freeze the
 * exact amount the user was shown.
 */
export function quotePlanXmr(
  plan: MoneroPlanId,
  pricing: Pick<MoneroPricing, "plans"> & { rateUsdPerXmr?: number | null },
  fixedPlanRates: Partial<Record<MoneroPlanId, number>> = {},
): number {
  const fixed = fixedPlanRates[plan];
  if (fixed) return fixed;
  const fromPlans = pricing.plans.find((p) => p.id === plan);
  if (fromPlans) return fromPlans.xmr;
  const planConfig = getMoneroPlan(plan);
  if (!planConfig) throw new Error(`Unknown Monero plan: ${plan}`);
  return usdToXmr(planConfig.usd, pricing.rateUsdPerXmr ?? DEFAULT_USD_PER_XMR);
}

/**
 * Premium end date for a plan.
 *
 * Adds the plan's month count to the start date *keeping the time of day*, and
 * clamps the day of month on overflow (31 Mar + 1 month -> 30 Apr, not 1 May).
 *
 * The Stripe checkout route uses `new Date(y, m + n, d)`, which clamps the day
 * but silently drops the time of day and therefore shortens the period by up
 * to 24 hours. Same fields, exact duration - that is why Monero does not reuse
 * that expression.
 */
export function computePremiumEndDate(
  plan: string | undefined | null,
  from: Date = new Date(),
): Date {
  const months = getMoneroPlan(plan ?? undefined)?.months ?? 1;
  const target = new Date(from.getTime());
  const day = target.getDate();

  // Step through day 1 so month overflow cannot spill into the next month.
  target.setDate(1);
  target.setMonth(target.getMonth() + months);
  const daysInTargetMonth = new Date(
    target.getFullYear(),
    target.getMonth() + 1,
    0,
  ).getDate();
  target.setDate(Math.min(day, daysInTargetMonth));
  return target;
}

/** Expiry timestamp for a new pending ticket. */
export function computePaymentExpiry(
  env: EnvLike = process.env,
  from: Date = new Date(),
): Date {
  const hours = Number(env.MONERO_PENDING_TTL_HOURS ?? DEFAULT_MONERO_PENDING_TTL_HOURS);
  const safeHours = Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_MONERO_PENDING_TTL_HOURS;
  return new Date(from.getTime() + safeHours * 60 * 60 * 1000);
}
