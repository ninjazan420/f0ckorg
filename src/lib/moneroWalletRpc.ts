/**
 * Minimal monero-wallet-rpc client for the admin payment check
 * (`GET /api/monero/check`).
 *
 * WHY THIS MODULE IS ALLOWED TO EXIST
 *
 * The Monero rail in this project is **receive only**. Confirming a ticket is a
 * human decision (admin/mod in the Moderation Dashboard → Monero tab) and this
 * module never overrides that: it only *marks* a ticket when money matching the
 * frozen amount shows up in the wallet, so staff do not have to open a block
 * explorer. Nothing here writes premium, nothing here moves funds.
 *
 * WHAT IT DELIBERATELY DOES NOT IMPLEMENT
 *
 * Any spend method. The wallet-RPC verbs that move money are never called
 * anywhere in this file: a wallet created view-only could not run them
 * anyway, and the project has no outgoing-payments feature to serve. A test
 * asserts the absence (see tests/monero-wallet-rpc.test.ts).
 *
 * `get_payments` needs a `payment_id`. This build receives on ONE static
 * standard address with no payment id (the amount identifies the payment), so
 * `get_payments` has nothing to key on and the verification query is
 * `incoming_transfers` matched on the frozen piconero amount. A match is a
 * *candidate*: several tickets can share one amount, so a human decides.
 *
 * TRANSPORT: ONE KEEP-ALIVE SOCKET AND HTTP DIGEST
 *
 * monero-wallet-rpc authenticates with HTTP digest, and epee scopes the
 * challenge nonce to the TCP connection that received it: a signed retry on a
 * different connection is rejected with 401 even though the response hash is
 * correct (verified against the real binary - same connection answers 200, a
 * fresh one does not). The global `fetch` cannot honor that, because undici
 * both refuses URLs that carry credentials and rotates its pooled connections.
 * So this module talks to the RPC over a node:http agent pinned to a single
 * keep-alive socket with `maxSockets: 1`: the 401 and the signed retry are
 * serialized on that one connection, and so is every later call. The URL's
 * credentials are parsed out and only used to sign the challenge - they never
 * appear in a request and are never logged (a config report says "present"
 * only).
 *
 * The digest math is RFC 2617 (qop=auth, the legacy no-qop form, MD5 and
 * MD5-sess) and is pinned in the tests against the RFC's published example
 * vector, so the hash itself is proven without a wallet.
 */

import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";

import {
  type EnvLike,
  piconeroToXmr,
  xmrToPiconero,
} from "./monero";

export type { EnvLike };

/** A transfer the wallet reports as incoming. */
export interface MoneroIncomingTransfer {
  txHash: string | null;
  /** Atomic units (piconero). BigInt - floats never touch money. */
  amountPiconero: bigint;
  /** Chain height the transfer was mined at; 0 when still in the pool. */
  blockHeight: number;
  confirmations: number | null;
  ticker: string;
}

/** One open ticket we are looking for in the wallet. */
export interface MoneroPaymentExpectation {
  id: string;
  xmrAmount: number;
  /** Optional user-supplied tx hash. A hash hit is unambiguous, unlike amount. */
  txHash?: string | null;
}

/** A wallet transfer that looks like the payment for a ticket. */
export interface MoneroPaymentCandidate {
  txHash: string | null;
  amountPiconero: bigint;
  amountXmr: number;
  blockHeight: number;
  confirmations: number | null;
  /** Amount equals the frozen ticket amount. */
  amountMatches: boolean;
  /** Transfer's tx hash equals the hash the user reported. */
  hashMatches: boolean;
  /** Enough confirmations to treat the money as real. */
  settled: boolean;
}

/** Reads `MONERO_WALLET_RPC_URL`. Null when the auto check is off. */
export function getMoneroWalletRpcUrl(env: EnvLike = process.env): string | null {
  const url = (env.MONERO_WALLET_RPC_URL || "").trim();
  return url ? url : null;
}

/** Presence report for logs and admin responses - never the URL itself. */
export function describeMoneroRpcConfig(env: EnvLike = process.env): {
  configured: boolean;
} {
  return { configured: getMoneroWalletRpcUrl(env) !== null };
}

/** Default confirmations a transfer needs before it counts as settled. */
export const DEFAULT_MONERO_MIN_CONFIRMATIONS = 10;

/** Default per-call wallet-RPC timeout. */
export const DEFAULT_MONERO_RPC_TIMEOUT_MS = 15000;

/** The nonce count of the single digest retry (RFC 2617 starts at 1). */
const DIGEST_NC = "00000001";

/**
 * epee scopes its digest nonce to the connection that received the challenge,
 * so every request - 401, signed retry and all later calls - has to share one
 * socket. `maxSockets: 1` guarantees it: requests queue on the single
 * keep-alive connection instead of fanning out to new ones.
 */
const RPC_AGENT = new http.Agent({
  keepAlive: true,
  maxSockets: 1,
  keepAliveMsecs: 60_000,
});

/** One HTTP round trip against the wallet RPC. */
export interface MoneroTransportRequest {
  hostname: string;
  port: number;
  path: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}

export interface MoneroTransportResponse {
  status: number
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export type MoneroTransport = (
  request: MoneroTransportRequest,
) => Promise<MoneroTransportResponse>;

/** The production transport: the single-socket keep-alive agent above. */
export const nodeHttpTransport: MoneroTransport = (request) =>
  new Promise((resolve, reject) => {
    const client = request.port === 443 ? https : http;
    const req = client.request(
      {
        host: request.hostname,
        port: request.port,
        path: request.path,
        method: "POST",
        agent: RPC_AGENT,
        headers: request.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
        res.on("error", reject);
      },
    );
    req.setTimeout(request.timeoutMs, () =>
      req.destroy(new Error(`wallet RPC timed out after ${request.timeoutMs}ms`)),
    );
    req.on("error", reject);
    req.end(request.body);
  });

interface Credentials {
  user: string;
  pass: string;
}

interface Target {
  hostname: string;
  port: number;
  path: string;
}

/** Reads user:pass out of the RPC URL, empty strings when it carries none. */
function splitCredentials(rpcUrl: string): Credentials {
  try {
    const parsed = new URL(rpcUrl);
    return {
      user: decodeURIComponent(parsed.username),
      pass: decodeURIComponent(parsed.password),
    };
  } catch {
    return { user: "", pass: "" };
  }
}

/**
 * Host, port and /json_rpc path of the URL, never its credentials: undici is
 * not involved, but a request target must not carry secrets either.
 */
function parseTarget(rpcUrl: string): Target {
  const parsed = new URL(rpcUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`unsupported RPC protocol: ${parsed.protocol}`);
  }
  return {
    hostname: parsed.hostname,
    port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)),
    path: `${parsed.pathname.replace(/\/+$/, "")}/json_rpc`,
  };
}

/** One `key=value` pair from a WWW-Authenticate header, unquoted. */
function challengeParam(challenge: string, key: string): string | null {
  const match = challenge.match(new RegExp(`${key}=(?:"([^"]*)"|([^\\s,]+))`, "i"));
  return match?.[1] ?? match?.[2] ?? null;
}

/**
 * Reads the WWW-Authenticate header out of a 401. monero sends TWO challenges
 * (MD5 and MD5-sess); a Headers object joins duplicate headers with ", ", so
 * the first `nonce=`/`realm=`/`qop=` match wins - which is the MD5 challenge,
 * exactly what the known-good clients use.
 */
function readChallenge(
  headers: Record<string, string | string[] | undefined>,
): string {
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (name.toLowerCase() !== "www-authenticate") continue;
    if (Array.isArray(value)) return value.join(", ");
    if (typeof value === "string") return value;
  }
  return "";
}

export interface DigestContext {
  user: string;
  pass: string;
  method: string;
  /** The request-uri exactly as it goes on the wire (path of the call). */
  uri: string;
  /** Client nonce; generated when omitted. */
  cnonce?: string;
  /** Nonce count; defaults to the first request. */
  nc?: string;
}

/**
 * The `Authorization` header for an HTTP digest challenge (RFC 2617, both
 * `qop=auth` and the legacy no-qop form, MD5 and MD5-sess).
 *
 * Returns null without a nonce, so a caller never retries blindly.
 */
export function buildDigestAuthorization(
  challenge: string,
  context: DigestContext,
): string | null {
  const trimmed = challenge.trim();
  if (!/^digest\b/i.test(trimmed)) return null;

  const nonce = challengeParam(trimmed, "nonce");
  if (!nonce) return null;

  const realm = challengeParam(trimmed, "realm") ?? "";
  const qop = challengeParam(trimmed, "qop");
  const opaque = challengeParam(trimmed, "opaque");
  const isSess = /^md5-sess$/i.test(challengeParam(trimmed, "algorithm") ?? "");
  const cnonce = context.cnonce ?? crypto.randomBytes(8).toString("hex");
  const nc = context.nc ?? DIGEST_NC;

  // HTTP Digest (RFC 2617/7616) as implemented by monero-wallet-rpc only
  // supports MD5/MD5-sess for the response hash. This is protocol-mandated:
  // the server sends `WWW-Authenticate: Digest` without an algorithm, which
  // defaults to MD5. It is not used to store passwords anywhere.
  const md5 = (value: string) => crypto.createHash("md5").update(value).digest("hex");

  let ha1 = md5(`${context.user}:${realm}:${context.pass}`);
  if (isSess) ha1 = md5(`${ha1}:${nonce}:${cnonce}`);
  const ha2 = md5(`${context.method}:${context.uri}`);

  const response = qop
    ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : md5(`${ha1}:${nonce}:${ha2}`);

  const fields = [
    `username="${context.user}"`,
    `realm="${realm}"`,
    `nonce="${nonce}"`,
    `uri="${context.uri}"`,
    `algorithm=${isSess ? "MD5-sess" : "MD5"}`,
    `response="${response}"`,
  ];
  if (opaque) fields.push(`opaque="${opaque}"`);
  if (qop) fields.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);

  return `Digest ${fields.join(", ")}`;
}

export class MoneroRpcError extends Error {
  readonly method: string;
  readonly status: number;

  constructor(method: string, message: string, status = 502) {
    super(message);
    this.name = "MoneroRpcError";
    this.method = method;
    this.status = status;
  }
}

export interface MoneroRpcOptions {
  /** Injectable transport; tests fake the wallet. */
  transport?: MoneroTransport;
  timeoutMs?: number;
}

/** One JSON-RPC call against monero-wallet-rpc. Never logs credentials. */
export async function moneroRpcCall<T = unknown>(
  rpcUrl: string,
  method: string,
  params: Record<string, unknown> = {},
  options: MoneroRpcOptions = {},
): Promise<T> {
  if (!rpcUrl) {
    throw new MoneroRpcError(
      method,
      "Monero wallet RPC is not configured (MONERO_WALLET_RPC_URL).",
      501,
    );
  }

  let target: Target;
  try {
    target = parseTarget(rpcUrl);
  } catch (error) {
    throw new MoneroRpcError(
      method,
      `wallet RPC ${method}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const transport = options.transport ?? nodeHttpTransport;
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && (options.timeoutMs ?? 0) > 0
      ? Number(options.timeoutMs)
      : DEFAULT_MONERO_RPC_TIMEOUT_MS;
  const body = JSON.stringify({ jsonrpc: "2.0", id: "0", method, params });

  const send = (authorization?: string): Promise<MoneroTransportResponse> =>
    transport({
      ...target,
      body,
      timeoutMs,
      headers: {
        "Content-Type": "application/json",
        accept: "application/json",
        "Content-Length": String(Buffer.byteLength(body)),
        ...(authorization ? { authorization } : {}),
      },
    });

  const { user, pass } = splitCredentials(rpcUrl);
  const hasCredentials = user.length > 0 || pass.length > 0;

  let response: MoneroTransportResponse;
  let usedDigest = false;
  try {
    response = await send();

    if (response.status === 401 && hasCredentials) {
      // The challenge nonce only lives on this connection (epee), and the
      // single-socket agent keeps the retry on it. Answer once; a second
      // failure surfaces as an error instead of a loop.
      const challenge = readChallenge(response.headers);
      const authorization = challenge
        ? buildDigestAuthorization(challenge, {
            user,
            pass,
            method: "POST",
            uri: target.path,
            cnonce: crypto.randomBytes(8).toString("hex"),
            nc: DIGEST_NC,
          })
        : null;
      if (authorization) {
        usedDigest = true;
        response = await send(authorization);
      }
    }
  } catch (error) {
    throw new MoneroRpcError(
      method,
      `wallet RPC ${method}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const parseError = (): string | null => {
    if (!response.body) return null;
    try {
      const parsed = JSON.parse(response.body) as {
        error?: { message?: string };
      };
      return parsed?.error?.message ?? null;
    } catch {
      return null;
    }
  };

  if (response.status < 200 || response.status >= 300) {
    // A non-2xx status wins even when the body is not JSON: monero answers a
    // rejected digest with an HTML error page, and "HTTP 401" says more than
    // "non-JSON response" in that case.
    const base = parseError() ?? `wallet RPC HTTP ${response.status}`;
    const hint =
      usedDigest && response.status === 401 ? " (digest credentials rejected)" : "";
    throw new MoneroRpcError(
      method,
      `wallet RPC ${method}: ${String(base + hint).slice(0, 200)}`,
    );
  }

  let payload: { result?: T; error?: { message?: string; code?: number } } = {};
  try {
    payload = response.body ? JSON.parse(response.body) : {};
  } catch {
    throw new MoneroRpcError(
      method,
      `wallet RPC returned a non-JSON response for ${method}`,
      502,
    );
  }

  if (payload.error) {
    throw new MoneroRpcError(
      method,
      `wallet RPC ${method}: ${String(payload.error.message ?? "unknown error").slice(0, 200)}`,
    );
  }
  return payload.result as T;
}

/** The wallet's current chain height (a view-only wallet answers fine). */
export async function getWalletHeight(
  rpcUrl: string,
  options: MoneroRpcOptions = {},
): Promise<number> {
  const result = await moneroRpcCall<{ height?: number }>(rpcUrl, "get_height", {}, options);
  const height = Number(result?.height ?? 0);
  return Number.isFinite(height) && height > 0 ? height : 0;
}

export interface IncomingTransfersOptions extends MoneroRpcOptions {
  /** Chain height used to compute confirmations; fetched when omitted. */
  currentHeight?: number;
}

/**
 * Every transfer the wallet has seen, with confirmation counts.
 *
 * `incoming_transfers` returns `block_height` but no confirmation count, so the
 * wallet's current height is what turns a height into confirmations. Without
 * a height a confirmation count cannot be proven, and an unprovable confirmation
 * count must never settle a payment (fail closed).
 */
export async function getIncomingTransfers(
  rpcUrl: string,
  options: IncomingTransfersOptions = {},
): Promise<{ height: number; transfers: MoneroIncomingTransfer[] }> {
  const result = await moneroRpcCall<{
    transfers?: Array<Record<string, unknown>>;
  }>(rpcUrl, "incoming_transfers", { transfer_type: "all" }, options);

  const height =
    options.currentHeight ?? (await getWalletHeight(rpcUrl, options));

  const transfers: MoneroIncomingTransfer[] = [];
  for (const raw of result?.transfers ?? []) {
    const amount = toBigInt(raw.amount);
    if (amount === null) continue;
    const blockHeight = toFiniteNumber(raw.block_height) ?? 0;
    const txHash = typeof raw.tx_hash === "string" ? raw.tx_hash : null;
    transfers.push({
      txHash,
      amountPiconero: amount,
      blockHeight,
      confirmations:
        blockHeight > 0 && height > 0 ? Math.max(0, height - blockHeight + 1) : null,
      ticker: typeof raw.ticker === "string" ? raw.ticker : "xmr",
    });
  }
  return { height, transfers };
}

export interface MatchPaymentOptions {
  /** Confirmations a transfer needs before it counts as settled. Default 10. */
  minConfirmations?: number;
}

/**
 * Finds the wallet transfer that could be the payment for one ticket.
 *
 * Amount first (that is all a static receive address offers), then the
 * user-reported tx hash as a stronger signal. Returns `null` when nothing in
 * the wallet fits.
 */
export function matchPaymentCandidate(
  expectation: MoneroPaymentExpectation,
  transfers: MoneroIncomingTransfer[],
  options: MatchPaymentOptions = {},
): MoneroPaymentCandidate | null {
  const minConfirmations = options.minConfirmations ?? 10;
  const expectedPiconero = xmrToPiconero(expectation.xmrAmount);
  if (expectedPiconero <= BigInt(0)) return null;

  const reportedHash = expectation.txHash?.trim().toLowerCase() || "";
  let amountMatch: MoneroPaymentCandidate | null = null;
  let hashMatch: MoneroPaymentCandidate | null = null;

  for (const transfer of transfers) {
    const candidate = toCandidate(
      transfer,
      expectedPiconero,
      reportedHash,
      minConfirmations,
    );
    if (candidate?.hashMatches && (hashMatch === null || betterCandidate(candidate, hashMatch))) {
      hashMatch = candidate;
      continue;
    }
    if (
      candidate?.amountMatches &&
      (amountMatch === null || betterCandidate(candidate, amountMatch))
    ) {
      amountMatch = candidate;
    }
  }

  const best = hashMatch ?? amountMatch;
  return best;
}

function betterCandidate(
  candidate: MoneroPaymentCandidate,
  current: MoneroPaymentCandidate,
): boolean {
  return (candidate.confirmations ?? 0) > (current.confirmations ?? 0);
}

function toCandidate(
  transfer: MoneroIncomingTransfer,
  expectedPiconero: bigint,
  reportedHash: string,
  minConfirmations: number,
): MoneroPaymentCandidate | null {
  const amountMatches = transfer.amountPiconero === expectedPiconero;
  const hashMatches =
    reportedHash.length > 0 &&
    (transfer.txHash ?? "").toLowerCase() === reportedHash;
  if (!amountMatches && !hashMatches) return null;
  return {
    txHash: transfer.txHash,
    amountPiconero: transfer.amountPiconero,
    amountXmr: piconeroToXmr(transfer.amountPiconero),
    blockHeight: transfer.blockHeight,
    confirmations: transfer.confirmations,
    amountMatches,
    hashMatches,
    settled: (transfer.confirmations ?? 0) >= minConfirmations,
  };
}

function toBigInt(value: unknown): bigint | null {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return BigInt(value.trim());
  return null;
}

function toFiniteNumber(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
}

/** Convenience wrapper: one call, all pending-ticket candidates. */
export async function findPaymentCandidates(
  rpcUrl: string,
  expectations: MoneroPaymentExpectation[],
  options: IncomingTransfersOptions & MatchPaymentOptions = {},
): Promise<{
  height: number;
  transfers: MoneroIncomingTransfer[];
  candidates: Record<string, MoneroPaymentCandidate | null>;
}> {
  const { height, transfers } = await getIncomingTransfers(rpcUrl, options);
  const candidates: Record<string, MoneroPaymentCandidate | null> = {};
  for (const expectation of expectations) {
    candidates[expectation.id] = matchPaymentCandidate(expectation, transfers, options);
  }
  return { height, transfers, candidates };
}

/** Reads the optional check knobs from the environment, clamping nonsense back
 * to the defaults instead of failing a route over a typo in an optional value.
 */
export function readMoneroCheckOptions(env: EnvLike): {
  minConfirmations: number;
  timeoutMs: number;
} {
  const rawConfirmations = Number(env.MONERO_MIN_CONFIRMATIONS);
  const confirmations = Number.isFinite(rawConfirmations)
    ? Math.min(100, Math.max(0, Math.trunc(rawConfirmations)))
    : DEFAULT_MONERO_MIN_CONFIRMATIONS;

  const rawTimeout = Number(env.MONERO_RPC_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.min(120_000, Math.trunc(rawTimeout))
      : DEFAULT_MONERO_RPC_TIMEOUT_MS;

  return {
    minConfirmations:
      Number.isFinite(rawConfirmations) ? confirmations : DEFAULT_MONERO_MIN_CONFIRMATIONS,
    timeoutMs,
  };
}
