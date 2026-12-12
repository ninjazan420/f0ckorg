"use client";

import { useEffect, useState } from "react";
import {
  formatReportAge,
  isPastSla,
  oldestOf,
} from "@/lib/report-sla";

interface SlaBucket {
  open: number;
  oldestAgeHours: number | null;
  last24h: number;
  olderThan48h: number;
}

interface Stats {
  pendingComments: number;
  reportedPosts: number;
  reportedComments: number;
  activeUsers: number;
  posts: SlaBucket;
  comments: SlaBucket;
}

const EMPTY_BUCKET: SlaBucket = {
  open: 0,
  oldestAgeHours: null,
  last24h: 0,
  olderThan48h: 0,
};

function readBucket(value: any): SlaBucket {
  if (!value || typeof value !== "object") return EMPTY_BUCKET;
  return {
    open: Number(value.open) || 0,
    oldestAgeHours:
      typeof value.oldestAgeHours === "number" ? value.oldestAgeHours : null,
    last24h: Number(value.last24h) || 0,
    olderThan48h: Number(value.olderThan48h) || 0,
  };
}

export function ModerationStats() {
  const [stats, setStats] = useState<Stats>({
    pendingComments: 0,
    reportedPosts: 0,
    reportedComments: 0,
    activeUsers: 0,
    posts: EMPTY_BUCKET,
    comments: EMPTY_BUCKET,
  });
  const [slaHours, setSlaHours] = useState<number | null>(null);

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
            posts: readBucket(data.posts),
            comments: readBucket(data.comments),
          });
          const oldest = oldestOf(
            data.posts?.oldestAgeHours,
            data.comments?.oldestAgeHours,
          );
          setSlaHours(oldest);
        }
      } catch {
        console.warn("Failed to fetch mod stats");
      }
    };

    fetchStats();
    const id = setInterval(fetchStats, 60000);
    return () => clearInterval(id);
  }, []);

  const overdue = stats.posts.olderThan48h + stats.comments.olderThan48h;
  const fresh = stats.posts.last24h + stats.comments.last24h;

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
    {
      label: "Oldest report",
      value: formatReportAge(slaHours),
      color: isPastSla(slaHours)
        ? "bg-red-500/40 border-red-500/50"
        : "bg-blue-500/40 border-blue-500/50",
      title: "Age of the oldest report waiting in either queue",
    },
    {
      label: "Reports > 48h",
      value: overdue,
      color: overdue
        ? "bg-red-500/40 border-red-500/50"
        : "bg-gray-500/30 border-gray-500/40",
      title: "Reports that missed the 48h queue target",
    },
    {
      label: "Reports last 24h",
      value: fresh,
      color: "bg-purple-500/40 border-purple-500/50",
      title: "Reports received in the last 24 hours",
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      {items.map((item) => (
        <div
          key={item.label}
          title={item.title}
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
