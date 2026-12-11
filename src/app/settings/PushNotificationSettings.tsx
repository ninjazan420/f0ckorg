"use client";

import { useCallback, useEffect, useState } from "react";
import {
  getCurrentPushSubscription,
  getPushPermission,
  getVapidPublicKey,
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
  type PushPermissionState,
} from "@/lib/pushClient";

const STATUS_LABEL: Record<PushPermissionState, string> = {
  default: "Not enabled yet",
  granted: "Allowed",
  denied: "Blocked",
  unsupported: "Not supported in this browser",
};

const FAILURE_MESSAGES: Record<string, string> = {
  unsupported: "This browser does not support notifications.",
  unconfigured: "Browser notifications are not configured on this server.",
  default:
    "The permission request was dismissed. You can enable notifications anytime.",
  denied:
    "Notifications are blocked for this site. Re-enable them in your browser's site settings and reload the page.",
  "sw-registration-failed":
    "The notification service could not be started. Please try again.",
  "subscribe-failed": "Your browser refused the subscription. Please try again.",
  "server-rejected": "This device could not be saved. Please try again.",
  // iOS only allows Web Push inside an installed PWA - explain instead of failing.
  "ios-needs-install":
    "On iPhone and iPad, add f0ck.org to your Home Screen first, then open it from there and enable notifications.",
  unknown: "Something went wrong. Please try again.",
};

/**
 * "Browser Notifications" block for the settings Notifications section.
 *
 * Shows the real permission state, offers opt-in/opt-out and never pretends:
 * a subscription only counts when the browser AND the backend both have it.
 */
export function PushNotificationSettings() {
  const [permission, setPermission] = useState<PushPermissionState>("default");
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const configured = !!getVapidPublicKey();
  const supported = isPushSupported();

  const refresh = useCallback(async () => {
    setPermission(getPushPermission());
    const subscription = await getCurrentPushSubscription();
    setSubscribed(!!subscription);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleEnable = async () => {
    setBusy(true);
    setError(null);
    const result = await subscribeToPush();
    setBusy(false);
    if (result.ok) {
      setPermission("granted");
      setSubscribed(true);
      return;
    }
    await refresh();
    setError(FAILURE_MESSAGES[result.reason ?? "unknown"] ?? FAILURE_MESSAGES.unknown);
  };

  const handleDisable = async () => {
    setBusy(true);
    setError(null);
    const ok = await unsubscribeFromPush();
    setBusy(false);
    if (!ok) {
      setError("This device could not be disabled. Please try again.");
    }
    await refresh();
  };

  // Keep the block honest when the user changes the permission in the
  // browser's site settings while this page is open.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [refresh]);

  const statusTone =
    permission === "denied"
      ? "text-red-600 dark:text-red-400"
      : permission === "granted"
        ? "text-green-600 dark:text-green-400"
        : "text-gray-500 dark:text-gray-400";

  return (
    <div className="rounded-xl border border-gray-200/70 dark:border-white/10 bg-gray-50/60 dark:bg-white/5 p-4 my-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
            Browser Notifications
          </span>
          <span className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
            Get activity on this device even when f0ck is closed. Only the
            notification types enabled above are sent.
          </span>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {subscribed ? (
            <button
              type="button"
              onClick={handleDisable}
              disabled={busy}
              className="rounded-lg border border-gray-300 dark:border-white/15 px-3 py-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy ? "Please wait…" : "Disable"}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleEnable}
              disabled={busy || !supported || !configured}
              className="rounded-lg bg-purple-600 hover:bg-purple-700 px-3 py-1.5 text-xs font-medium text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy ? "Please wait…" : "Enable"}
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="text-gray-500 dark:text-gray-400">
          Permission:{" "}
          <span className={`font-medium ${statusTone}`}>
            {STATUS_LABEL[permission]}
          </span>
        </span>
        <span className="text-gray-500 dark:text-gray-400">
          This device:{" "}
          <span
            className={`font-medium ${
              subscribed
                ? "text-green-600 dark:text-green-400"
                : "text-gray-500 dark:text-gray-400"
            }`}
          >
            {subscribed ? "Enabled" : "Not enabled"}
          </span>
        </span>
      </div>

      {error && (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>
      )}
    </div>
  );
}

export default PushNotificationSettings;
