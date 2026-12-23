/**
 * Login lockout keys + checks used by the credentials provider.
 *
 * Two independent counters make the lockout resistant to header rotation:
 *   1. per client IP + username (trusted client IP via `getClientIp()` — never
 *      the client-controlled first `X-Forwarded-For` entry), 5 attempts / 60 s;
 *   2. per account (case-insensitive username only), 5 attempts / 15 min — an
 *      attacker rotating IPs / XFF headers still exhausts the account counter.
 *
 * A successful login clears both counters for that user/IP.
 */

import { getClientIp, type ClientIpRequest } from "@/lib/client-ip";
import { rateLimitLegacy, resetRateLimitKeys } from "@/lib/rateLimit";

export const LOGIN_IP_LIMIT = 5;
export const LOGIN_IP_WINDOW_SECONDS = 60;
export const LOGIN_ACCOUNT_LIMIT = 5;
export const LOGIN_ACCOUNT_WINDOW_SECONDS = 15 * 60;

export interface LoginRateLimitKeys {
  ip: string;
  ipKey: string;
  accountKey: string;
  usernameKey: string;
}

/** Normalizes a submitted username into a bounded lockout key fragment. */
export function normalizeLoginUsername(username: unknown): string {
  if (typeof username !== "string") return "unknown";
  const normalized = username.trim().toLowerCase().slice(0, 64);
  return normalized || "unknown";
}

/**
 * Builds rate-limit keys for one login attempt. `req` is the minimal request
 * shape accepted by `getClientIp()` (a `Headers`-like object).
 */
export function buildLoginRateLimitKeys(
  req: ClientIpRequest | null | undefined,
  username: unknown,
): LoginRateLimitKeys {
  const ip = getClientIp(req);
  const usernameKey = normalizeLoginUsername(username);
  return {
    ip,
    ipKey: `login_ip_${ip}_${usernameKey}`,
    accountKey: `login_acct_${usernameKey}`,
    usernameKey,
  };
}

/**
 * Returns a 429 response when either login counter is exhausted, else null.
 * Each call records one attempt in both counters (same semantics as the old
 * `rateLimitLegacy` call in `authorize()`).
 */
export function checkLoginRateLimit(
  req: ClientIpRequest | null | undefined,
  username: unknown,
) {
  const keys = buildLoginRateLimitKeys(req, username);
  const ipLimited = rateLimitLegacy(
    keys.ipKey,
    LOGIN_IP_LIMIT,
    LOGIN_IP_WINDOW_SECONDS,
  );
  const accountLimited = rateLimitLegacy(
    keys.accountKey,
    LOGIN_ACCOUNT_LIMIT,
    LOGIN_ACCOUNT_WINDOW_SECONDS,
  );
  return {
    keys,
    limited: Boolean(ipLimited || accountLimited),
    response: ipLimited || accountLimited,
  };
}

/** Clears both counters after a successful login. */
export function clearLoginRateLimit(
  req: ClientIpRequest | null | undefined,
  username: unknown,
): void {
  const keys = buildLoginRateLimitKeys(req, username);
  resetRateLimitKeys([keys.ipKey, keys.accountKey]);
}
