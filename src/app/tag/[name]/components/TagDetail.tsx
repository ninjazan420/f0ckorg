"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, Eye, EyeOff, Heart } from "lucide-react";
import { useSession } from "next-auth/react";
import { TagModerator } from "@/app/tags/components/TagModerator";
import { TagFollowButton } from "@/components/TagFollowButton";
import { useTagBlacklist } from "@/hooks/useTagBlacklist";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { tagTypeBadgeClass, tagTypeLabel } from "@/lib/tags-stats";

export interface TagDetailData {
  id: string;
  name: string;
  type?: string | null;
  postsCount: number;
  followersCount?: number;
  newPostsToday?: number;
  newPostsThisWeek?: number;
  /** Curated tag wiki text (plain text, server-provided). */
  description?: string;
}

/** One tile of the "Top posts" strip (all-time most liked posts of the tag). */
export interface TagTopPost {
  /** Canonical post id (`/post/{id}`). */
  id: string;
  title: string;
  thumbnailUrl: string;
  imageUrl: string;
  contentRating: string;
  likes: number;
}

interface TagDetailProps {
  tagName: string;
  /**
   * Tag data that was already fetched on the server. When present the first
   * paint renders real content instead of a loading skeleton, so crawlers get
   * the `<h1>`, description and counts in the SSR HTML.
   */
  initialTag?: TagDetailData | null;
  /** Server-computed "Top posts" tiles (3, may be empty). */
  topPosts?: TagTopPost[];
  /** Curated related tags, or the top co-occurring ones (server-computed). */
  relatedTags?: string[];
}

/** Rating pill, same colours the shared post grid uses. */
function ratingBadgeClass(rating: string): string {
  if (rating === "safe") {
    return "bg-green-500/40 text-white border border-green-500/50";
  }
  if (rating === "sketchy") {
    return "bg-yellow-500/40 text-white border border-yellow-500/50";
  }
  return "bg-red-500/40 text-white border border-red-500/50";
}

export function TagDetail({
  tagName,
  initialTag = null,
  topPosts = [],
  relatedTags = [],
}: TagDetailProps) {
  const [tagData, setTagData] = useState<TagDetailData | null>(initialTag);
  // Only a genuine client-side load (no server data) starts in the spinner.
  const [loading, setLoading] = useState(!initialTag);
  const { data: session } = useSession();
  const isStaff =
    !!session?.user?.role && ["moderator", "admin"].includes(session.user.role);

  // Personal tag blacklist ("mute list"). It lives in localStorage and on the
  // account, so the real state is only known on the client: the server render
  // and the first client render show the default, the actual value follows
  // after mount (no hydration mismatch).
  const { hiddenTags, isHidden, add, remove } = useTagBlacklist();
  // Site-wide content-rating filter (device-local, only known after mount).
  const {
    ready: ratingsReady,
    isVisible,
    isBlurred,
  } = useContentRatingFilter();
  const [mounted, setMounted] = useState(false);
  // Optimistic override so the button flips on click instead of waiting for
  // the list state to round-trip.
  const [optimisticHidden, setOptimisticHidden] = useState<boolean | null>(
    null,
  );
  const [showModeratorTools, setShowModeratorTools] = useState(false);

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
  const description = (tagData.description ?? "").trim();
  const displayName = tagData.name.replace(/_/g, " ");

  const toggleHidden = () => {
    const next = !hidden;
    setOptimisticHidden(next);
    if (next) add(tagData.name);
    else remove(tagData.name);
  };

  // The rating filter is device-local, so the SSR HTML and the first client
  // render always show the server list; the filter applies right after mount.
  const visibleTopPosts =
    mounted && ratingsReady
      ? topPosts.filter((post) => isVisible(post.contentRating))
      : topPosts;

  return (
    <div className="space-y-6">
      {/* Hero: name, type, the curated description as prose, counts, actions */}
      <div className="rounded-2xl border border-zinc-200 bg-white/50 p-6 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-words text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
              #{displayName}
            </h1>
            {typeLabel && typeBadge ? (
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${typeBadge}`}
              >
                {typeLabel}
              </span>
            ) : null}
          </div>

          {description ? (
            // Plain react text node: descriptions are text, never markup.
            <p className="max-w-3xl whitespace-pre-line text-[15px] leading-relaxed text-zinc-700 dark:text-zinc-300">
              {description}
            </p>
          ) : isStaff ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              No description yet. Add one under{" "}
              <span className="font-medium text-zinc-600 dark:text-zinc-300">
                Moderator Tools
              </span>{" "}
              below — visitors only ever see a real, curated text.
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
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <TagFollowButton
              tagName={tagData.name}
              followersCount={tagData.followersCount ?? 0}
              size="sm"
              showCount={false}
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
              className={`inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
                hidden
                  ? "border-purple-500/50 bg-purple-500/10 text-purple-700 hover:bg-purple-500/20 dark:text-purple-300"
                  : "border-gray-300 text-gray-700 hover:border-purple-500 hover:text-purple-600 dark:border-gray-600 dark:text-gray-300 dark:hover:text-purple-300"
              }`}
            >
              {hidden ? (
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {hidden ? "Hiding" : "Hide tag"}
            </button>
            <Link
              href={`/posts?tag=${encodeURIComponent(tagData.name)}`}
              className="ml-auto inline-flex h-8 items-center whitespace-nowrap rounded-full px-2 text-xs font-medium text-purple-600 transition-colors hover:text-purple-500 dark:text-purple-300"
            >
              View posts →
            </Link>
          </div>
        </div>
      </div>

      {/* Top posts: compact horizontal cards, never full-size tiles */}
      {visibleTopPosts.length > 0 ? (
        <section
          aria-labelledby="tag-top-posts-heading"
          className="rounded-2xl border border-zinc-200 bg-white/50 p-4 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="tag-top-posts-heading"
              className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
            >
              Top posts
            </h2>
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Most liked in #{displayName}
            </span>
          </div>
          <ul className="mt-3 grid grid-cols-3 gap-2">
            {visibleTopPosts.map((post) => {
              const blurred = isBlurred(post.contentRating);
              const thumbnail = blurred
                ? `/api/preview/${encodeURIComponent(String(post.id))}`
                : post.thumbnailUrl || post.imageUrl;
              return (
                <li key={post.id} className="min-w-0">
                  <Link
                    href={`/post/${post.id}`}
                    prefetch={false}
                    className="group flex min-w-0 items-center gap-2 rounded-lg border border-zinc-200 bg-white/40 p-1.5 transition-colors hover:border-purple-300 dark:border-zinc-800 dark:bg-zinc-900/40 dark:hover:border-purple-500/40"
                  >
                    <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-md border border-zinc-200 bg-gray-100 dark:border-zinc-800 dark:bg-zinc-800">
                      {thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbnail}
                          alt={post.title}
                          loading="lazy"
                          decoding="async"
                          className={`h-full w-full object-cover transition-opacity group-hover:opacity-80${
                            blurred ? " blur-md scale-105" : ""
                          }`}
                        />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-[9px] text-zinc-500 dark:text-zinc-400">
                          #{post.id}
                        </span>
                      )}
                      <span
                        className={`absolute left-0.5 top-0.5 rounded px-1 py-0.5 text-[7px] font-medium leading-none ${ratingBadgeClass(post.contentRating)}`}
                      >
                        {post.contentRating.toUpperCase()}
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">
                        {post.title}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                        <Heart className="h-3 w-3" aria-hidden="true" />
                        <span className="tabular-nums">{post.likes}</span>
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {/* Related tags: curated when staff set them, otherwise co-occurrence */}
      {relatedTags.length > 0 ? (
        <section aria-labelledby="tag-related-heading" className="space-y-3">
          <h2
            id="tag-related-heading"
            className="text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50"
          >
            Related tags
          </h2>
          <ul className="flex flex-wrap gap-2">
            {relatedTags.map((related) => (
              <li key={related}>
                <Link
                  href={`/tag/${encodeURIComponent(related)}`}
                  className="inline-flex items-center rounded-full border border-zinc-200 bg-white/50 px-3 py-1.5 text-sm text-zinc-700 shadow-sm backdrop-blur-sm transition-colors hover:border-purple-400 hover:text-purple-700 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-300 dark:hover:border-purple-500/50 dark:hover:text-purple-300"
                >
                  {related.replace(/_/g, " ")}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Moderation tools: collapsed by default */}
      {isStaff ? (
        <section className="rounded-2xl border border-zinc-200 bg-white/40 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/40">
          <button
            type="button"
            onClick={() => setShowModeratorTools((value) => !value)}
            aria-expanded={showModeratorTools}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-zinc-700 transition-colors hover:text-purple-600 dark:text-zinc-200 dark:hover:text-purple-300"
          >
            <span>Moderator tools</span>
            <ChevronDown
              className={`h-4 w-4 transition-transform ${showModeratorTools ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
          {showModeratorTools ? (
            <div className="border-t border-zinc-200 p-4 dark:border-zinc-800">
              <TagModerator
                tagId={tagData.id}
                tagName={tagData.name}
                currentType={tagData.type ?? ""}
                currentDescription={tagData.description ?? ""}
                onTypeChange={(type) =>
                  setTagData((prev) => (prev ? { ...prev, type } : prev))
                }
                onDescriptionChange={(nextDescription) =>
                  setTagData((prev) =>
                    prev ? { ...prev, description: nextDescription } : prev,
                  )
                }
              />
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
