"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { TagModerator } from "@/app/tags/components/TagModerator";
import { TagFollowButton } from "@/components/TagFollowButton";
import { useTagBlacklist } from "@/hooks/useTagBlacklist";
import { tagTypeBadgeClass, tagTypeLabel } from "@/lib/tags-stats";

export interface TagDetailData {
  id: string;
  name: string;
  type?: string | null;
  postsCount: number;
  followersCount?: number;
  newPostsToday?: number;
  newPostsThisWeek?: number;
  /** Optional tag description or generated summary (server-provided). */
  description?: string;
}

interface TagDetailProps {
  tagName: string;
  /**
   * Tag data that was already fetched on the server. When present the first
   * paint renders real content instead of a loading skeleton, so crawlers get
   * the `<h1>`, description and counts in the SSR HTML.
   */
  initialTag?: TagDetailData | null;
}

export function TagDetail({ tagName, initialTag = null }: TagDetailProps) {
  const [tagData, setTagData] = useState<TagDetailData | null>(initialTag);
  // Only a genuine client-side load (no server data) starts in the spinner.
  const [loading, setLoading] = useState(!initialTag);

  // Personal tag blacklist ("mute list"). It lives in localStorage and on the
  // account, so the real state is only known on the client: the server render
  // and the first client render show the default, the actual value follows
  // after mount (no hydration mismatch).
  const { hiddenTags, isHidden, add, remove } = useTagBlacklist();
  const [mounted, setMounted] = useState(false);
  // Optimistic override so the button flips on click instead of waiting for
  // the list state to round-trip.
  const [optimisticHidden, setOptimisticHidden] = useState<boolean | null>(
    null,
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  // The hook's list is the source of truth again as soon as it changes.
  useEffect(() => {
    setOptimisticHidden(null);
  }, [hiddenTags]);

  useEffect(() => {
    if (!tagName) return;
    let cancelled = false;

    // Refresh live counters (followers / new posts) on top of the SSR data.
    async function fetchTagData() {
      try {
        const response = await fetch(
          `/api/tags/details?name=${encodeURIComponent(tagName)}`,
        );
        if (response.ok) {
          const data = await response.json();
          if (cancelled) return;
          setTagData((prev) =>
            prev
              ? // Keep the server-side id (tag slug) so moderation links stay valid.
                { ...prev, ...data.tag, id: prev.id }
              : data.tag,
          );
        } else {
          console.error("Error loading tag");
        }
      } catch (error) {
        console.error("Error fetching tag data:", error);
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    fetchTagData();

    return () => {
      cancelled = true;
    };
  }, [tagName]);

  if (loading) {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white/50 p-6 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50">
        <div className="animate-pulse space-y-3">
          <div className="h-7 w-48 rounded bg-zinc-200 dark:bg-zinc-800" />
          <div className="h-4 w-32 rounded bg-zinc-200 dark:bg-zinc-800" />
          <div className="h-8 w-28 rounded-full bg-zinc-200 dark:bg-zinc-800" />
        </div>
      </div>
    );
  }

  if (!tagData) {
    return (
      <div className="rounded-2xl border border-zinc-200 bg-white/50 p-6 text-center backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50">
        <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
          Tag not found
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          No tag named &quot;{decodeURIComponent(tagName).replace(/_/g, " ")}&quot; exists.
        </p>
      </div>
    );
  }

  const newPostsToday = tagData.newPostsToday ?? 0;
  const newPostsThisWeek = tagData.newPostsThisWeek ?? 0;
  const typeLabel = tagTypeLabel(tagData.type);
  const typeBadge = tagTypeBadgeClass(tagData.type);
  const hidden = optimisticHidden ?? (mounted && isHidden(tagData.name));

  const toggleHidden = () => {
    const next = !hidden;
    setOptimisticHidden(next);
    if (next) add(tagData.name);
    else remove(tagData.name);
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-zinc-200 bg-white/50 p-6 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-words text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              #{tagData.name.replace(/_/g, " ")}
            </h1>
            {typeLabel && typeBadge ? (
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${typeBadge}`}
              >
                {typeLabel}
              </span>
            ) : null}
          </div>

          {tagData.description ? (
            <p className="max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">
              {tagData.description}
            </p>
          ) : null}

          <p className="text-sm text-zinc-600 dark:text-zinc-400" aria-live="polite">
            <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
              {tagData.postsCount.toLocaleString("en-US")}
            </span>{" "}
            {tagData.postsCount === 1 ? "Post" : "Posts"}
            {(tagData.followersCount ?? 0) > 0 && (
              <>
                <span className="mx-1.5 text-zinc-300 dark:text-zinc-600">·</span>
                <span className="font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                  {(tagData.followersCount ?? 0).toLocaleString("en-US")}
                </span>{" "}
                {(tagData.followersCount ?? 0) === 1 ? "Follower" : "Followers"}
              </>
            )}
          </p>

          {/* Live counters, counted from the posts (not the cron-maintained
              Tag fields), so a tag that got posts today never shows 0. */}
          <dl className="flex flex-wrap gap-2 text-sm">
            <div className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-1.5 dark:border-green-500/25 dark:bg-green-500/10">
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-green-800 dark:text-green-300">
                Today
              </dt>
              <dd className="font-semibold tabular-nums text-green-900 dark:text-green-200">
                {newPostsToday > 0 ? `+${newPostsToday}` : "0"}
              </dd>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 dark:border-blue-500/25 dark:bg-blue-500/10">
              <dt className="text-[11px] font-semibold uppercase tracking-wider text-blue-800 dark:text-blue-300">
                Last 7 days
              </dt>
              <dd className="font-semibold tabular-nums text-blue-900 dark:text-blue-200">
                {newPostsThisWeek > 0 ? `+${newPostsThisWeek}` : "0"}
              </dd>
            </div>
          </dl>

          {/* Action row: tag follow (real favorite state) + hide + posts link */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <TagFollowButton
              tagName={tagData.name}
              followersCount={tagData.followersCount ?? 0}
            />
            <button
              type="button"
              onClick={toggleHidden}
              aria-pressed={hidden}
              title={
                hidden
                  ? `This tag is hidden: posts with it are muted for you on this device and on your account. Click to show them again.`
                  : `Hides posts with this tag for you - on this device and on your account.`
              }
              className={`inline-flex items-center justify-center gap-1.5 rounded-full border px-5 py-1.5 text-sm font-medium min-w-[120px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
                hidden
                  ? "border-purple-500/50 bg-purple-500/10 text-purple-700 hover:bg-purple-500/20 dark:text-purple-300"
                  : "border-gray-300 text-gray-700 hover:border-purple-500 hover:text-purple-600 dark:border-gray-600 dark:text-gray-300 dark:hover:text-purple-300"
              }`}
            >
              {hidden ? (
                <Eye className="h-4 w-4" aria-hidden="true" />
              ) : (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              )}
              {hidden ? "Hiding" : "Hide tag"}
            </button>
            <Link
              href={`/posts?tag=${encodeURIComponent(tagData.name)}`}
              className="text-sm text-purple-600 hover:text-purple-500 dark:text-purple-300"
            >
              View posts →
            </Link>
          </div>
        </div>
      </div>

      {/* Moderation tools */}
      <TagModerator
        tagId={tagData.id}
        tagName={tagData.name}
        currentType={tagData.type ?? ""}
        onTypeChange={(type) => setTagData((prev) => (prev ? { ...prev, type } : prev))}
      />
    </div>
  );
}
