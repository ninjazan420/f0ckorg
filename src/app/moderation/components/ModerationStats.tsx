"use client";

import { useEffect, useState } from "react";

interface Stats {
  pendingComments: number;
  reportedPosts: number;
  reportedComments: number;
  activeUsers: number;
}

export function ModerationStats() {
  const [stats, setStats] = useState<Stats>({
    pendingComments: 0,
    reportedPosts: 0,
    reportedComments: 0,
    activeUsers: 0,
  });

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const res = await fetch(`/api/moderation/stats?_cache=${Date.now()}`);
        if (res.ok) {
          const data = await res.json();
          setStats({
            pendingComments: data.pendingComments || 0,
            reportedPosts: data.reportedPosts || 0,
            reportedComments: data.reportedComments || 0,
            activeUsers: data.activeUsers || 0,
          });
        }
      } catch {
        console.warn("Failed to fetch mod stats");
      }
    };

    fetchStats();
    const id = setInterval(fetchStats, 60000);
    return () => clearInterval(id);
  }, []);

  const items = [
    {
      label: "Pending Reports",
      value: stats.reportedPosts + stats.reportedComments,
      color: "bg-red-500/40 border-red-500/50",
    },
    {
      label: "Pending Comments",
      value: stats.pendingComments,
      color: "bg-yellow-500/40 border-yellow-500/50",
    },
    {
      label: "Active Users",
      value: stats.activeUsers,
      color: "bg-green-500/40 border-green-500/50",
    },
  ];

  return (
    <div className="grid grid-cols-3 gap-3">
      {items.map((item) => (
        <div
          key={item.label}
          className="p-3 rounded-lg bg-white/50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700/30 text-center"
        >
          <div
            className={`inline-block px-2 py-0.5 rounded text-sm font-bold text-white border ${item.color}`}
          >
            {item.value}
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
            {item.label}
          </p>
        </div>
      ))}
    </div>
  );
}
