import mongoose from "mongoose";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Blog subscriptions.
 *
 * One document per subscriber channel:
 *  - logged-in user (optionally with a Web Push endpoint for their browser)
 *  - anonymous visitor identified by e-mail address
 *
 * `active` is flipped to false on unsubscribe or when the push service
 * reports the endpoint as gone (404/410) - rows are kept so a re-subscribe
 * is an update, not a duplicate.
 */
export interface IBlogSubscriptionKeys {
  p256dh?: string;
  auth?: string;
}

export interface IBlogSubscription extends mongoose.Document {
  user: mongoose.Types.ObjectId | null;
  email?: string;
  endpoint?: string;
  keys?: IBlogSubscriptionKeys;
  createdAt: Date;
  active: boolean;
}

const blogSubscriptionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null,
  },
  email: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: 254,
  },
  endpoint: {
    type: String,
    maxlength: 2048,
  },
  keys: {
    p256dh: { type: String },
    auth: { type: String },
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  active: {
    type: Boolean,
    default: true,
  },
});

// One row per e-mail address / browser endpoint. Sparse: documents without
// the field (e.g. a user who subscribed only with a push endpoint) are not
// affected by the uniqueness constraint.
blogSubscriptionSchema.index({ email: 1 }, { unique: true, sparse: true });
blogSubscriptionSchema.index({ endpoint: 1 }, { unique: true, sparse: true });
blogSubscriptionSchema.index({ user: 1, active: 1 });
blogSubscriptionSchema.index({ active: 1 });

const BlogSubscription =
  mongoose.models.BlogSubscription ||
  mongoose.model<IBlogSubscription>("BlogSubscription", blogSubscriptionSchema);

export default BlogSubscription;

// ---------------------------------------------------------------------------
// Unsubscribe tokens
//
// A signed, expiring token lets an e-mail recipient unsubscribe without a
// session. Format: `<subscriptionId>.<expiresAtSeconds>.<hmac>`.
// ---------------------------------------------------------------------------

const UNSUBSCRIBE_TOKEN_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;

function unsubscribeTokenSecret(): string | null {
  const secret =
    process.env.BLOG_SUBSCRIPTION_SECRET || process.env.NEXTAUTH_SECRET;
  return typeof secret === "string" && secret.length > 0 ? secret : null;
}

function signUnsubscribePayload(payload: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`blog-unsubscribe:${payload}`)
    .digest("base64url");
}

/** Returns a signed token, or null when no signing secret is configured. */
export function createBlogUnsubscribeToken(
  subscriptionId: string,
  expiresAt: number = Date.now() + UNSUBSCRIBE_TOKEN_TTL_MS,
): string | null {
  const secret = unsubscribeTokenSecret();
  if (!secret || !OBJECT_ID_PATTERN.test(subscriptionId)) return null;
  const exp = Math.floor(expiresAt / 1000);
  const payload = `${subscriptionId}.${exp}`;
  return `${payload}.${signUnsubscribePayload(payload, secret)}`;
}

/** Verifies signature + expiry. Never throws. */
export function verifyBlogUnsubscribeToken(
  token: unknown,
): { subscriptionId: string; expiresAt: number } | null {
  if (typeof token !== "string" || token.length === 0 || token.length > 300) {
    return null;
  }
  const secret = unsubscribeTokenSecret();
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [subscriptionId, expRaw, signature] = parts;
  if (!OBJECT_ID_PATTERN.test(subscriptionId)) return null;

  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) return null;

  const expected = signUnsubscribePayload(`${subscriptionId}.${expRaw}`, secret);
  const givenBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    givenBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(givenBuffer, expectedBuffer)
  ) {
    return null;
  }

  return { subscriptionId, expiresAt: exp * 1000 };
}
