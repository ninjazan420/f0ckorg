"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import {
  IOS_PWA_INSTALL_HINT,
  getPushPermission,
  getVapidPublicKey,
  isPushSupported,
  requiresIosPwaInstall,
  subscribeToPush,
} from "@/lib/pushClient";

/** One-shot nudge: once dismissed or enabled, it never comes back. */
const DISMISS_STORAGE_KEY = "f0ck:push-permission-prompt-dismissed";

interface PushPermissionPromptProps {
  /** Hidden while the notification dropdown is open to avoid overlapping UI. */
  suppress?: boolean;
}

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_STORAGE_KEY) === "1";
  } catch {
    // Private mode without storage: the prompt simply shows again next visit.
    return false;
  }
}

/**
 * Gentle, one-time opt-in prompt attached to the notification bell.
 *
 * Visibility is derived, not stored: logged in + browser supports push +
 * notification permission still "default" + VAPID configured on the server +
 * not dismissed before. Users who already answered are never nagged again.
 */
export function PushPermissionPrompt({
  suppress = false,
}: PushPermissionPromptProps) {
  const { status } = useSession();
  const [dismissed, setDismissed] = useState(readDismissed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Browser APIs are unavailable during SSR - render nothing until mounted so
  // server HTML and the first client render always match (no hydration error).
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const iosInstallRequired = mounted && requiresIosPwaInstall();

  const canShow =
    mounted &&
    !dismissed &&
    !suppress &&
    status === "authenticated" &&
    !!getVapidPublicKey() &&
    (iosInstallRequired ||
      (isPushSupported() && getPushPermission() === "default"));

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      // Storage failures must never break the UI.
    }
  };

  const handleEnable = async () => {
    setBusy(true);
    setError(null);
    const result = await subscribeToPush();
    setBusy(false);

    if (result.ok) {
      setDismissed(true);
      return;
    }

    if (result.reason === "denied") {
      setError("Notifications are blocked in your browser settings.");
      return;
    }
    if (result.reason === "ios-needs-install") {
      setError(
        "On iPhone/iPad, add f0ck to your Home Screen first, then open it from there.",
      );
      return;
    }
    if (result.reason === "server-rejected") {
      setError("Could not save this device. Please try again.");
      return;
    }
    // "default" (prompt dismissed in the browser) or any other failure:
    // the prompt stays put so the user can try again.
    setError("Notifications stay off. You can enable them anytime in Settings.");
  };

  if (!canShow) return null;

  return (
    <div className="absolute right-0 top-full mt-2 w-72 z-50 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-gray-900 dark:text-gray-100">
          {iosInstallRequired ? "Enable notifications on iOS" : "Never miss a reply"}
        </p>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss notification prompt"
          title="Dismiss"
          className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
        >
          <svg
            viewBox="0 0 24 24"
            className="w-3.5 h-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>

      <p className="mt-1 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
        {iosInstallRequired
          ? IOS_PWA_INSTALL_HINT
          : "Turn on browser notifications to get new comments, replies and messages even when f0ck is in the background."}
      </p>

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="mt-3 flex items-center justify-end gap-2">
        {!iosInstallRequired && (
          <button
            type="button"
            onClick={dismiss}
            className="rounded-md px-2.5 py-1.5 text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
          >
            Not now
          </button>
        )}
        {iosInstallRequired ? (
          <button
            type="button"
            onClick={dismiss}
            className="rounded-md bg-purple-600 hover:bg-purple-700 px-2.5 py-1.5 text-xs font-medium text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
          >
            Got it
          </button>
        ) : (
          <button
            type="button"
            onClick={handleEnable}
            disabled={busy}
            className="rounded-md bg-purple-600 hover:bg-purple-700 px-2.5 py-1.5 text-xs font-medium text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
          >
            {busy ? "Please wait…" : "Enable"}
          </button>
        )}
      </div>
    </div>
  );
}

export default PushPermissionPrompt;
