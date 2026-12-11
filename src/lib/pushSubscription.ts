/**
 * Web Push subscription validation + normalization.
 *
 * A push subscription arrives from the browser (`PushManager.subscribe()`)
 * as untrusted JSON. Everything in here is therefore validated and
 * normalized BEFORE it can reach the database. No I/O, no mongoose - just
 * pure functions, so the rules are unit-testable on their own.
 *
 * Shape of a browser subscription (what we persist):
 *   { endpoint, expirationTime, keys: { p256dh, auth }, userAgent?, createdAt? }
 */

/** Hard cap: one account cannot store an unbounded number of devices. */
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 5;

/** Push endpoint URLs stay well below this; the cap is abuse protection. */
export const MAX_PUSH_ENDPOINT_LENGTH = 2048;

/** Only ever used for display/debugging, so keep it short. */
export const MAX_PUSH_USER_AGENT_LENGTH = 300;

/** base64url (RFC 4648 §5) without padding - the format browsers emit. */
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * Uncompressed P-256DH public key: 65 bytes -> 87 unpadded base64url
 * characters. That is what Chrome, Firefox and Safari actually emit from
 * `PushSubscription.toJSON()`.
 */
export const P256DH_KEY_LENGTH_UNPADDED = 87;

/**
 * Legacy "padded" length (88 = 87 chars + one `=`). Browsers never send the
 * padding, but the constant is kept for backwards compatibility with older
 * callers/tests; stored subscriptions of this length are still accepted.
 */
export const P256DH_KEY_LENGTH = 88;

/** Auth secret: 16 bytes -> 22 base64url characters. */
export const AUTH_KEY_LENGTH = 22;

/** Both the real browser length (87) and the legacy padded length (88). */
const ACCEPTED_P256DH_KEY_LENGTHS: readonly number[] = [
  P256DH_KEY_LENGTH_UNPADDED,
  P256DH_KEY_LENGTH,
];

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

/** The normalized, server-side shape of one subscription. */
export interface NormalizedPushSubscription {
  endpoint: string;
  expirationTime: number | null;
  keys: PushSubscriptionKeys;
  userAgent: string;
}

/**
 * Only https endpoints are accepted. Push endpoints are always https (even
 * for a http://localhost dev origin), and refusing http closes the door on
 * storing `http://…` URLs that the server would then POST to (SSRF).
 * An endpoint is a capability URL: it is never logged in full.
 */
export function isValidPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const endpoint = value.trim();
  if (!endpoint || endpoint.length > MAX_PUSH_ENDPOINT_LENGTH) return false;

  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }
  return parsed.protocol === "https:";
}

/** Exact length + base64url alphabet check (rejects padding, whitespace, …). */
export function isValidPushKey(value: unknown, length: number): value is string {
  if (typeof value !== "string") return false;
  if (value.length !== length) return false;
  return BASE64URL_PATTERN.test(value);
}

/**
 * P-256DH key check that accepts the real browser encoding (87 chars) as
 * well as the legacy padded variant (88). Rejecting 87 was why every real
 * subscription failed validation with a 400 and could never be stored.
 */
export function isValidP256dhKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!ACCEPTED_P256DH_KEY_LENGTHS.includes(value.length)) return false;
  return BASE64URL_PATTERN.test(value);
}

/**
 * Validates one subscription. Returns `null` for anything that is not a
 * well-formed subscription - callers turn that into a 400.
 *
 * `userAgent` is supplied by the server (request header), never by the body,
 * so a client cannot forge the device label we show in the UI.
 */
export function sanitizePushSubscription(
  input: unknown,
  userAgent = "",
): NormalizedPushSubscription | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;

  const raw = input as Record<string, unknown>;
  const endpoint = typeof raw.endpoint === "string" ? raw.endpoint.trim() : "";
  if (!isValidPushEndpoint(endpoint)) return null;

  const keys =
    raw.keys && typeof raw.keys === "object" && !Array.isArray(raw.keys)
      ? (raw.keys as Record<string, unknown>)
      : null;
  if (!keys) return null;

  const p256dh = keys.p256dh;
  const auth = keys.auth;
  if (!isValidP256dhKey(p256dh)) return null;
  if (!isValidPushKey(auth, AUTH_KEY_LENGTH)) return null;

  const expiration = raw.expirationTime;

  return {
    endpoint,
    expirationTime:
      typeof expiration === "number" && Number.isFinite(expiration)
        ? expiration
        : null,
    keys: { p256dh, auth },
    userAgent: userAgent.trim().slice(0, MAX_PUSH_USER_AGENT_LENGTH),
  };
}

/** Extracts just the endpoint from a (possibly wrapped) request body. */
export function extractEndpoint(input: unknown): string | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const nested =
    raw.subscription && typeof raw.subscription === "object"
      ? (raw.subscription as Record<string, unknown>)
      : raw;
  const endpoint = nested.endpoint;
  if (!isValidPushEndpoint(endpoint)) return null;
  return endpoint.trim();
}

/**
 * Adds (or refreshes) a subscription keyed by endpoint. Re-subscribing the
 * same browser must not create a duplicate row, and the list stays capped at
 * `max` entries by dropping the oldest devices.
 */
export function upsertPushSubscription<T extends { endpoint: string }>(
  existing: T[] | null | undefined,
  incoming: T,
  max: number = MAX_PUSH_SUBSCRIPTIONS_PER_USER,
): T[] {
  const current = Array.isArray(existing)
    ? existing.filter(
        (entry): entry is T =>
          !!entry && typeof entry.endpoint === "string" && !!entry.endpoint,
      )
    : [];

  const next = current.filter((entry) => entry.endpoint !== incoming.endpoint);
  next.push(incoming);

  return next.length > max ? next.slice(next.length - max) : next;
}

/** Removes one endpoint. Returns a new array; never throws. */
export function removePushSubscription<T extends { endpoint: string }>(
  existing: T[] | null | undefined,
  endpoint: string,
): T[] {
  if (!Array.isArray(existing)) return [];
  return existing.filter((entry) => entry?.endpoint !== endpoint);
}
