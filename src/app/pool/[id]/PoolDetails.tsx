"use client";
import { useState, useEffect, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import { PoolContentRating } from "../../pools/components/PoolsPage";
import { useSession } from "next-auth/react";
import { toast } from "react-hot-toast";
import { PostLightbox } from "@/components/PostLightbox";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import {
  CalendarDays,
  Eye,
  FolderOpen,
  Globe,
  Images,
  LayoutGrid,
  List,
  Lock,
  RotateCcw,
  Trash2,
  Users,
  X,
} from "lucide-react";

interface PoolPost {
  id: string;
  title: string;
  thumbnail: string;
  imageUrl: string;
  contentRating: PoolContentRating;
  author: {
    username: string;
    avatar?: string;
  };
  createdAt: string;
}

interface PoolData {
  id: string;
  name: string;
  description: string;
  cover: string;
  contentRating: PoolContentRating;
  creator: {
    name: string;
    isPremium: boolean;
  };
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  viewCount: number;
  contributors: number;
  posts: PoolPost[];
  isPublic: boolean;
}

const RATING_BADGE: Record<PoolContentRating, string> = {
  safe: "bg-emerald-500/25 text-emerald-200 border-emerald-400/30",
  sketchy: "bg-amber-500/25 text-amber-200 border-amber-400/30",
  unsafe: "bg-rose-500/25 text-rose-200 border-rose-400/30",
};

const RATING_EDIT: Record<PoolContentRating, string> = {
  safe: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30",
  sketchy: "bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30",
  unsafe: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30",
};

export function PoolDetails({ poolId }: { poolId: string }) {
  const { data: session } = useSession();
  const [view, setView] = useState<"grid" | "list">("grid");
  const [currentPage, setCurrentPage] = useState(1);
  const [pool, setPool] = useState<PoolData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  // Site-wide content filter: pool tiles follow the same hide/blur rule as the
  // post grid, so a filtered rating never renders sharp here.
  const {
    ready: ratingsReady,
    isVisible: isRatingVisible,
    isBlurred: isRatingBlurred,
  } = useContentRatingFilter();
  const [editData, setEditData] = useState({
    name: "",
    description: "",
    isPublic: true,
    contentRating: "safe" as PoolContentRating,
  });

  const itemsPerPage = view === "grid" ? 24 : 12;
  const isOwner = session?.user?.username === pool?.creator?.name;
  const isModeratorOrAdmin = ["admin", "moderator"].includes(session?.user?.role || "");
  const canManagePool = isOwner || isModeratorOrAdmin;

  const fetchPool = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/pools/${poolId}`);
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to fetch pool");
      }

      setPool(data.pool);
      setEditData({
        name: data.pool.name,
        description: data.pool.description ?? "",
        isPublic: data.pool.isPublic !== false,
        contentRating: data.pool.contentRating,
      });
    } catch (err) {
      console.error("Error fetching pool:", err);
      setError(err instanceof Error ? err.message : "Failed to load pool");
    } finally {
      setLoading(false);
    }
  }, [poolId]);

  useEffect(() => {
    if (poolId) fetchPool();
  }, [poolId, fetchPool]);

  if (loading) {
    return (
      <div className="container mx-auto px-4 py-6 space-y-6" role="status" aria-label="Loading pool">
        <div className="rounded-2xl overflow-hidden bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 animate-pulse">
          <div className="aspect-[21/9] bg-gray-200 dark:bg-white/10" />
          <div className="p-5 space-y-2">
            <div className="h-6 bg-gray-200 dark:bg-white/10 rounded-lg w-1/3" />
            <div className="h-4 bg-gray-200 dark:bg-white/10 rounded-lg w-2/3" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="aspect-video bg-gray-200 dark:bg-white/10 rounded-xl animate-pulse" />
          ))}
        </div>
        <span className="sr-only">Loading pool…</span>
      </div>
    );
  }

  if (error || !pool) {
    return (
      <div className="container mx-auto px-4 py-6">
        <div
          className="p-8 rounded-2xl bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 text-center"
          role="alert"
        >
          <div className="w-12 h-12 mx-auto mb-3 rounded-xl bg-rose-500/10 flex items-center justify-center">
            <Images className="w-6 h-6 text-rose-400" aria-hidden="true" />
          </div>
          <h2 className="font-semibold text-gray-900 dark:text-white">
            {error || "Pool not found"}
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            The pool with ID {poolId} could not be loaded.
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button
              onClick={fetchPool}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-semibold text-sm transition-all shadow-lg shadow-purple-500/25"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Try again
            </button>
            <Link
              href="/pools"
              className="px-5 py-2.5 rounded-xl bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-300 dark:hover:bg-white/15 font-medium text-sm transition-all"
            >
              Back to pools
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const startIdx = (currentPage - 1) * itemsPerPage;
  const currentItems = pool.posts.slice(startIdx, startIdx + itemsPerPage);
  const visibleItems = currentItems.filter(
    (item) => !ratingsReady || isRatingVisible(item.contentRating),
  );
  const totalPages = Math.ceil(pool.posts.length / itemsPerPage);

  const handleUpdatePool = async () => {
    if (!editData.name.trim()) {
      toast.error("Pool name cannot be empty");
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch(`/api/pools/${poolId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...editData, name: editData.name.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Failed to update pool");
      toast.success("Pool updated");
      setIsEditing(false);
      setPool((prev) => (prev ? { ...prev, ...data.pool } : null));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to update pool");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemovePost = async (postId: string) => {
    if (!confirm("Remove this post from pool?")) return;
    try {
      const res = await fetch(`/api/pools/${poolId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId, action: "remove" }),
      });
      if (!res.ok) throw new Error("Failed to remove post");
      toast.success("Removed from pool");
      setPool((prev) =>
        prev
          ? { ...prev, posts: prev.posts.filter((p) => p.id !== postId), itemCount: prev.itemCount - 1 }
          : null,
      );
    } catch {
      toast.error("Failed to remove post");
    }
  };

  const handleSetCover = async (imageUrl: string) => {
    try {
      const res = await fetch(`/api/pools/${poolId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coverImage: imageUrl }),
      });
      if (!res.ok) throw new Error("Failed to update cover");
      toast.success("Cover updated");
      setPool((prev) => (prev ? { ...prev, cover: imageUrl } : null));
    } catch {
      toast.error("Failed to update cover");
    }
  };

  const handleDeletePool = async () => {
    if (!confirm("Delete this pool permanently?")) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/pools/${poolId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to delete pool");
      }
      toast.success("Pool deleted");
      window.location.href = "/pools";
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to delete pool");
      setIsDeleting(false);
    }
  };

  const inputClass = "w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 focus:border-purple-500/50 transition-all text-sm";

  return (
    <div className="container mx-auto px-4 py-6 space-y-6">
      {/* Cover hero */}
      <section
        aria-label={`Pool ${pool.name}`}
        className="rounded-2xl overflow-hidden bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 backdrop-blur-sm"
      >
        <div className="relative aspect-[21/9] bg-gradient-to-br from-purple-500/15 to-pink-500/15">
          {pool.cover && pool.cover !== "/images/placeholder.jpg" ? (
            <Image
              src={pool.cover}
              alt={`${pool.name} cover`}
              fill
              className="object-cover"
              priority
              unoptimized
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <Images className="w-12 h-12 text-purple-400/40" aria-hidden="true" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent pointer-events-none" />
          <div className="absolute top-3 right-3 flex gap-1.5">
            <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold uppercase tracking-wider backdrop-blur-sm border ${RATING_BADGE[pool.contentRating]}`}>
              {pool.contentRating}
            </span>
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-black/40 text-white/90 border border-white/20 backdrop-blur-sm"
              title={pool.isPublic ? "Public pool" : "Private pool"}
            >
              {pool.isPublic ? (
                <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {pool.isPublic ? "Public" : "Private"}
            </span>
          </div>
          <div className="absolute bottom-0 left-0 right-0 p-5">
            <h1 className="text-2xl font-bold text-white font-[family-name:var(--font-space-grotesk)] line-clamp-2">
              {pool.name}
            </h1>
            {pool.description && (
              <p className="text-white/80 text-sm mt-1 line-clamp-2 max-w-3xl">
                {pool.description}
              </p>
            )}
          </div>
        </div>

        {/* Meta bar */}
        <div className="p-5 flex flex-col md:flex-row md:items-center gap-4 md:justify-between">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-500 dark:text-gray-400">
            <span className="inline-flex items-center gap-1.5" title={`${pool.itemCount} items`}>
              <FolderOpen className="w-4 h-4 text-purple-400" aria-hidden="true" />
              <strong className="text-gray-900 dark:text-white font-semibold">{pool.itemCount}</strong>&nbsp;items
            </span>
            <span className="inline-flex items-center gap-1.5" title={`${pool.viewCount} views`}>
              <Eye className="w-4 h-4" aria-hidden="true" />
              <strong className="text-gray-900 dark:text-white font-semibold">{pool.viewCount.toLocaleString("en-US")}</strong>&nbsp;views
            </span>
            <span
              className="inline-flex items-center gap-1.5"
              title={pool.contributors === 1 ? "1 contributor" : `${pool.contributors} contributors`}
            >
              <Users className="w-4 h-4" aria-hidden="true" />
              <strong className="text-gray-900 dark:text-white font-semibold">{pool.contributors}</strong>
              &nbsp;contributor{pool.contributors === 1 ? "" : "s"}
            </span>
            <span className="inline-flex items-center gap-1.5" title={`Created ${new Date(pool.createdAt).toLocaleDateString("en-US")}`}>
              <CalendarDays className="w-4 h-4" aria-hidden="true" />
              {new Date(pool.createdAt).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-sm">
            <span className="text-gray-400">by</span>
            <Link
              href={`/user/${pool.creator.name.toLowerCase()}`}
              className={`font-medium hover:underline ${
                pool.creator.isPremium
                  ? "bg-gradient-to-r from-purple-400 to-pink-600 bg-clip-text text-transparent"
                  : "text-purple-600 dark:text-purple-400"
              }`}
            >
              {pool.creator.name}
            </Link>
            {pool.creator.isPremium && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-500/15 text-purple-500 dark:text-purple-300 border border-purple-500/30">
                PRO
              </span>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="px-5 pb-5 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-gray-200 dark:border-white/10 overflow-hidden" role="group" aria-label="View mode">
            <button
              onClick={() => setView("grid")}
              aria-pressed={view === "grid"}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium transition-all ${
                view === "grid"
                  ? "bg-purple-500/20 text-purple-600 dark:text-purple-300"
                  : "text-gray-500 hover:bg-purple-500/10"
              }`}
            >
              <LayoutGrid className="w-4 h-4" aria-hidden="true" />
              Grid
            </button>
            <button
              onClick={() => setView("list")}
              aria-pressed={view === "list"}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium transition-all ${
                view === "list"
                  ? "bg-purple-500/20 text-purple-600 dark:text-purple-300"
                  : "text-gray-500 hover:bg-purple-500/10"
              }`}
            >
              <List className="w-4 h-4" aria-hidden="true" />
              List
            </button>
          </div>
          {canManagePool && !isEditing && (
            <button
              onClick={() => setIsEditing(true)}
              className="px-4 py-2 rounded-xl bg-purple-500/15 text-purple-600 dark:text-purple-300 text-sm font-medium hover:bg-purple-500/25 transition-all border border-purple-500/25"
            >
              Edit pool
            </button>
          )}
          {canManagePool && (
            <button
              type="button"
              onClick={handleDeletePool}
              disabled={isDeleting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-300 text-sm font-medium hover:bg-rose-500/20 transition-all border border-rose-500/20 disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              {isDeleting ? "Deleting…" : "Delete"}
            </button>
          )}
        </div>

        {/* Edit form */}
        {isEditing && canManagePool && (
          <div className="px-5 pb-5">
            <div className="space-y-4 max-w-2xl rounded-2xl border border-gray-200/60 dark:border-white/10 bg-white/60 dark:bg-white/5 p-5">
              <div>
                <label htmlFor="edit-pool-name" className="block text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1.5">
                  Pool name
                </label>
                <input
                  id="edit-pool-name"
                  value={editData.name}
                  onChange={(e) => setEditData({ ...editData, name: e.target.value })}
                  placeholder="Pool name"
                  maxLength={100}
                  className={inputClass}
                />
                <p className="mt-1 text-xs text-gray-400 dark:text-gray-400 text-right" aria-live="polite">
                  {editData.name.length}/100
                </p>
              </div>
              <div>
                <label htmlFor="edit-pool-description" className="block text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1.5">
                  Description
                </label>
                <textarea
                  id="edit-pool-description"
                  value={editData.description}
                  onChange={(e) => setEditData({ ...editData, description: e.target.value })}
                  placeholder="Pool description"
                  rows={3}
                  maxLength={500}
                  className={`${inputClass} resize-none`}
                />
                <p className="mt-1 text-xs text-gray-400 dark:text-gray-400 text-right" aria-live="polite">
                  {editData.description.length}/500
                </p>
              </div>
              <fieldset>
                <legend className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1.5">
                  Content rating
                </legend>
                <div className="flex flex-wrap gap-2">
                  {(["safe", "sketchy", "unsafe"] as PoolContentRating[]).map((rating) => (
                    <button
                      key={rating}
                      type="button"
                      onClick={() => setEditData({ ...editData, contentRating: rating })}
                      aria-pressed={editData.contentRating === rating}
                      className={`px-4 py-2 rounded-xl text-sm font-medium transition-all ${
                        editData.contentRating === rating
                          ? RATING_EDIT[rating]
                          : "bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 border border-transparent"
                      }`}
                    >
                      {rating.charAt(0).toUpperCase() + rating.slice(1)}
                    </button>
                  ))}
                </div>
              </fieldset>
              <button
                type="button"
                onClick={() => setEditData({ ...editData, isPublic: !editData.isPublic })}
                aria-pressed={editData.isPublic}
                className={`inline-flex items-center gap-1.5 w-fit px-4 py-2 rounded-xl text-sm font-medium transition-all ${
                  editData.isPublic
                    ? "bg-purple-500/15 text-purple-600 dark:text-purple-300 border border-purple-500/25"
                    : "bg-gray-100 dark:bg-white/5 text-gray-600 dark:text-gray-400 border border-transparent"
                }`}
              >
                {editData.isPublic ? (
                  <Globe className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Lock className="w-4 h-4" aria-hidden="true" />
                )}
                {editData.isPublic ? "Public pool" : "Private pool"}
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleUpdatePool}
                  disabled={isSaving || !editData.name.trim()}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-semibold text-sm transition-all shadow-lg shadow-purple-500/25 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isSaving ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  disabled={isSaving}
                  className="px-5 py-2.5 rounded-xl bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-gray-300 hover:bg-gray-300 dark:hover:bg-white/15 font-medium text-sm transition-all disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {pool.posts.length === 0 ? (
        <div className="text-center py-16 rounded-2xl bg-white/60 dark:bg-white/5 border border-gray-200/60 dark:border-white/10">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-purple-500/10 flex items-center justify-center">
            <Images className="w-7 h-7 text-purple-400" aria-hidden="true" />
          </div>
          <h3 className="text-gray-900 dark:text-white font-semibold">No items in this pool yet</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            {canManagePool
              ? "Add posts to this pool from any post page."
              : "Check back later for new additions."}
          </p>
        </div>
      ) : (
        <>
          <div
            className={
              view === "grid"
                ? "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3"
                : "space-y-3"
            }
          >
            {visibleItems.map((item, idx) => (
              <div key={item.id} className="relative group">
                <button
                  onClick={() => setLightboxIndex(idx)}
                  aria-label={`Open ${item.title || "untitled post"}`}
                  className={
                    view === "grid"
                      ? "block aspect-video relative rounded-xl overflow-hidden cursor-pointer w-full border border-gray-200/60 dark:border-white/10 hover:border-purple-500/30 transition-all"
                      : "flex items-center gap-4 p-3 rounded-xl bg-white/60 dark:bg-white/5 hover:bg-purple-500/5 border border-gray-200/60 dark:border-white/10 transition-all w-full text-left"
                  }
                >
                  <span
                    className={
                      view === "grid"
                        ? "block w-full h-full"
                        : "block w-24 h-16 relative rounded-lg overflow-hidden flex-shrink-0"
                    }
                  >
                    <Image
                      src={item.thumbnail}
                      alt={item.title || "Pool item"}
                      width={view === "grid" ? 640 : 96}
                      height={view === "grid" ? 360 : 64}
                      className={`object-cover w-full h-full group-hover:scale-[1.03] transition-transform duration-500 ${
                        isRatingBlurred(item.contentRating) ? "blur-md" : ""
                      }`.trim()}
                      unoptimized
                    />
                  </span>
                  {view === "list" && (
                    <span className="flex-grow min-w-0 block">
                      <span className="block font-medium text-gray-900 dark:text-gray-100 text-sm truncate">
                        {item.title || "Untitled"}
                      </span>
                      <span className="block text-xs text-gray-500">
                        by {item.author?.username || "anonymous"}
                      </span>
                    </span>
                  )}
                </button>
                {canManagePool && (
                  <div className="absolute top-1 right-1 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity z-10">
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        handleSetCover(item.thumbnail);
                      }}
                      className="p-1.5 bg-black/60 backdrop-blur-sm text-white rounded-lg text-[10px] hover:bg-black/80 transition-colors"
                      title="Set as cover"
                    >
                      Cover
                    </button>
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        handleRemovePost(item.id);
                      }}
                      className="p-1.5 bg-black/60 backdrop-blur-sm text-white rounded-lg hover:bg-black/80 transition-colors"
                      title="Remove from pool"
                      aria-label={`Remove ${item.title || "post"} from pool`}
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {currentItems.length > 0 && visibleItems.length === 0 && (
            <div
              role="status"
              className="rounded-2xl border border-zinc-200 bg-white/60 p-6 text-center dark:border-zinc-800 dark:bg-zinc-900/60"
            >
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-100">
                Nothing to show with your current content filter
              </p>
              <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                These pool items have a rating you filtered out.
              </p>
              <a
                href="/settings#section-content-filters"
                className="mt-3 inline-flex rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:border-purple-500 hover:text-purple-600 dark:border-zinc-600 dark:text-zinc-300"
              >
                Content settings
              </a>
            </div>
          )}

          {totalPages > 1 && (
            <nav className="flex justify-center items-center gap-2" aria-label="Pool items pages">
              <button
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="px-4 py-2 rounded-xl bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 disabled:opacity-30 text-sm font-medium transition-all hover:bg-purple-500/10"
              >
                Previous
              </button>
              <span className="text-sm text-gray-500 px-3" aria-live="polite">
                Page {currentPage} of {totalPages}
              </span>
              <button
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                className="px-4 py-2 rounded-xl bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 disabled:opacity-30 text-sm font-medium transition-all hover:bg-purple-500/10"
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}

      {/* Lightbox */}
      {lightboxIndex !== null && visibleItems.length > 0 && (
        <PostLightbox
          posts={visibleItems.map((p) => {
            const url = p.imageUrl || p.thumbnail || "";
            const isVideo = /\.(mp4|webm|mov|avi|mkv|ogg)$/i.test(url);
            const isAnimated = /\.gif$/i.test(url);
            return {
              id: p.id,
              title: p.title || "",
              imageUrl: url,
              thumbnailUrl: p.thumbnail,
              isVideo,
              isAnimated,
              contentRating: p.contentRating,
              author: p.author ? { username: p.author.username } : undefined,
            };
          })}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </div>
  );
}
