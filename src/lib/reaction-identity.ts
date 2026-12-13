/**
 * Reaction identity (7.0.0 workstream F) — server-only.
 *
 * Reactions must work without an account, but a "one reaction per kind" rule
 * needs *some* stable identity. This module is the single place that decides
 * which one applies and how it is hashed:
 *
 *   1. signed in (session or API key) → `user:<id>`
 *   2. anonymous with the `f0ck_rid` cookie → a random 32-hex visitor id
 *   3. anonymous without cookies (no `Cookie` header at all — a cookie-less
 *      client, not just a first visit) → `ip + user-agent`
 *
 * Privacy rules (non-negotiable):
 * - Only a keyed, deliberately slow derivation is ever persisted:
 *   `scrypt(scope + ":" + value, salt, 32)` rendered as hex. The raw rid, IP and
 *   user-agent never reach the database, the API response or the logs.
 * - A slow KDF (scrypt), not `sha256(salt + value)`: identity material can be
 *   derived from an API key or a fingerprint, so a leaked hash must be
 *   expensive to attack offline. Results are cached per process for a few
 *   minutes because the inputs repeat on every request.
 * - `identityHash` is stable across requests, so the unique index on
 *   `(targetType, targetId, kind, identityHash)` can enforce "one per kind".
 * - The salt comes from `REACTION_IDENTITY_SALT`, derived from
 *   `NEXTAUTH_SECRET` when unset. It is never logged or returned.
 *
 * Cookie rules: httpOnly (JS cannot read or forge it), sameSite=lax (a
 * cross-site form cannot set it or ride on it for POST), path=/, 1 year. The
 * cookie is only *set* by `/api/reactions` and only when the caller did not
 * present a valid one.
 */

import crypto from "crypto";
import { resolveContentAccess } from "@/lib/content-access";
import { getClientIp } from "@/lib/client-ip";

/** Name of the anonymous visitor cookie. Kept stable — it *is* the identity. */
export const REACTION_COOKIE_NAME = "f0ck_rid";

/** Hex characters in a rid (16 random bytes). */
export const REACTION_RID_LENGTH = 32;

/** One year, in seconds. */
export const REACTION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** Optional env override for the identity salt. */
export const REACTION_IDENTITY_SALT_ENV = "REACTION_IDENTITY_SALT";

/** `Cookie` headers longer than this are ignored (never parsed unbounded). */
const MAX_COOKIE_HEADER_LENGTH = 4096;

/** User-agent is truncated before hashing; only *some* stability is needed. */
const MAX_USER_AGENT_LENGTH = 256;

const RID_PATTERN = new RegExp(`^[0-9a-f]{${REACTION_RID_LENGTH}}$`);

/**
 * What produced the identity. `user` = account, `cookie` = rid cookie,
 * `fingerprint` = cookies are unavailable.
 */
export type ReactionIdentitySource = "user" | "cookie" | "fingerprint";

export interface ReactionIdentity {
  /** The only value that is stored/compared. Never send it to a client. */
  identityHash: string;
  source: ReactionIdentitySource;
  /**
   * Fresh rid the route must set as a cookie (only for anonymous callers whose
   * request carried no valid rid yet). Never logged.
   */
  ridToSet?: string;
}

/** True for a syntactically valid rid (`f0ck_rid` value). */
export function isValidReactionRid(value: unknown): value is string {
  return typeof value === "string" && RID_PATTERN.test(value);
}

/** Mints a random 32-hex visitor id. 128 bits of entropy. */
export function createReactionRid(): string {
  return crypto.randomBytes(REACTION_RID_LENGTH / 2).toString("hex");
}

/**
 * Hash salt. `REACTION_IDENTITY_SALT` wins; otherwise it is derived from the
 * NextAuth secret so hashes stay deployment-specific without a new required
 * variable. The value is never logged.
 */
export function reactionIdentitySalt(): string {
  const explicit = process.env[REACTION_IDENTITY_SALT_ENV];
  if (explicit && explicit.trim()) return explicit.trim();

  const base =
    process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || "f0ck-reaction";
  return crypto
    .createHash("sha256")
    .update(`f0ck-reaction:v1:${base}`)
    .digest("hex");
}

/**
 * `scrypt(scope + ":" + value, salt)` as 64 hex characters — the one hashing
 * function. `scope` keeps the three identity spaces apart, so a user id can
 * never collide with a rid.
 *
 * Why scrypt and not `sha256(salt + value)`: identity material can be derived
 * from an API key or from `ip|user-agent`, so a stolen hash must be expensive
 * to attack offline. scrypt is the KDF the static analysis wants for that
 * class of input; the 32-byte output keeps the stored shape unchanged.
 *
 * The per-process cache is what makes it affordable: a visitor repeats the
 * same identity on every reaction-bar request, and a cache hit costs nothing.
 * The cache key includes the salt, so rotating the salt cannot serve a stale
 * hash. Promises are cached, not just results, so a burst of identical
 * requests runs the KDF once.
 *
 * `crypto.scrypt` (async) rather than `scryptSync`: the work happens on the
 * libuv threadpool, so a flood of distinct identities cannot block the event
 * loop for every other request.
 */
const IDENTITY_HASH_CACHE_LIMIT = 4096;
const IDENTITY_HASH_CACHE_TTL_MS = 5 * 60 * 1000;
const identityHashCache = new Map<
  string,
  { value: Promise<string>; expires: number }
>();

function scryptIdentity(password: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 32, { N: 16384, r: 8, p: 1 }, (error, derived) => {
      if (error) reject(error);
      else resolve((derived as Buffer).toString("hex"));
    });
  });
}

export function hashReactionIdentity(
  scope: ReactionIdentitySource,
  value: string,
): Promise<string> {
  const salt = reactionIdentitySalt();
  const key = `${salt}:${scope}:${value}`;
  const now = Date.now();

  const entry = identityHashCache.get(key);
  if (entry && entry.expires > now) return entry.value;
  if (entry) identityHashCache.delete(key);

  const pending = scryptIdentity(`${scope}:${value}`, salt).catch((error) => {
    identityHashCache.delete(key);
    throw error;
  });

  if (identityHashCache.size >= IDENTITY_HASH_CACHE_LIMIT) {
    const oldest = identityHashCache.keys().next();
    if (!oldest.done) identityHashCache.delete(oldest.value);
  }
  identityHashCache.set(key, {
    value: pending,
    expires: now + IDENTITY_HASH_CACHE_TTL_MS,
  });
  return pending;
}

/** Identity for a signed-in caller (`user:<id>`). */
export async function signedInReactionIdentity(
  userId: string,
): Promise<ReactionIdentity> {
  return {
    identityHash: await hashReactionIdentity("user", userId),
    source: "user",
  };
}

/** Normalizes a user-agent for the fallback hash (bounded, case-folded). */
export function normalizeUserAgent(userAgent: unknown): string {
  if (typeof userAgent !== "string") return "unknown";
  const value = userAgent.trim().toLowerCase();
  return value ? value.slice(0, MAX_USER_AGENT_LENGTH) : "unknown";
}

/**
 * Fallback identity material: `ip|user-agent`. Only ever used hashed, and only
 * when the client demonstrably does not return cookies.
 */
export function fingerprintMaterial(
  ip: string | null | undefined,
  userAgent: string | null | undefined,
): string {
  const address = typeof ip === "string" && ip.trim() ? ip.trim() : "unknown";
  return `${address}|${normalizeUserAgent(userAgent)}`;
}

/** Anonymous identity from the rid cookie, or the fingerprint fallback. */
export async function anonymousReactionIdentity(input: {
  /** Value of `f0ck_rid` from the request, if any. */
  rid?: string | null;
  /** Raw `Cookie` header (or null when the client sent none). */
  cookieHeader?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<ReactionIdentity> {
  const rid = isValidReactionRid(input.rid) ? input.rid : null;
  if (rid) {
    return {
      identityHash: await hashReactionIdentity("cookie", rid),
      source: "cookie",
    };
  }

  // No Cookie header at all: the client does not return cookies, so a freshly
  // minted rid would never come back and every click would be a new identity.
  // Hash ip+user-agent for this request instead (stable across double clicks)
  // and still hand out a rid for clients that do keep it.
  if (!input.cookieHeader) {
    return {
      identityHash: await hashReactionIdentity(
        "fingerprint",
        fingerprintMaterial(input.ip, input.userAgent),
      ),
      source: "fingerprint",
      ridToSet: createReactionRid(),
    };
  }

  // First visit with cookies enabled: mint the rid we are about to store and
  // hash *that*, so the identity stays the same as soon as the cookie lands.
  const minted = createReactionRid();
  return {
    identityHash: await hashReactionIdentity("cookie", minted),
    source: "cookie",
    ridToSet: minted,
  };
}

/** Cookie attributes for `f0ck_rid`. */
export function reactionCookieOptions(): {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: string;
  maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: REACTION_COOKIE_MAX_AGE_SECONDS,
  };
}

/** Reads `f0ck_rid` out of a raw `Cookie` header. Returns null when absent. */
export function readReactionRid(
  cookieHeader: string | null | undefined,
): string | null {
  if (typeof cookieHeader !== "string") return null;
  if (!cookieHeader || cookieHeader.length > MAX_COOKIE_HEADER_LENGTH) return null;

  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    if (name !== REACTION_COOKIE_NAME) continue;
    const value = part.slice(separator + 1).trim();
    return isValidReactionRid(value) ? value : null;
  }
  return null;
}

function readHeader(request: Request | null | undefined, name: string): string | null {
  try {
    return request?.headers?.get(name) ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolves the reaction identity for a request.
 *
 * Pass an already-resolved `access` (from `resolveContentAccess`) to avoid a
 * second session lookup in the same request; the route does exactly that.
 */
export async function resolveReactionIdentity(
  request?: Request | null,
  access?: { userId?: string | null } | null,
): Promise<ReactionIdentity> {
  const resolved =
    access ??
    (await resolveContentAccess(request ?? undefined).catch(() => null));

  if (resolved?.userId) return signedInReactionIdentity(resolved.userId);

  const cookieHeader = readHeader(request, "cookie");
  return anonymousReactionIdentity({
    rid: readReactionRid(cookieHeader),
    cookieHeader,
    ip: getClientIp(request),
    userAgent: readHeader(request, "user-agent"),
  });
}
