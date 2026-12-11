/**
 * Trustworthy client IP extraction.
 *
 * The deployment sits behind Cloudflare and a reverse proxy, so the header trust
 * order is:
 *
 *   1. `cf-connecting-ip` - written by the Cloudflare edge and overwritten on
 *      every request, so a client cannot control it.
 *   2. The LAST hop of `x-forwarded-for` - appended by our own proxy. Earlier
 *      entries are whatever the client sent and must never be trusted.
 *   3. `x-real-ip` - single-value header set by nginx-style proxies.
 *
 * Anything that does not parse as an IP is reported as `unknown` rather than
 * echoed back: an attacker must not be able to inject arbitrary or unbounded
 * strings into rate-limit keys, logs or response bodies. The returned value is
 * always a normalized IP literal, or the literal string `unknown`.
 */

/** Shared fallback used when no trustworthy IP can be derived. */
export const UNKNOWN_CLIENT_IP = "unknown";

/**
 * Hard cap on how many counters either in-memory rate limiter may track before
 * older entries are evicted. Keeps the maps from becoming a memory-exhaustion
 * vector via key flooding.
 */
export const MAX_TRACKED_RATE_LIMIT_KEYS = 10_000;

/**
 * Hard cap on rate-limit key length, applied to caller-supplied keys as well as
 * derived ones.
 */
export const MAX_RATE_LIMIT_KEY_LENGTH = 160;

/** Minimal structural type so this module stays usable with `Request`/`NextRequest`. */
export interface ClientIpRequest {
  headers: {
    get(name: string): string | null;
  };
}

const IPV4_PATTERN =
  /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

const IPV6_PATTERN = new RegExp(
  "^(?:" +
    "(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|" +
    "(?:[0-9a-fA-F]{1,4}:){1,7}:|" +
    "(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|" +
    "(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|" +
    "(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|" +
    "(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|" +
    "(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|" +
    "[0-9a-fA-F]{1,4}:(?::[0-9a-fA-F]{1,4}){1,6}|" +
    ":(?:(?::[0-9a-fA-F]{1,4}){1,7}|:)" +
    ")$",
);

function readHeader(req: ClientIpRequest, name: string): string | null {
  try {
    return req.headers?.get(name) ?? null;
  } catch {
    return null;
  }
}

/** Last non-empty hop of a comma separated `x-forwarded-for` value. */
function lastForwardedHop(value: string | null): string | null {
  if (!value) return null;
  const hops = value.split(",");
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    const candidate = hops[i]?.trim();
    if (candidate) return candidate;
  }
  return null;
}

/**
 * Normalize one header value to a canonical IP literal, or `null` when it is not
 * a usable address. Strips ports, brackets and IPv6 zone indices; lowercases
 * IPv6 so the same address cannot occupy two counters.
 */
function normalizeIp(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;

  let value = raw.trim();
  if (!value) return null;
  // Cheap bail-out for attacker-supplied junk before running any regex.
  if (value.length > 64) return null;

  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(value);
  if (bracketed) {
    value = bracketed[1].trim();
  } else {
    const ipv4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(value);
    if (ipv4WithPort) value = ipv4WithPort[1];
  }

  const zoneIndex = value.indexOf("%");
  if (zoneIndex !== -1) value = value.slice(0, zoneIndex);
  if (!value || value.length > 45) return null;

  if (IPV4_PATTERN.test(value)) return value;

  if (value.includes(".")) {
    // IPv4-mapped / embedded IPv6, e.g. `::ffff:203.0.113.7`.
    const separator = value.lastIndexOf(":");
    if (separator <= 0) return null;
    const head = value.slice(0, separator + 1);
    const tail = value.slice(separator + 1);
    if (!IPV4_PATTERN.test(tail)) return null;
    // Validate the prefix by padding it with one zero group.
    if (!IPV6_PATTERN.test(`${head}0`)) return null;
    return value.toLowerCase();
  }

  if (IPV6_PATTERN.test(value)) return value.toLowerCase();

  return null;
}

/**
 * Resolve the client IP for rate limiting.
 *
 * Returns a normalized IP literal, or `UNKNOWN_CLIENT_IP` when nothing
 * trustworthy is available. Never returns unvalidated header content.
 */
export function getClientIp(
  req: ClientIpRequest | null | undefined,
): string {
  if (!req || typeof req.headers?.get !== "function") {
    return UNKNOWN_CLIENT_IP;
  }

  const candidates = [
    readHeader(req, "cf-connecting-ip"),
    lastForwardedHop(readHeader(req, "x-forwarded-for")),
    readHeader(req, "x-real-ip"),
  ];

  for (const candidate of candidates) {
    const ip = normalizeIp(candidate);
    if (ip) return ip;
  }

  return UNKNOWN_CLIENT_IP;
}
