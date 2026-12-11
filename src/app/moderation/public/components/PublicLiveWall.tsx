"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Loader2 } from "lucide-react";

interface ModerationLogEntry {
  id: string;
  action: string;
  targetType: string;
  reason: string;
  moderator: string;
  createdAt: string;
  targetInfo?: string;
}

// Action → styling mapping (light + dark readable)
const actionStyles: Record<string, { bg: string; border: string; text: string }> = {
  delete: { bg: "bg-red-50 dark:bg-red-500/10", border: "border-red-200 dark:border-red-400/30", text: "text-red-800 dark:text-red-200" },
  approve: { bg: "bg-green-50 dark:bg-green-500/10", border: "border-green-200 dark:border-green-400/30", text: "text-green-800 dark:text-green-200" },
  reject: { bg: "bg-orange-50 dark:bg-orange-500/10", border: "border-orange-200 dark:border-orange-400/30", text: "text-orange-800 dark:text-orange-200" },
  feature: { bg: "bg-purple-50 dark:bg-purple-500/10", border: "border-purple-200 dark:border-purple-400/30", text: "text-purple-800 dark:text-purple-200" },
  pin: { bg: "bg-blue-50 dark:bg-blue-500/10", border: "border-blue-200 dark:border-blue-400/30", text: "text-blue-800 dark:text-blue-200" },
  ban: { bg: "bg-red-100 dark:bg-red-500/15", border: "border-red-300 dark:border-red-400/40", text: "text-red-900 dark:text-red-100" },
  unban: { bg: "bg-green-100 dark:bg-green-500/15", border: "border-green-300 dark:border-green-400/40", text: "text-green-900 dark:text-green-100" },
};

const actionLabels: Record<string, string> = {
  delete: "Deleted",
  approve: "Approved",
  reject: "Rejected",
  feature: "Featured",
  pin: "Pinned",
  unban: "Unbanned",
};

function formatTime(dateString: string): string {
  try {
    return new Date(dateString).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "Unknown time";
  }
}

export default function PublicLiveWall() {
  const [entries, setEntries] = useState<ModerationLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  const fetchEntries = useCallback(async (pageNum = 1) => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      setLoading(true);
      const response = await fetch(`/api/moderation/public-activity?page=${pageNum}&limit=20`, {
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();

      if (!mountedRef.current) return;

      if (data.activities) {
        if (pageNum === 1) {
          setEntries(data.activities);
        } else {
          setEntries((prev) => [...prev, ...data.activities]);
        }
        setHasMore(data.pagination?.pages > pageNum);
      } else {
        setEntries([]);
        setHasMore(false);
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (!mountedRef.current) return;

      const message = err instanceof Error ? err.message : "Failed to load";
      setError(message);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    fetchEntries(1);

    const interval = setInterval(() => {
      if (mountedRef.current) fetchEntries(1);
    }, 30000);

    return () => {
      mountedRef.current = false;
      clearInterval(interval);
    };
  }, [fetchEntries]);

  if (loading && entries.length === 0) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-8 w-8 animate-spin text-purple-500" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 rounded-lg bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800">
        <p className="text-sm text-gray-600 dark:text-gray-400 text-center">{error}</p>
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="p-8 rounded-xl bg-white/80 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800 text-center">
        <p className="text-gray-500 dark:text-gray-400">No moderation actions recorded yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/50 backdrop-blur-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/50">
              <th className="px-4 py-3 text-left font-semibold text-gray-700 dark:text-gray-300 w-28">Action</th>
              <th className="px-4 py-3 text-left font-semibold text-gray-700 dark:text-gray-300 w-32">Time</th>
              <th className="px-4 py-3 text-left font-semibold text-gray-700 dark:text-gray-300">Details</th>
              <th className="px-4 py-3 text-left font-semibold text-gray-700 dark:text-gray-300 w-40">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {entries.map((entry) => {
              const style = actionStyles[entry.action] || {
                bg: "bg-gray-50 dark:bg-zinc-800/60",
                border: "border-gray-200 dark:border-zinc-700",
                text: "text-gray-800 dark:text-zinc-200",
              };
              const label = actionLabels[entry.action] || entry.action;

              return (
                <tr key={entry.id} className={`${style.bg} hover:bg-gray-100/60 transition-colors dark:hover:bg-zinc-800/60`}>
                  <td className="px-4 py-3">
                    <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold uppercase ${style.text}`}>
                      {label}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">
                    {formatTime(entry.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-gray-700 dark:text-gray-300">
                    <span className="font-medium">{entry.moderator}</span>
                    {entry.targetInfo && (
                      <span className="text-gray-500 dark:text-gray-400"> — {entry.targetInfo}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400 max-w-xs truncate">
                    {entry.reason || "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {hasMore && (
        <div className="text-center pt-4">
          <button
            onClick={() => {
              setPage((p) => p + 1);
              fetchEntries(page + 1);
            }}
            disabled={loading}
            className="px-4 py-2 text-sm rounded-lg bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
          >
            {loading ? "Loading..." : "Load More"}
          </button>
        </div>
      )}
    </div>
  );
}