import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getServerSession } from "next-auth";
import { authOptions } from "./auth";
import { validateApiKey } from "./api-key-auth";

/**
 * Content-rating access rules (operator policy, enforced server-side).
 *
 * READ policy — the 18+ gate exists so anonymous adults can browse without an
 * account, so only `unsafe` stays behind a session:
 *
 *   safe     → readable by anyone, including anonymous visitors
 *   sketchy  → readable by anyone, including anonymous visitors
 *              (no session, no API key, no age cookie required — the content
 *              must stay crawlable/indexable)
 *   unsafe   → readable by a session or a valid API key only
 *
 * The 18+ dialog is still shown to anonymous visitors, but it is a blocking
 * *client-side* age confirmation, not an access gate for reads.
 *
 * WRITE policy — unchanged and governed separately from the read matrix:
 *
 *   safe     → open (f0ck is an anonymous imageboard)
 *   sketchy  → session, full-scope API key, or an anonymous visitor who passed
 *              the 18+ age gate (cookie `f0ck_age_ok=1`)
 *   unsafe   → session or full-scope API key only
 *
 * Every other mutating endpoint still requires a session or a full-scope API
 * key (see WRITE_AUTH_MESSAGE), independent of the rating.
 *
 * `readableRatings()` / `canReadRating()` are the single source of truth for
 * the read matrix, `writableRatings()` / `canWriteRating()` for the write
 * matrix — routes and pages must never hardcode a rating list of their own.
 * The read gate is fail-closed: a request that *asks for* content it may not
 * read is answered with 401 and a clear, actionable message, never with a
 * silently filtered/empty payload.
 */

export const CONTENT_RATINGS = ["safe", "sketchy", "unsafe"] as const;
export type ContentRating = (typeof CONTENT_RATINGS)[number];

/**
 * Ratings that carry the 18+ flag ("restricted"). They gate WRITES (upload /
 * comment need a session, full-scope key or the age cookie); for reads only
 * "unsafe" of this set is still session-only — see readableRatings().
 */
export const RESTRICTED_RATINGS: readonly string[] = ["sketchy", "unsafe"];

export const DEFAULT_CONTENT_RATING: ContentRating = "safe";

/**
 * Cookie set by the 18+ age gate (AgeVerificationBanner). Kept in sync with the
 * client component by name/value — the banner writes it, the server reads it.
 */
export const AGE_VERIFICATION_COOKIE = "f0ck_age_ok";
export const AGE_VERIFICATION_COOKIE_VALUE = "1";

/** Ratings an anonymous visitor may read (no cookie, no session, no key). */
const ANONYMOUS_READABLE_RATINGS: readonly ContentRating[] = [
  "safe",
  "sketchy",
];

/** Ratings an anonymous visitor may write after confirming they are 18+. */
const AGE_VERIFIED_ANONYMOUS_RATINGS: readonly ContentRating[] = [
  "safe",
  "sketchy",
];

/** Ratings an anonymous visitor without the age cookie may write. */
const UNVERIFIED_ANONYMOUS_RATINGS: readonly ContentRating[] = ["safe"];

/** Message shown when an anonymous visitor requests restricted content. */
export const RESTRICTED_VIEW_MESSAGE =
  "Sign in to view sketchy or unsafe content";

/** Message shown when an anonymous visitor tries to publish restricted content. */
export const RESTRICTED_UPLOAD_MESSAGE =
  "Sign in to upload sketchy or unsafe content";

export function isContentRating(value: unknown): value is ContentRating {
  return (
    typeof value === "string" &&
    (CONTENT_RATINGS as readonly string[]).includes(value)
  );
}

/** Normalizes unknown input (undefined/null/garbage) into "safe". */
export function normalizeContentRating(value: unknown): ContentRating {
  return isContentRating(value) ? value : DEFAULT_CONTENT_RATING;
}

/**
 * true when the rating is one of the 18+ ratings ("sketchy"/"unsafe"). Used by
 * the write gates and the client badges — reads are governed by
 * `readableRatings()` / `canReadRating()`, where "sketchy" is public.
 */
export function isRestrictedRating(value: unknown): boolean {
  return typeof value === "string" && RESTRICTED_RATINGS.includes(value);
}

/** Keeps only the valid, restricted entries of a raw rating list. */
export function restrictedRatingsIn(values: readonly unknown[]): string[] {
  return values.filter(
    (v): v is string => typeof v === "string" && isRestrictedRating(v),
  );
}

/** Keeps only the valid entries of a raw rating list (order preserved). */
export function validRatingsIn(values: readonly unknown[]): ContentRating[] {
  return values.filter(isContentRating);
}

export type AuthSource = "session" | "api-key" | "none";

export interface ContentAccessIdentity {
  authenticated: boolean;
  userId: string | null;
  role: string | null;
  /** How the caller proved identity — "none" means anonymous. */
  source: AuthSource;
  /**
   * True when the caller carries the 18+ age-gate cookie. This no longer
   * widens reads (sketchy is public — see readableRatings), it only matters
   * for writes: an anonymous visitor with this cookie may publish/comment on
   * "sketchy" (see writableRatings). `unsafe` stays session-only either way.
   */
  ageVerified: boolean;
  /** Only present for api-key auth: the key's scope (read/full). */
  apiKeyScope?: "read" | "full";
  /**
   * Raw session identity when the caller authenticated with a session cookie
   * (carries `username`, which some routes need for privacy bypass checks).
   */
  sessionUser?: {
    id: string;
    username?: string;
    role?: string;
  } | null;
}

export interface ResolveAccessOptions {
  /**
   * Which API-key scopes are acceptable for this endpoint.
   * - read endpoints (default): "read" + "full"
   * - write endpoints: pass ["full"] so read-only keys cannot mutate
   */
  allowApiKeyScopes?: Array<"read" | "full">;
}

/**
 * Ratings this identity may write — the one place the write matrix lives.
 * Unchanged by the read-policy change: publishing or commenting on sketchy
 * still requires the 18+ verification, unsafe still requires a session.
 *
 *   session / API key        → safe + sketchy + unsafe
 *   anonymous + age cookie   → safe + sketchy
 *   anonymous (no cookie)    → safe
 */
export function writableRatings(
  identity: ContentAccessIdentity,
): ContentRating[] {
  if (identity.source === "session" || identity.source === "api-key") {
    return [...CONTENT_RATINGS];
  }
  return identity.ageVerified
    ? [...AGE_VERIFIED_ANONYMOUS_RATINGS]
    : [...UNVERIFIED_ANONYMOUS_RATINGS];
}

/**
 * true when `identity` may write a single rating. Same fail-safe normalization
 * as `canReadRating`: an unset/unknown rating is treated as "safe".
 */
export function canWriteRating(
  identity: ContentAccessIdentity,
  rating: unknown,
): boolean {
  const normalized = normalizeContentRating(rating);
  return writableRatings(identity).includes(normalized);
}

/**
 * Ratings this identity may read — the one place the read matrix lives.
 *
 *   session / API key        → safe + sketchy + unsafe
 *   anonymous                → safe + sketchy (age cookie irrelevant)
 *
 * `sketchy` is intentionally public: the 18+ gate is a blocking client-side
 * dialog for humans, not an access gate, so crawlers and anonymous adults can
 * read and index that content. Only `unsafe` stays behind a session/API key.
 */
export function readableRatings(
  identity: ContentAccessIdentity,
): ContentRating[] {
  if (identity.source === "session" || identity.source === "api-key") {
    return [...CONTENT_RATINGS];
  }
  return [...ANONYMOUS_READABLE_RATINGS];
}

/**
 * true when `identity` may read a single rating.
 *
 * Unknown/unset ratings normalize to "safe" (fail-safe: legacy posts without a
 * rating are public instead of disappearing), which keeps this a drop-in
 * replacement for `!isRestrictedRating(rating)` checks.
 */
export function canReadRating(
  identity: ContentAccessIdentity,
  rating: unknown,
): boolean {
  const normalized = normalizeContentRating(rating);
  return readableRatings(identity).includes(normalized);
}

/**
 * Mongo filter for a set of readable ratings.
 *
 * One rating is emitted as the plain value ("safe"), several as `$in` — both
 * forms are equivalent in Mongo, and the plain form keeps existing query
 * assertions and log output readable.
 */
export function ratingsQueryFilter(
  ratings: readonly ContentRating[],
): ContentRating | { $in: ContentRating[] } {
  if (ratings.length === 1) return ratings[0];
  return { $in: [...ratings] };
}

const AGE_COOKIE_PATTERN = new RegExp(
  `(?:^|;\\s*)${AGE_VERIFICATION_COOKIE}=${AGE_VERIFICATION_COOKIE_VALUE}(?:;|$)`,
);

/**
 * Reads the 18+ age-gate cookie. Works for both call styles:
 *
 *   - a `Request`/`NextRequest` (route handlers) → its `cookie` header
 *   - a server component (no request object) → `cookies()` from next/headers
 *
 * Both paths are handled here so call sites never duplicate the logic.
 */
async function readAgeVerification(request?: Request): Promise<boolean> {
  try {
    const cookieHeader = request?.headers.get("cookie");
    if (cookieHeader && AGE_COOKIE_PATTERN.test(cookieHeader)) return true;
  } catch (error) {
    console.warn("Could not read the age cookie header:", error);
  }

  try {
    const store = await cookies();
    return store.get(AGE_VERIFICATION_COOKIE)?.value === AGE_VERIFICATION_COOKIE_VALUE;
  } catch (error) {
    // Expected outside a request scope (unit tests, scripts, build time): an
    // absent cookie store simply means "not age verified".
    if (process.env.NODE_ENV !== "test") {
      console.warn("Could not read the age cookie from the cookie store:", error);
    }
    return false;
  }
}

/**
 * Resolves the caller identity for a request.
 *
 * Accepted credentials (in order):
 *   1. NextAuth session cookie
 *   2. `X-API-Key` header (premium API keys, hashed lookup + tier rate limit)
 *
 * Independently of that, the 18+ age-gate cookie is read for anonymous
 * callers — it no longer widens reads (sketchy is public), only the write
 * matrix. `request` is optional: server components call this without a request
 * and the cookie is read through `cookies()`.
 */
export async function resolveContentAccess(
  request?: Request,
  options: ResolveAccessOptions = {},
): Promise<ContentAccessIdentity> {
  const allowedScopes = options.allowApiKeyScopes ?? ["read", "full"];
  const ageVerified = await readAgeVerification(request);

  const anonymousIdentity: ContentAccessIdentity = {
    authenticated: false,
    userId: null,
    role: null,
    source: "none",
    ageVerified,
  };

  try {
    const session = await getServerSession(authOptions);
    if (session?.user?.id) {
      return {
        authenticated: true,
        userId: session.user.id,
        role: (session.user as { role?: string }).role ?? null,
        source: "session",
        ageVerified,
        sessionUser: {
          id: session.user.id,
          username: session.user.username,
          role: (session.user as { role?: string }).role,
        },
      };
    }
  } catch (error) {
    console.warn("Session lookup failed while resolving content access:", error);
  }

  // API key fallback. Validation performs a hashed lookup, expiry check and a
  // per-tier rate limit, and never logs the key itself.
  try {
    const apiKeyHeader = request?.headers.get("x-api-key");
    if (!apiKeyHeader) return anonymousIdentity;

    const keyResult = await validateApiKey(request as never);
    if (!keyResult.authenticated || !keyResult.userId) return anonymousIdentity;

    const scope = keyResult.scope === "read" ? "read" : "full";
    if (!allowedScopes.includes(scope)) {
      return { ...anonymousIdentity, apiKeyScope: scope };
    }

    return {
      authenticated: true,
      userId: keyResult.userId,
      role: keyResult.role ?? null,
      source: "api-key",
      ageVerified,
      apiKeyScope: scope,
    };
  } catch (error) {
    console.warn("API key validation failed while resolving content access:", error);
    return anonymousIdentity;
  }
}

/** 401 response for a request that wants to read restricted content. */
export function restrictedContentResponse(
  message: string = RESTRICTED_VIEW_MESSAGE,
  rating?: string,
): NextResponse {
  return NextResponse.json(
    {
      error: message,
      code: "AUTH_REQUIRED_FOR_RESTRICTED_CONTENT",
      ...(rating ? { rating } : {}),
    },
    { status: 401 },
  );
}

/** 401 response for a request that wants to publish restricted content. */
export function restrictedUploadResponse(
  message: string = RESTRICTED_UPLOAD_MESSAGE,
  rating?: string,
): NextResponse {
  return NextResponse.json(
    {
      error: message,
      code: "AUTH_REQUIRED_FOR_RESTRICTED_CONTENT",
      ...(rating ? { rating } : {}),
    },
    { status: 401 },
  );
}

/**
 * Operator policy for writes: **every** mutating endpoint requires a session or
 * a full-scope API key. Anonymous visitors stay read-only.
 */
export const WRITE_AUTH_MESSAGE =
  "Sign in to upload, comment or edit content";

/** 401 response for an anonymous write attempt. */
export function unauthorizedWriteResponse(
  message: string = WRITE_AUTH_MESSAGE,
): NextResponse {
  return NextResponse.json(
    { error: message, code: "AUTH_REQUIRED" },
    { status: 401 },
  );
}

/**
 * Gate for write endpoints. Returns the resolved identity, or the 401 response
 * that the caller must return. Write routes only accept "full"-scope keys.
 */
export async function requireWriteAccess(
  request: Request,
  message: string = WRITE_AUTH_MESSAGE,
): Promise<
  { identity: ContentAccessIdentity; response?: never } | { identity?: never; response: NextResponse }
> {
  const identity = await resolveContentAccess(request, {
    allowApiKeyScopes: ["full"],
  });
  if (!identity.authenticated) {
    return { response: unauthorizedWriteResponse(message) };
  }
  return { identity };
}

/**
 * Gate used by every read path that serves a single rated entity.
 * Returns `null` when access is granted, otherwise the 401 response to send.
 */
export async function guardRestrictedContent(
  request: Request,
  rating: unknown,
  message: string = RESTRICTED_VIEW_MESSAGE,
): Promise<NextResponse | null> {
  if (!isRestrictedRating(rating)) return null;
  const access = await resolveContentAccess(request);
  if (canReadRating(access, rating)) return null;
  return restrictedContentResponse(message, String(rating));
}

/**
 * Synchronous variant for read call sites that already resolved the identity.
 *
 * Delegates to `canReadRating`: safe + sketchy are readable by everyone
 * (age cookie or not), "unsafe" needs a session or API key. Unknown ratings
 * stay open (they normalize to "safe").
 */
export function guardRestrictedContentFor(
  access: ContentAccessIdentity,
  rating: unknown,
  message: string = RESTRICTED_VIEW_MESSAGE,
): NextResponse | null {
  if (!isRestrictedRating(rating)) return null;
  if (canReadRating(access, rating)) return null;
  return restrictedContentResponse(message, String(rating));
}

/**
 * Synchronous write gate for call sites that already resolved the identity.
 *
 * Deliberately NOT based on `canReadRating`: the write matrix is unchanged, so
 * publishing or commenting on "sketchy" still requires the 18+ verification
 * (session, full-scope key, or the age cookie) and "unsafe" still requires a
 * session or full-scope key — even though both are now publicly readable.
 */
export function guardRestrictedWriteFor(
  access: ContentAccessIdentity,
  rating: unknown,
  message: string = RESTRICTED_VIEW_MESSAGE,
): NextResponse | null {
  if (!isRestrictedRating(rating)) return null;
  if (canWriteRating(access, rating)) return null;
  return restrictedContentResponse(message, String(rating));
}
