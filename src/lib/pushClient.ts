/**
 * Browser-side Web Push helpers.
 *
 * Only ever imported from client components ("use client"): everything here
 * talks to `window`, `navigator.serviceWorker` and `Notification`. The hard
 * rules (never subscribe without the user asking, always register the push
 * service worker only after permission is granted, always store the server
 * side copy) live here so both the settings panel and the bell prompt share
 * exactly one implementation.
 *
 * Note: quiet hours are NOT implemented (TODO). The recipient's per-type
 * notification toggles are respected because push is only sent when a
 * Notification document was actually created.
 */

/**
 * One service worker for everything. It must be the SAME registration that
 * handles offline caching: two workers cannot share scope "/", a second
 * `register()` would replace the first and break either caching or push.
 * /sw.js therefore contains both the cache and the push handlers.
 */
export const PUSH_SERVICE_WORKER_URL = "/sw.js";

export type PushPermissionState = NotificationPermission | "unsupported";

export interface PushSubscribeResult {
  ok: boolean;
  /** Terminal reason when `ok` is false - only used for UI copy. */
  reason?:
    | "unsupported"
    | "ios-needs-install"
    | "unconfigured"
    | "default"
    | "denied"
    | "sw-registration-failed"
    | "subscribe-failed"
    | "server-rejected"
    | "unknown";
  subscription?: PushSubscription;
}

/** iPhone/iPad - including iPadOS, which reports a desktop Mac user agent. */
export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
  return (
    navigator.platform === "MacIntel" &&
    typeof navigator.maxTouchPoints === "number" &&
    navigator.maxTouchPoints > 1
  );
}

/** True when the page runs as an installed app (home screen / standalone). */
export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia("(display-mode: standalone)").matches) return true;
  } catch {
    // matchMedia is missing in some embedded webviews.
  }
  return (
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * iOS/Safari only exposes Web Push inside an installed home-screen web app.
 * In a normal Safari tab the permission request cannot succeed, so callers
 * must show an "Add to Home Screen" hint instead of failing silently.
 */
export function requiresIosPwaInstall(): boolean {
  return isIosDevice() && !isStandalonePwa();
}

/** Shared UI copy for the iOS install requirement. */
export const IOS_PWA_INSTALL_HINT =
  "On iPhone and iPad, browser notifications only work after f0ck is added to your Home Screen. Tap Share, choose \u201cAdd to Home Screen\u201d, then open f0ck from the icon.";

/** Feature detection: service worker + push manager + Notification API. */
export function isPushSupported(): boolean {
  if (typeof window === "undefined") return false;
  // On iOS Safari outside the installed PWA push is not usable even when the
  // APIs exist - treat it as unsupported and show the install hint instead.
  if (requiresIosPwaInstall()) return false;
  return (
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** `default` | `granted` | `denied` | `unsupported`. */
export function getPushPermission(): PushPermissionState {
  if (!isPushSupported()) return "unsupported";
  return Notification.permission;
}

/**
 * Public VAPID key the browser uses to authenticate our push service.
 * It is inlined at build time via NEXT_PUBLIC_VAPID_PUBLIC_KEY; an empty
 * value means this deployment has push switched off.
 */
export function getVapidPublicKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (typeof key !== "string") return null;
  const trimmed = key.trim();
  return trimmed.length ? trimmed : null;
}

/** Converts a base64url VAPID key into the ArrayBuffer the API wants. */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const output = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i += 1) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

// Cached registration for the origin's single service worker (/sw.js).
let pushRegistration: ServiceWorkerRegistration | null = null;

function registrationMatches(
  registration: ServiceWorkerRegistration | undefined,
): boolean {
  if (!registration) return false;
  const scriptUrl =
    registration.active?.scriptURL ||
    registration.installing?.scriptURL ||
    registration.waiting?.scriptURL ||
    "";
  if (!scriptUrl) return false;
  try {
    // Exact pathname comparison: "/push-sw.js" also ends with "/sw.js".
    return new URL(scriptUrl).pathname === PUSH_SERVICE_WORKER_URL;
  } catch {
    return false;
  }
}

/** Bounds the wait for an active worker so the enable button never hangs. */
async function waitForActiveWorker(
  timeoutMs = 10_000,
): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("service worker activation timed out")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Registers /sw.js (idempotent - SWRegistration already does this on every
 * page). MUST only happen after the user granted the notification
 * permission (that is what makes this opt-in).
 */
export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  if (pushRegistration) return pushRegistration;

  try {
    const registration = await navigator.serviceWorker.register(
      PUSH_SERVICE_WORKER_URL,
      { scope: "/" },
    );
    // Wait until it is active so pushManager is usable.
    await waitForActiveWorker();
    pushRegistration = registration;
    return registration;
  } catch (error) {
    console.warn("Push service worker registration failed:", error);
    return null;
  }
}

/**
 * Returns the push registration if this browser already has one (e.g. on a
 * page reload). Never registers anything and never asks for a permission.
 */
export async function getPushServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  if (pushRegistration) return pushRegistration;

  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    const found = registrations.find(registrationMatches);
    if (found) pushRegistration = found;
    return found ?? null;
  } catch (error) {
    console.warn("Could not read service worker registrations:", error);
    return null;
  }
}

/** The current browser's subscription, or null when not subscribed. */
export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  const registration = await getPushServiceWorkerRegistration();
  if (!registration) return null;
  try {
    return (await registration.pushManager.getSubscription()) ?? null;
  } catch (error) {
    console.warn("Could not read the push subscription:", error);
    return null;
  }
}

/**
 * Subscribes this browser and stores it server-side.
 *
 * Steps: ask for permission -> register /sw.js -> subscribe ->
 * POST /api/user/push-subscription. If the server rejects the subscription we
 * unsubscribe locally again, so the UI never claims "enabled" when the
 * backend does not know this device.
 */
export async function subscribeToPush(): Promise<PushSubscribeResult> {
  if (requiresIosPwaInstall()) {
    // iOS Safari cannot grant Web Push outside an installed home-screen app.
    return { ok: false, reason: "ios-needs-install" };
  }
  if (!isPushSupported()) {
    return { ok: false, reason: "unsupported" };
  }

  const publicKey = getVapidPublicKey();
  if (!publicKey) {
    return { ok: false, reason: "unconfigured" };
  }

  let permission: NotificationPermission;
  try {
    permission = await Notification.requestPermission();
  } catch (error) {
    return { ok: false, reason: "unknown" };
  }
  if (permission !== "granted") {
    return { ok: false, reason: permission === "denied" ? "denied" : "default" };
  }

  const registration = await registerPushServiceWorker();
  if (!registration) {
    return { ok: false, reason: "sw-registration-failed" };
  }

  let subscription: PushSubscription;
  try {
    subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        // Chrome requires userVisibleOnly = true.
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));
  } catch (error) {
    console.warn("Push subscribe failed:", error);
    return { ok: false, reason: "subscribe-failed" };
  }

  try {
    const response = await fetch("/api/user/push-subscription", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(subscription.toJSON()),
    });
    if (!response.ok) {
      throw new Error(`Server responded with ${response.status}`);
    }
  } catch (error) {
    console.error("Could not store the push subscription:", error);
    await subscription.unsubscribe().catch(() => {});
    return { ok: false, reason: "server-rejected" };
  }

  return { ok: true, subscription };
}

/**
 * Removes the subscription everywhere: unsubscribe in the browser first (so
 * the UI reflects reality immediately), then drop the stored endpoint.
 * A failing DELETE does not fail the whole operation.
 */
export async function unsubscribeFromPush(): Promise<boolean> {
  try {
    const registration = await getPushServiceWorkerRegistration();
    const subscription = registration
      ? await registration.pushManager.getSubscription()
      : null;
    if (!subscription) return true;

    const endpoint = subscription.endpoint;
    const unsubscribed = await subscription.unsubscribe();
    if (!unsubscribed) return false;

    await fetch("/api/user/push-subscription", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    }).catch((error) => {
      // Local unsubscribe already happened; the server entry expires and is
      // pruned on the next failed delivery.
      console.warn("Could not remove the stored push subscription:", error);
    });
    return true;
  } catch (error) {
    console.error("Error unsubscribing from push:", error);
    return false;
  }
}
