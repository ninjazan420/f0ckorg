const CACHE_NAME = "f0ck-v3";
const STATIC_ASSETS = ["/", "/favicon.ico", "/manifest.json"];
const OFFLINE_PAGE = "/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // CRITICAL: Skip ALL external requests immediately — never intercept them
  if (url.origin !== self.location.origin) {
    return; // Let browser handle external requests normally
  }

  // Skip non-GET requests
  if (request.method !== "GET") return;

  // Network-first for API calls
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const cloned = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, cloned);
            });
          }
          return response;
        })
        .catch(() => {
          return caches.match(request);
        })
    );
    return;
  }

  // Cache-first for same-origin static assets only
  if (
    url.pathname.match(/\.(woff2?|ttf|eot|otf|png|jpg|jpeg|gif|webp|svg|ico|css)$/) ||
    url.pathname.startsWith("/fonts/") ||
    url.pathname.startsWith("/images/") ||
    url.pathname.startsWith("/logos/") ||
    url.pathname.startsWith("/uploads/")
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const cloned = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, cloned);
            });
          }
          return response;
        });
      })
    );
    return;
  }

  // Network-first for HTML pages with offline fallback
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const cloned = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(request, cloned);
          });
        }
        return response;
      })
      .catch(() => {
        return caches.match(request).then((cached) => {
          return cached || caches.match(OFFLINE_PAGE);
        });
      })
  );
});

// ---------------------------------------------------------------------------
// Web Push (browser notifications)
//
// This worker owns scope "/" and is therefore the ONLY registration that can
// hold the push subscription. Push handlers live here (not in a second worker
// at the same scope, which would silently replace this one and break either
// caching or push). The payload is produced by src/lib/pushPayload.ts:
// { title, body, icon, badge, url, tag }
// ---------------------------------------------------------------------------

const NOTIFICATION_ICON = "/logos/1.png";
const NOTIFICATION_BADGE = "/logos/1.png";
const NOTIFICATION_FALLBACK_URL = "/notifications";

function safeNotificationString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isInternalNotificationUrl(value) {
  return (
    typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//")
  );
}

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
  const title = safeNotificationString(source.title) || "New notification";
  const options = {
    body: safeNotificationString(source.body) || "",
    icon: isInternalNotificationUrl(source.icon)
      ? source.icon
      : NOTIFICATION_ICON,
    badge: isInternalNotificationUrl(source.badge)
      ? source.badge
      : NOTIFICATION_BADGE,
    tag: safeNotificationString(source.tag) || undefined,
    // Only internal paths may be opened on click.
    data: {
      url: isInternalNotificationUrl(source.url)
        ? source.url
        : NOTIFICATION_FALLBACK_URL,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

/** Focuses an existing tab on the target URL, or opens a new one. */
async function openNotificationUrl(url) {
  let target;
  try {
    target = new URL(url, self.location.origin);
  } catch (error) {
    target = new URL(NOTIFICATION_FALLBACK_URL, self.location.origin);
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
 * Click on a notification: focus the site and open the target (post +
 * comment anchor, DM conversation, profile, blog post) or the notifications
 * page as a safe fallback.
 */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const url =
    event.notification.data &&
    isInternalNotificationUrl(event.notification.data.url)
      ? event.notification.data.url
      : NOTIFICATION_FALLBACK_URL;

  event.waitUntil(openNotificationUrl(url));
});
