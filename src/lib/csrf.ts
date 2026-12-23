/**
 * Central CSRF guard for cookie-authenticated API mutations.
 *
 * The app authenticates with an ambient NextAuth session cookie (`SameSite=Lax`
 * is the only browser-side brake). Every non-GET `/api/*` request that carries
 * that session cookie must also carry an `Origin` (or, as a fallback, a
 * `Referer`) whose parsed origin matches the app's public origin or the
 * request's own host. Requests authenticated by `X-API-Key` are exempt: an API
 * key is an explicit header, not an ambient credential, so it cannot be
 * ridden by a cross-site request.
 *
 * The check fails closed: a missing/unparsable Origin on a cookie-authenticated
 * mutation is rejected with 403.
 */

import { shouldUseSecureCookies } from "@/lib/auth-cookie-policy";

export const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Session cookie names NextAuth may set (secure / insecure prefixes). */
const SESSION_COOKIE_CANDIDATES = [
  "__Secure-next-auth.session-token",
  "__Host-next-auth.session-token",
  "next-auth.session-token",
];

/** True when the raw Cookie header contains a NextAuth session cookie. */
export function hasSessionCookie(cookieHeader: string | null | undefined): boolean {
  if (!cookieHeader) return false;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const name = pair.split("=")[0]?.trim();
    if (!name) continue;
    if (
      SESSION_COOKIE_CANDIDATES.some(
        (candidate) => name === candidate || name.startsWith(`${candidate}.`),
      )
    ) {
      return true;
    }
  }
  return false;
}

export interface CsrfCheckInput {
  method: string;
  path: string;
  cookieHeader: string | null | undefined;
  apiKeyHeader: string | null | undefined;
  originHeader: string | null | undefined;
  refererHeader: string | null | undefined;
  hostHeader: string | null | undefined;
  forwardedHostHeader?: string | null | undefined;
  forwardedProtoHeader?: string | null | undefined;
  /** Additional trusted origins (public site URL, env overrides). */
  trustedOrigins?: readonly (string | null | undefined)[];
}

export interface CsrfCheckResult {
  /** False = request must be rejected with 403. */
  allowed: boolean;
  /** True when the request was actually subject to the check. */
  enforced: boolean;
}

function parseOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    // A referer carries a path; only the origin matters.
    return url.origin;
  } catch {
    return null;
  }
}

function normalizeOriginList(
  values: readonly (string | null | undefined)[],
): Set<string> {
  const origins = new Set<string>();
  for (const value of values) {
    const origin = parseOrigin(value);
    if (origin) origins.add(origin);
  }
  return origins;
}

function requestOriginFromHeaders(
  hostHeader: string | null | undefined,
  forwardedHostHeader: string | null | undefined,
  forwardedProtoHeader: string | null | undefined,
): string | null {
  const rawHost = (forwardedHostHeader || hostHeader || "").split(",")[0]?.trim();
  if (!rawHost) return null;
  // Header values can be attacker supplied in direct probes; only accept a
  // simple host[:port] form.
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)) return null;
  const protoRaw = (forwardedProtoHeader || "").split(",")[0]?.trim().toLowerCase();
  const proto = protoRaw === "http" || protoRaw === "https" ? protoRaw : "https";
  return `${proto}://${rawHost}`;
}

/**
 * Decide whether a request passes the CSRF origin policy.
 *
 * Enforcement scope: non-GET methods under `/api/`, excluding `/api/auth/*`
 * (NextAuth enforces its own double-submit CSRF token on its routes) and
 * requests carrying `X-API-Key`.
 */
export function checkCsrf(input: CsrfCheckInput): CsrfCheckResult {
  const method = (input.method || "").toUpperCase();
  if (!MUTATING_METHODS.has(method)) {
    return { allowed: true, enforced: false };
  }
  if (!input.path.startsWith("/api/")) {
    return { allowed: true, enforced: false };
  }
  // NextAuth's own endpoints implement their own CSRF protection.
  if (input.path === "/api/auth" || input.path.startsWith("/api/auth/")) {
    return { allowed: true, enforced: false };
  }
  if (!hasSessionCookie(input.cookieHeader)) {
    // No ambient session cookie → nothing a cross-site request could ride.
    // (API-key clients also land here: an explicit `X-API-Key` header is not
    // an ambient credential.)
    return { allowed: true, enforced: false };
  }
  // While a session cookie is present the browser could attach it to a
  // cross-site request, so an Origin/Referer check is mandatory even if the
  // caller also sent an X-API-Key header (header injection must not disable
  // CSRF protection for the ambient cookie).

  const sourceOrigin =
    parseOrigin(input.originHeader) ?? parseOrigin(input.refererHeader);
  if (!sourceOrigin) return { allowed: false, enforced: true };

  const allowed = normalizeOriginList([
    ...(input.trustedOrigins ?? []),
    requestOriginFromHeaders(
      input.hostHeader,
      input.forwardedHostHeader,
      input.forwardedProtoHeader,
    ),
  ]);

  return { allowed: allowed.has(sourceOrigin), enforced: true };
}

/** True when a request method can mutate state. */
export function isMutatingMethod(method: string | null | undefined): boolean {
  return MUTATING_METHODS.has((method || "").toUpperCase());
}

/** Re-exported for route-level callers that need the same secure-cookie rule. */
export { shouldUseSecureCookies };
