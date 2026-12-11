/**
 * f0ck - Web Push service worker (browser notifications).
 *
 * LEGACY: the app now registers /sw.js only. A second worker at scope "/"
 * replaces the first registration, so push and caching must share one
 * worker; /sw.js contains both sets of handlers. This file is kept for
 * browsers that still have it installed until /sw.js takes over on the next
 * visit.
 *
 * The push payload is produced server-side by src/lib/pushPayload.ts:
 * { title, body, icon, badge, url, tag }
 */

const NOTIFICATION_ICON = "/logos/1.png";
const NOTIFICATION_BADGE = "/logos/1.png";
const FALLBACK_URL = "/notifications";

function safeString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isInternalUrl(value) {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//")
  );
}

/**
 * Web Push event: turn the server payload into a system notification.
 * Everything shown comes from the encrypted payload - no extra fetches, so a
 * push never leaks which URL was opened to a third party.
 */
self.addEventListener("push", (event) => {
  let payload = {};

  if (event.data) {
    try {
      payload = event.data.json();
    } catch (error) {
      // Some push services deliver plain text; keep the body at least.
      try {
        payload = { body: event.data.text() };
      } catch (textError) {
        payload = {};
      }
    }
  }

  const source = payload && typeof payload === "object" ? payload : {};
  const title = safeString(source.title) || "New notification";
  const options = {
    body: safeString(source.body) || "",
    icon: isInternalUrl(source.icon) ? source.icon : NOTIFICATION_ICON,
    badge: isInternalUrl(source.badge) ? source.badge : NOTIFICATION_BADGE,
    tag: safeString(source.tag) || undefined,
    // Only internal paths may be opened on click.
    data: { url: isInternalUrl(source.url) ? source.url : FALLBACK_URL },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

/** Focuses an existing tab on the target URL, or opens a new one. */
async function openNotificationUrl(url) {
  let target;
  try {
    target = new URL(url, self.location.origin);
  } catch (error) {
    target = new URL(FALLBACK_URL, self.location.origin);
  }

  const clientList = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });

  for (const client of clientList) {
    let sameOrigin = false;
    try {
      sameOrigin = new URL(client.url).origin === target.origin;
    } catch (error) {
      sameOrigin = false;
    }
    if (!sameOrigin) continue;

    if (typeof client.focus === "function") {
      await client.focus();
    }
    if (typeof client.navigate === "function") {
      try {
        await client.navigate(target.href);
        return;
      } catch (error) {
        // Older browsers without navigate(): focusing is good enough.
      }
    }
    return;
  }

  if (typeof self.clients.openWindow === "function") {
    await self.clients.openWindow(target.href);
  }
}

/**
 * Click on a notification: focus the site and open the notification target
 * (post + comment anchor, DM thread, profile) or the notifications page.
 */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const url =
    event.notification.data && isInternalUrl(event.notification.data.url)
      ? event.notification.data.url
      : FALLBACK_URL;

  event.waitUntil(openNotificationUrl(url));
});

/**
 * The browser rotated the subscription keys (rare). We cannot rebuild the
 * subscription reliably here because the service worker does not know which
 * user the old endpoint belonged to. The client re-subscribes on the next
 * settings visit (the stored subscription is gone by then), and dead
 * endpoints are pruned server-side on the next failed delivery.
 */
self.addEventListener("pushsubscriptionchange", () => {
  console.warn(
    "[push-sw] subscription changed; the browser will re-subscribe from the settings page",
  );
});
