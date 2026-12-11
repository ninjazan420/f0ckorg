"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Ban,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Unlock,
} from "lucide-react";

interface BannedUser {
  username: string;
  avatar?: string | null;
}

interface BanDetails {
  reason: string | null;
  bannedBy: string | null;
  bannedAt: string | null;
  bannedUntil: string | null;
}

interface HistoryEntry {
  action?: string;
  reason?: string | null;
  createdAt?: string | null;
  moderator?: { username?: string | null } | null;
  metadata?: {
    duration?: string | null;
    bannedUntil?: string | null;
    newUsername?: string | null;
  } | null;
}

type DetailState = BanDetails | "loading" | "unknown";

const CARD_CLASS =
  "rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/70 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-zinc-900";

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-purple-500/50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function formatUtcStamp(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getUTCDate()} ${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${pad2(
    date.getUTCHours(),
  )}:${pad2(date.getUTCMinutes())} UTC`;
}

/** "3d 4h" / "45m" */
export function formatDurationShort(milliseconds: number): string {
  const minutes = Math.max(1, Math.floor(milliseconds / 60000));
  const days = Math.floor(minutes / (60 * 24));
  const hours = Math.floor((minutes % (60 * 24)) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

export function describeRemaining(
  bannedUntil: string | null | undefined,
  now: number,
): { label: string; tone: "active" | "expired" | "permanent" } {
  if (!bannedUntil) return { label: "Permanent", tone: "permanent" };
  const end = new Date(bannedUntil).getTime();
  if (Number.isNaN(end)) return { label: "Unknown", tone: "active" };
  if (end <= now) {
    return { label: `Expired ${formatDurationShort(now - end)} ago`, tone: "expired" };
  }
  return { label: `${formatDurationShort(end - now)} left`, tone: "active" };
}

/**
 * "Banned users" view for the moderation dashboard.
 *
 * The roster comes from the public user listing (`?roles=banned`), and the
 * ban reason / moderator / end date are hydrated per row from the moderation
 * history endpoint — the only ban metadata the moderation API exposes.
 */
export function UserModerationTab() {
  const [users, setUsers] = useState<BannedUser[]>([]);
  const [details, setDetails] = useState<Record<string, DetailState>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const [unbanTarget, setUnbanTarget] = useState<string | null>(null);
  const [unbanReason, setUnbanReason] = useState("");
  const [unbanBusy, setUnbanBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Keep "3d 4h left" honest without re-rendering every second.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const response = await fetch(
          `/api/users?roles=banned&limit=50&sortBy=most_active&_cache=${Date.now()}`,
          { cache: "no-store" },
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        if (cancelled) return;
        const rows: BannedUser[] = Array.isArray(data?.users)
          ? data.users
              .filter((entry: { username?: unknown }) => !!entry?.username)
              .map((entry: { username: string; avatar?: string | null }) => ({
                username: entry.username,
                avatar: entry.avatar ?? null,
              }))
          : [];
        setUsers(rows);
        setDetails(
          Object.fromEntries(rows.map((row) => [row.username, "loading"])),
        );
      } catch (err) {
        if (cancelled) return;
        console.warn("Failed to load banned users:", err);
        setError("Could not load the banned users list.");
        setUsers([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  // Hydrate reason / moderator / expiry, four requests at a time.
  useEffect(() => {
    if (users.length === 0) return;
    let cancelled = false;
    const queue = users.map((user) => user.username);

    const worker = async () => {
      for (;;) {
        if (cancelled) return;
        const username = queue.shift();
        if (!username) return;
        try {
          const response = await fetch(
            `/api/moderation/users/${encodeURIComponent(username)}/history`,
            { cache: "no-store" },
          );
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = await response.json();
          if (cancelled) return;
          const entries: HistoryEntry[] = Array.isArray(data?.entries)
            ? data.entries
            : [];
          const banEntry = entries
            .filter((entry) => entry?.action === "ban")
            .sort(
              (a, b) =>
                new Date(b.createdAt ?? 0).getTime() -
                new Date(a.createdAt ?? 0).getTime(),
            )[0];

          const next: DetailState = banEntry
            ? {
                reason: banEntry.reason ?? null,
                bannedBy: banEntry.moderator?.username ?? null,
                bannedAt: banEntry.createdAt ?? null,
                bannedUntil: banEntry.metadata?.bannedUntil ?? null,
              }
            : "unknown";

          setDetails((prev) => ({ ...prev, [username]: next }));
        } catch (err) {
          if (cancelled) return;
          console.warn(`Failed to load ban history for ${username}:`, err);
          setDetails((prev) => ({ ...prev, [username]: "unknown" }));
        }
      }
    };

    void Promise.all(
      Array.from({ length: Math.min(4, users.length) }, () => worker()),
    );

    return () => {
      cancelled = true;
    };
  }, [users]);

  const handleUnban = useCallback(
    async (username: string) => {
      const reason = unbanReason.trim();
      if (!reason) {
        toast.error("A reason is required to unban an account.");
        return;
      }
      setUnbanBusy(true);
      try {
        const response = await fetch("/api/moderation/actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            targetType: "user",
            targetId: username,
            action: "unban",
            reason,
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(
            typeof data?.error === "string" ? data.error : "Unban failed.",
          );
        }
        toast.success(`Unbanned ${username}`);
        setUsers((prev) => prev.filter((row) => row.username !== username));
        setDetails((prev) => {
          const next = { ...prev };
          delete next[username];
          return next;
        });
        setUnbanTarget(null);
        setUnbanReason("");
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Network error occurred.";
        toast.error(message);
      } finally {
        setUnbanBusy(false);
      }
    },
    [unbanReason],
  );

  const activeCount = useMemo(
    () =>
      users.filter((user) => {
        const detail = details[user.username];
        if (!detail || detail === "loading" || detail === "unknown") return true;
        return describeRemaining(detail.bannedUntil, now).tone !== "expired";
      }).length,
    [users, details, now],
  );

  return (
    <div className="space-y-4">
      <div className={`flex flex-wrap items-center justify-between gap-3 p-5 ${CARD_CLASS}`}>
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
            <Ban className="h-4 w-4" aria-hidden="true" /> Banned accounts
          </h2>
          <p className="mt-1 text-xs text-gray-600 dark:text-zinc-400">
            {loading
              ? "Loading…"
              : `${users.length} account${users.length === 1 ? "" : "s"} with the banned role · ${activeCount} still active`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setReloadToken((token) => token + 1)}
          disabled={loading}
          aria-label="Refresh banned users"
          className={`inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white/70 px-3 py-2 text-xs font-medium text-gray-700 transition-colors hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-gray-200 dark:hover:bg-zinc-800 ${FOCUS_RING}`}
        >
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {loading && users.length === 0 && (
        <div className={`p-6 text-center text-sm text-gray-500 dark:text-zinc-400 ${CARD_CLASS}`}>
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" aria-hidden="true" />
          Loading banned accounts…
        </div>
      )}

      {!loading && !error && users.length === 0 && (
        <div className={`p-8 text-center ${CARD_CLASS}`}>
          <CheckCircle2
            className="mx-auto mb-2 h-6 w-6 text-emerald-500"
            aria-hidden="true"
          />
          <p className="text-sm font-medium text-gray-700 dark:text-zinc-200">
            Nobody is banned right now.
          </p>
          <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">
            Accounts appear here as soon as a ban is applied from a profile.
          </p>
        </div>
      )}

      <ul className="space-y-3">
        {users.map((user) => {
          const detail = details[user.username];
          const resolved =
            detail && detail !== "loading" && detail !== "unknown"
              ? detail
              : null;
          const remaining = resolved
            ? describeRemaining(resolved.bannedUntil, now)
            : null;
          const isTarget = unbanTarget === user.username;

          return (
            <li key={user.username} className={`p-4 ${CARD_CLASS}`}>
              <div className="flex flex-wrap items-start gap-3">
                <span
                  aria-hidden="true"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-200 text-sm font-bold text-gray-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  {user.username.slice(0, 1).toUpperCase()}
                </span>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/user/${encodeURIComponent(user.username)}`}
                      className={`text-sm font-semibold text-gray-800 hover:text-purple-600 hover:underline dark:text-zinc-100 dark:hover:text-purple-400 ${FOCUS_RING}`}
                    >
                      {user.username}
                    </Link>

                    {remaining && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          remaining.tone === "expired"
                            ? "bg-zinc-200 text-gray-700 dark:bg-zinc-800 dark:text-zinc-300"
                            : remaining.tone === "permanent"
                              ? "bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300"
                              : "bg-orange-100 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300"
                        }`}
                      >
                        {remaining.label}
                      </span>
                    )}

                    {detail === "loading" && (
                      <span className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-gray-400 dark:text-zinc-500">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        loading details
                      </span>
                    )}
                    {detail === "unknown" && (
                      <span className="text-[10px] uppercase tracking-wide text-gray-400 dark:text-zinc-500">
                        no ban entry found
                      </span>
                    )}
                  </div>

                  <p className="break-words text-xs text-gray-700 dark:text-zinc-300">
                    <span className="font-medium">Reason:</span>{" "}
                    {resolved?.reason ?? (
                      <span className="italic text-gray-500 dark:text-zinc-500">
                        not recorded
                      </span>
                    )}
                  </p>

                  <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                    Banned by{" "}
                    <span className="font-medium text-gray-700 dark:text-zinc-200">
                      {resolved?.bannedBy ?? "unknown"}
                    </span>
                    {resolved?.bannedUntil
                      ? ` · ends ${formatUtcStamp(resolved.bannedUntil)}`
                      : resolved
                        ? " · permanent (no end date)"
                        : ""}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setUnbanTarget(isTarget ? null : user.username);
                      setUnbanReason("");
                    }}
                    aria-expanded={isTarget}
                    className={`inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 ${FOCUS_RING}`}
                  >
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    {isTarget ? "Cancel" : "Unban"}
                  </button>
                </div>
              </div>

              {isTarget && (
                <div className="mt-3 space-y-2 rounded-xl border border-emerald-300/70 bg-emerald-50/70 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                  <label
                    htmlFor={`unban-reason-${user.username}`}
                    className="block text-[11px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300"
                  >
                    Reason for lifting the ban <span className="text-red-500">*</span>
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id={`unban-reason-${user.username}`}
                      value={unbanReason}
                      onChange={(event) => setUnbanReason(event.target.value)}
                      maxLength={500}
                      placeholder="e.g. appeal accepted, ban duration served"
                      className={INPUT_CLASS}
                    />
                    <button
                      type="button"
                      onClick={() => void handleUnban(user.username)}
                      disabled={unbanBusy || !unbanReason.trim()}
                      className={`inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`}
                    >
                      {unbanBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Confirm unban
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
