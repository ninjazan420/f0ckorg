/**
 * Web Push delivery (server side).
 *
 * Responsibilities:
 *  - read + validate the VAPID configuration from the environment
 *  - hand one payload to every subscription of a user via `web-push`
 *  - report which endpoints are dead (404/410) so the caller can prune them
 *
 * Hard rules (see AGENTS/Task):
 *  - VAPID not configured => delivery is SKIPPED with one clear console.warn.
 *    Never throws, never blocks, in-app notifications keep working.
 *  - Nothing here reads request context, so it is safe to call fire-and-forget
 *    from NotificationService.
 *  - Endpoints are capability URLs: they are never logged in full.
 */

import User from "@/models/User";
import dbConnect from "@/lib/db/mongodb";
import { buildPushPayload, type PushNotificationPayload } from "@/lib/pushPayload";
import {
  AUTH_KEY_LENGTH,
  isValidP256dhKey,
  isValidPushEndpoint,
  isValidPushKey,
} from "@/lib/pushSubscription";

export const PUSH_NOT_CONFIGURED_WARNING =
  "[push] VAPID keys are not configured (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY) - skipping web push delivery. In-app notifications are unaffected. Generate keys with: npx web-push generate-vapid-keys";

/** web-push keeps a message queued at the push service for 12h max. */
const DEFAULT_TTL_SECONDS = 12 * 60 * 60;

/** Minimal shape we need from the `web-push` module. */
type WebPushModule = typeof import("web-push");

export interface PushSendTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushDeliveryResult {
  /** Subscriptions we actually tried. */
  attempted: number;
  /** Push service accepted the message. */
  sent: number;
  /** Transient failure - kept, may be retried on the next notification. */
  failed: number;
  /** Permanently dead endpoints (404/410) - the caller should prune these. */
  invalidEndpoints: string[];
}

function readEnv(name: string): string | null {
  const value = process.env[name];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

export function getVapidPublicKey(): string | null {
  return (
    readEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY") ?? readEnv("VAPID_PUBLIC_KEY")
  );
}

export function getVapidPrivateKey(): string | null {
  return readEnv("VAPID_PRIVATE_KEY");
}

export function getVapidSubject(): string {
  return readEnv("VAPID_SUBJECT") ?? "mailto:admin@f0ck.org";
}

/**
 * True when this deployment can actually send web push. The client uses the
 * same check (absence of NEXT_PUBLIC_VAPID_PUBLIC_KEY) to hide the opt-in.
 */
export function isPushConfigured(): boolean {
  return !!(getVapidPublicKey() && getVapidPrivateKey());
}

/**
 * Loads `web-push` lazily and applies the VAPID details.
 * Returns null (and warns) when the keys are missing - delivery is skipped.
 */
async function loadWebPush(): Promise<WebPushModule | null> {
  if (!isPushConfigured()) {
    console.warn(PUSH_NOT_CONFIGURED_WARNING);
    return null;
  }

  try {
    const loaded: any = await import("web-push");
    // CJS/ESM interop: some bundlers expose the module as `default`.
    const webpush = (loaded?.default ?? loaded) as WebPushModule;
    if (typeof webpush?.sendNotification !== "function") {
      console.warn(
        "[push] web-push module did not load correctly - skipping delivery",
      );
      return null;
    }
    webpush.setVapidDetails(
      getVapidSubject(),
      getVapidPublicKey() as string,
      getVapidPrivateKey() as string,
    );
    return webpush;
  } catch (error) {
    console.warn(
      "[push] web-push could not be loaded - check that NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are a valid, matching pair - skipping delivery:",
      error,
    );
    return null;
  }
}

let warnedNotConfigured = false;

/**
 * Warns (once per process) that push is silently skipped. Once, not per
 * notification: an unconfigured deployment must stay quiet in the logs, but
 * the operator still has to see that the feature is inert.
 */
export function warnPushNotConfiguredOnce(): void {
  if (warnedNotConfigured) return;
  warnedNotConfigured = true;
  console.warn(PUSH_NOT_CONFIGURED_WARNING);
}

/** Test-only: lets a test observe the "not configured" warning again. */
export function resetPushWarningState(): void {
  warnedNotConfigured = false;
}

/** `host…last8` for logs - never the full capability URL. */
export function describeEndpoint(endpoint: string): string {
  try {
    const url = new URL(endpoint);
    const tail = endpoint.slice(-8);
    return `${url.host}…${tail}`;
  } catch {
    return "unknown-endpoint";
  }
}

/** True when a stored subscription is still usable for sending. */
export function isSendableSubscription(
  value: unknown,
): value is PushSendTarget {
  if (!value || typeof value !== "object") return false;
  const sub = value as Record<string, unknown>;
  if (!isValidPushEndpoint(sub.endpoint)) return false;
  const keys =
    sub.keys && typeof sub.keys === "object"
      ? (sub.keys as Record<string, unknown>)
      : null;
  if (!keys) return false;
  return (
    isValidP256dhKey(keys.p256dh) && isValidPushKey(keys.auth, AUTH_KEY_LENGTH)
  );
}

/**
 * Sends one payload to every subscription. Never throws: a push service that
 * is down must not break the action that triggered the notification.
 */
export async function sendPushToSubscriptions(
  subscriptions: readonly PushSendTarget[],
  payload: PushNotificationPayload,
): Promise<PushDeliveryResult> {
  const result: PushDeliveryResult = {
    attempted: 0,
    sent: 0,
    failed: 0,
    invalidEndpoints: [],
  };

  const targets = (subscriptions ?? []).filter(isSendableSubscription);
  if (targets.length === 0) return result;

  const webpush = await loadWebPush();
  if (!webpush) return result;

  const message = JSON.stringify(payload);

  for (const target of targets) {
    result.attempted += 1;
    try {
      await webpush.sendNotification(
        { endpoint: target.endpoint, keys: target.keys },
        message,
        { TTL: DEFAULT_TTL_SECONDS },
      );
      result.sent += 1;
    } catch (error) {
      result.failed += 1;
      const statusCode = (error as { statusCode?: number } | null)?.statusCode;

      // 404/410 = the subscription is gone for good (uninstalled, rotated,
      // expired). Everything else is transient - keep the subscription.
      if (statusCode === 404 || statusCode === 410) {
        result.invalidEndpoints.push(target.endpoint);
      }

      console.warn(
        `[push] delivery to ${describeEndpoint(target.endpoint)} failed (status ${statusCode ?? "unknown"}):`,
        (error as Error)?.message ?? error,
      );
    }
  }

  return result;
}

/** Loads the recipient's stored subscriptions. Returns [] on any problem. */
export async function loadPushSubscriptions(
  userId: string,
): Promise<PushSendTarget[]> {
  try {
    await dbConnect();
    const user = await User.findById(userId)
      .select("pushSubscriptions")
      .lean<{ pushSubscriptions?: unknown } | null>();

    const stored = user?.pushSubscriptions;
    if (!Array.isArray(stored)) return [];
    return stored.filter(isSendableSubscription);
  } catch (error) {
    console.warn("[push] could not load subscriptions for user:", error);
    return [];
  }
}

/** Drops dead endpoints from a user's subscription list. */
export async function prunePushEndpoints(
  userId: string,
  endpoints: readonly string[],
): Promise<void> {
  const endpointsToRemove = [...new Set(endpoints)].filter(Boolean);
  if (endpointsToRemove.length === 0) return;

  try {
    await dbConnect();
    await User.updateOne(
      { _id: userId },
      { $pull: { pushSubscriptions: { endpoint: { $in: endpointsToRemove } } } },
    );
  } catch (error) {
    console.warn("[push] could not prune dead subscriptions:", error);
  }
}

/** Shape NotificationService hands over (a saved Notification document). */
export interface PushNotificationSource {
  recipient?: unknown;
  type?: string;
  content?: string;
  relatedModel?: string;
  relatedId?: unknown;
  data?: Record<string, unknown> | null;
}

function recipientIdOf(notification: PushNotificationSource): string | null {
  const recipient = notification.recipient;
  if (typeof recipient === "string") {
    return recipient.length ? recipient : null;
  }
  const id = (recipient as { toString?: () => string } | null | undefined)
    ?.toString?.();
  return id && id.length ? id : null;
}

/**
 * Full delivery path for one notification: build payload -> load
 * subscriptions -> send -> prune dead endpoints.
 *
 * Returns null when there is nothing to do (no recipient, no subscriptions).
 * Never throws - push is best-effort and must not break the caller.
 */
export async function dispatchPushForNotification(
  notification: PushNotificationSource,
): Promise<PushDeliveryResult | null> {
  if (!isPushConfigured()) {
    // Cheap early exit: no user lookup when nothing can ever be sent. The
    // single warning keeps the operator informed without spamming the log
    // on every notification.
    warnPushNotConfiguredOnce();
    return null;
  }

  const recipientId = recipientIdOf(notification);
  if (!recipientId) return null;

  const subscriptions = await loadPushSubscriptions(recipientId);
  if (subscriptions.length === 0) return null;

  const result = await sendPushToSubscriptions(
    subscriptions,
    buildPushPayload(notification),
  );

  if (result.invalidEndpoints.length > 0) {
    await prunePushEndpoints(recipientId, result.invalidEndpoints);
  }

  return result;
}
