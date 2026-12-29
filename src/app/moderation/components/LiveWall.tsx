"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Loader2 } from "lucide-react";

interface LiveWallProps {
  refreshInterval?: number;
}

interface LiveWallItemData {
  id: string;
  type: string;
  content?: string;
  username?: string;
  timestamp: string;
}

const typeToEmoji: Record<string, string> = {
  post: "📄",
  comment: "💬",
  user: "👤",
  report: "🚩",
};

// Action → emoji mapping for ModLog actions
const actionToEmoji: Record<string, string> = {
  approve: "✅",
  reject: "❌",
  delete: "🗑️",
  ban: "🚫",
  unban: "🔄",
  warn: "⚠️",
  disableComments: "🔒",
  enableComments: "🔓",
  rating_change: "🏷️",
  report: "🚩",
  upload: "📤",
  feature: "⭐",
  unfeature: "☆",
};

function LiveWallItem({ item }: { item: LiveWallItemData }) {
  // Map moderator field from API → display
  const username = item.username || "Unknown";
  // Map createdAt → timestamp; fall back to 'Unknown time'
  const timestamp = item.timestamp || "";

  // Prefer action→emoji, fall back to targetType→emoji, otherwise default
  const emoji = actionToEmoji[item.type] || typeToEmoji[item.type] || "📝";

  // Prefer content field, then truncate
  const content = item.content || "";
  const truncated =
    content && content.length > 100 ? content.slice(0, 100) + "..." : content;

  return (
    <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border border-gray-100 dark:border-gray-800/30">
      <div className="flex items-start gap-3">
        <span className="text-lg">{emoji}</span>
        <div className="flex-1 min-w-0">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            {item.timestamp}
          </p>
          {item.username && (
            <p className="text-sm font-medium text-gray-900 dark:text-gray-200">
              {item.username}
            </p>
          )}
          {truncated && (
            <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 line-clamp-2">
              {truncated}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function LiveWall({ refreshInterval = 10000 }: LiveWallProps) {
  const [items, setItems] = useState<LiveWallItemData[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(true);

  const fetchItems = useCallback(async () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      setLoading(true);
      setError(null);

      const response = await fetch("/api/moderation/activity", {
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();

      if (!mountedRef.current) return;

      if (data.activities && Array.isArray(data.activities)) {
        // Map API field names (moderator, createdAt) to LiveWallItem field names (username, timestamp)
        const mapped = data.activities.map((a: any) => ({
          id: a.id || a._id,
          type: a.action || a.targetType || "other",
          content: a.reason || a.content || a.title || "",
          username: a.moderator,
          timestamp: a.createdAt,
        }));
        setItems(mapped);
      } else if (Array.isArray(data)) {
        setItems(data);
      } else {
        setItems([]);
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }

      if (!mountedRef.current) return;

      const message =
        err instanceof Error ? err.message : "Failed to load live activity";
      setError(message);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    fetchItems();

    const intervalId = setInterval(fetchItems, refreshInterval);

    return () => {
      mountedRef.current = false;
      clearInterval(intervalId);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, [fetchItems, refreshInterval]);

  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
        Live Activity
      </h2>

      {error && (
        <div className="p-3 rounded-sm bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800/30">
          <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        </div>
      )}

      {loading && items.length === 0 && (
        <div className="flex justify-center p-4">
          <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
        </div>
      )}

      <div className="max-h-96 overflow-y-auto space-y-2">
        {items.length === 0 && !loading && !error ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-4">
            No activity yet
          </p>
        ) : (
          items.map((item) => <LiveWallItem key={item.id} item={item} />)
        )}
      </div>
    </div>
  );
}
