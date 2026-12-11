"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";

/**
 * MessageButton — "Message" CTA for foreign user profiles.
 * Find-or-creates a DM conversation via POST /api/conversations and
 * navigates to /messages?c=<id>. Real states only: idle, pending,
 * error with retry. Hidden on own profile and for logged-out viewers.
 */
export function MessageButton({ username }: { username: string }) {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const viewerUsername = session?.user?.username || session?.user?.name;
  const isOwnProfile =
    !!viewerUsername &&
    viewerUsername.toLowerCase() === username.toLowerCase();
  if (status !== "authenticated" || isOwnProfile) return null;

  const openDm = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Could not open conversation");
      }
      const id: string | undefined = data?.conversation?.id;
      if (!id) throw new Error("Could not open conversation");
      router.push(`/messages?c=${encodeURIComponent(id)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open conversation");
    } finally {
      setPending(false);
    }
  };

  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        onClick={openDm}
        disabled={pending}
        aria-label={`Message ${username}`}
        className="px-4 py-1.5 rounded-full text-sm font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-purple-500 hover:text-purple-600 dark:hover:text-purple-400 transition-colors disabled:opacity-50 disabled:cursor-wait"
      >
        {pending ? "Opening…" : "✉️ Message"}
      </button>
      {error && (
        <span className="text-xs text-red-600 dark:text-red-400">
          {error}{" "}
          <button
            type="button"
            onClick={openDm}
            className="underline hover:no-underline"
          >
            Retry
          </button>
        </span>
      )}
    </span>
  );
}
