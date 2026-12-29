"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import {
  Loader2,
  ExternalLink,
  Flag,
  Trash2,
  CheckCircle,
  ShieldAlert,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { formatReportAge, isPastSla } from "@/lib/report-sla";
import { toast } from "sonner";

interface ReportedPost {
  id: string;
  mongoId: string;
  title: string;
  thumbnailUrl: string;
  imageUrl: string;
  author: any;
  contentRating: string;
  createdAt: string;
  meta: any;
  /** Age of the oldest report in hours (`null` when unknown). */
  ageHours?: number | null;
  /** Upload spam score (0..100) stored on the post. */
  spamScore?: number;
  spamReasons?: string[];
  reports: Array<{
    user: {
      username: string;
      name: string;
      avatar: string | null;
    };
    reason: string;
    createdAt: string;
  }>;
}

export function ReportedPosts() {
  const { data: session } = useSession();
  const [posts, setPosts] = useState<ReportedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchReportedPosts = async () => {
    try {
      setLoading(true);
      const response = await fetch(
        `/api/moderation/reported-posts?_cache=${Date.now()}`,
      );
      if (!response.ok)
        throw new Error(`Error ${response.status}: ${response.statusText}`);
      const data = await response.json();
      setPosts(data.posts || []);
    } catch (err) {
      console.error("Error fetching reported posts:", err);
      setError(
        err instanceof Error ? err.message : "Failed to load reported posts",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (
      session?.user?.role &&
      ["moderator", "admin"].includes(session.user.role)
    ) {
      fetchReportedPosts();
      const intervalId = setInterval(fetchReportedPosts, 30000);
      return () => clearInterval(intervalId);
    }
  }, [session]);

  const handleModeratePost = async (
    postId: string,
    action: "approve" | "delete" | "ignore",
  ) => {
    try {
      const response = await fetch("/api/moderation/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action:
            action === "delete"
              ? "delete"
              : action === "approve"
                ? "approve"
                : "ignore",
          targetType: "post",
          targetId: postId,
          reason: `Moderator ${action === "delete" ? "deleted" : action === "approve" ? "approved" : "ignored"} reported post`,
        }),
      });

      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || "Failed to moderate post");
      }

      setPosts(posts.filter((post) => post.mongoId !== postId));
      toast.success(
        `Post ${action === "delete" ? "deleted" : "report cleared"}`,
      );
    } catch (error) {
      console.error("Error during post moderation:", error);
      toast.error(error instanceof Error ? error.message : "Moderation failed");
    }
  };

  if (
    !session?.user?.role ||
    !["moderator", "admin"].includes(session.user.role)
  ) {
    return (
      <div className="p-6 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-900/30">
        <h2 className="text-xl font-bold text-red-800 dark:text-red-200 mb-2 flex items-center gap-2">
          <ShieldAlert className="w-6 h-6" /> Access Denied
        </h2>
        <p className="text-red-600 dark:text-red-300">
          You do not have permission to access the post moderation reports.
        </p>
      </div>
    );
  }

  if (loading && posts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-gray-500">
        <Loader2 className="h-10 w-10 animate-spin mb-4" />
        <p>Loading reported posts...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-900/30">
        <h2 className="text-xl font-bold text-red-800 dark:text-red-200 mb-2">
          Error Loading Reports
        </h2>
        <p className="text-red-600 dark:text-red-300">{error}</p>
        <button
          onClick={fetchReportedPosts}
          className="mt-4 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  if (posts.length === 0) {
    return (
      <div className="p-12 rounded-2xl bg-gray-50/50 dark:bg-gray-800/30 border border-dashed border-gray-200 dark:border-gray-700 text-center">
        <CheckCircle className="w-12 h-12 text-green-500 mx-auto mb-4 opacity-50" />
        <h2 className="text-xl font-bold text-gray-800 dark:text-gray-200 mb-2">
          Queue Empty
        </h2>
        <p className="text-gray-600 dark:text-gray-400">
          All reported posts have been reviewed. Good job!
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6">
      {posts.map((post) => (
        <div
          key={post.mongoId}
          className="group bg-white dark:bg-gray-900/50 rounded-2xl border border-red-100 dark:border-red-900/20 shadow-sm hover:shadow-md transition-all overflow-hidden"
        >
          <div className="flex flex-col md:flex-row">
            {/* Thumbnail */}
            <div className="relative w-full md:w-48 h-48 md:h-auto bg-gray-100 dark:bg-gray-800 overflow-hidden">
              <Image
                src={getImageUrlWithCacheBuster(
                  post.thumbnailUrl || post.imageUrl,
                )}
                alt={post.title}
                fill
                className="object-cover group-hover:scale-105 transition-transform duration-500"
                unoptimized
              />
              <div
                className={`absolute top-2 left-2 px-2 py-0.5 rounded text-[10px] font-bold text-white shadow-sm ${
                  post.contentRating === "unsafe"
                    ? "bg-red-600"
                    : post.contentRating === "sketchy"
                      ? "bg-yellow-600"
                      : "bg-green-600"
                }`}
              >
                {post.contentRating.toUpperCase()}
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 p-6 flex flex-col">
              <div className="flex justify-between items-start mb-4">
                <div>
                  <h3 className="text-lg font-bold text-gray-900 dark:text-white line-clamp-1 mb-1">
                    {post.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                    <span>
                      By <strong>{post.author?.username || "Anonymous"}</strong>
                    </span>
                    <span>•</span>
                    <span>{new Date(post.createdAt).toLocaleDateString()}</span>
                    <span
                      title="Age of the oldest report"
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                        isPastSla(post.ageHours)
                          ? "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/40"
                          : "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30"
                      }`}
                    >
                      report {formatReportAge(post.ageHours)}
                    </span>
                    {(post.spamScore ?? 0) > 0 && (
                      <span
                        title={
                          post.spamReasons?.length
                            ? post.spamReasons.join(" · ")
                            : "Upload spam score"
                        }
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                          (post.spamScore ?? 0) >= 60
                            ? "bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/40"
                            : (post.spamScore ?? 0) >= 25
                              ? "bg-yellow-500/15 text-yellow-700 dark:text-yellow-400 border-yellow-500/40"
                              : "bg-gray-500/10 text-gray-600 dark:text-gray-400 border-gray-500/30"
                        }`}
                      >
                        spam {post.spamScore}
                      </span>
                    )}
                  </div>
                </div>
                <Link
                  href={`/post/${post.id}`}
                  className="p-2 bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-xl hover:bg-purple-100 dark:hover:bg-purple-900/30 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
                >
                  <ExternalLink className="w-5 h-5" />
                </Link>
              </div>

              {/* Reports List */}
              <div className="flex-1 space-y-2 mb-6">
                <p className="text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-1 uppercase tracking-wider">
                  <Flag className="w-3 h-3 fill-current" /> Reports (
                  {post.reports.length})
                </p>
                <div className="space-y-2 max-h-32 overflow-y-auto pr-2 custom-scrollbar">
                  {post.reports.map((report, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-red-50/50 dark:bg-red-900/10 rounded-xl border border-red-100/50 dark:border-red-900/20 text-sm"
                    >
                      <div className="flex justify-between items-center mb-1">
                        <span className="font-bold text-gray-900 dark:text-white">
                          {report.user?.name ||
                            report.user?.username ||
                            "Anonymous"}
                        </span>
                        <span className="text-[10px] text-gray-500">
                          {new Date(report.createdAt).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-gray-700 dark:text-gray-300 italic">
                        &quot;{report.reason}&quot;
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Actions */}
              <div className="flex gap-3 mt-auto">
                <button
                  onClick={() => handleModeratePost(post.mongoId, "ignore")}
                  className="flex-1 px-4 py-2.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 font-bold rounded-xl transition-colors flex items-center justify-center gap-2"
                >
                  <CheckCircle className="w-4 h-4" /> Clear Reports
                </button>
                <button
                  onClick={() => handleModeratePost(post.mongoId, "delete")}
                  className="flex-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl shadow-lg shadow-red-600/20 transition-all flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-4 h-4" /> Delete Post
                </button>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
