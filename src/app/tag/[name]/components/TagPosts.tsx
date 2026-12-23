"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  InitialPostsGrid,
  type InitialPost,
} from "@/app/posts/components/PostsPage";
import { useTagBlacklist } from "@/hooks/useTagBlacklist";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { filterHidden } from "@/lib/tag-blacklist";

/**
 * Minimal post summary that is already available on the server.
 * Only fields needed for the crawlable list + its links are selected.
 */
export interface TagPostSummary {
  /** Canonical post id (Post.id → numericId fallback). Used in `/post/{id}`. */
  id: string;
  title: string;
  imageUrl: string;
  thumbnailUrl: string;
  /** Content rating; absent on older payloads and then treated as safe. */
  contentRating?: string;
  /** Tag names of the post (optional - used for the personal tag blacklist). */
  tags?: string[];
}

interface TagPostsProps {
  /** Raw tag name as stored (may contain underscores). */
  tagName: string;
  /** Human readable tag name (underscores replaced by spaces). */
  displayName: string;
  posts: TagPostSummary[];
  totalPosts: number;
}

/**
 * Client wrapper around the shared `/posts` grid (`InitialPostsGrid`): applies
 * the personal tag blacklist and the site-wide content-rating filter to the
 * server-rendered post list.
 *
 * Both live in localStorage, so they are only known on the client - the filters
 * run after mount and the server HTML (and the first client render) stays
 * exactly what a visitor with an empty blacklist and the default ratings sees.
 */
export function TagPostsGrid({
  posts,
  viewerAuthenticated = false,
}: {
  posts: InitialPost[];
  viewerAuthenticated?: boolean;
}) {
  const { hiddenTags } = useTagBlacklist();
  const { ready: ratingsReady, isVisible } = useContentRatingFilter();
  const [blacklistReady, setBlacklistReady] = useState(false);
  useEffect(() => {
    setBlacklistReady(true);
  }, []);

  // `isVisible` is derived from the selected ratings, so a filter change in
  // this tab (or another one) re-runs this memo as well.
  const visiblePosts = useMemo(() => {
    let list = posts;
    if (blacklistReady) {
      list = filterHidden(list, (post) => post.tags, hiddenTags);
    }
    if (ratingsReady) {
      list = list.filter((post) => isVisible(post.contentRating));
    }
    return list;
  }, [posts, hiddenTags, blacklistReady, ratingsReady, isVisible]);

  return (
    <InitialPostsGrid
      posts={visiblePosts}
      blurRestricted={!viewerAuthenticated}
    />
  );
}

/**
 * Renders the first page of a tag's posts as real HTML so crawlers get links,
 * images and text instead of a client-side spinner.
 *
 * The same markup is rendered for every visitor (no user-agent branching):
 * the personal tag blacklist is applied only after mount, because it lives in
 * localStorage - the server HTML and the first client render always agree.
 */
export function TagPosts({
  tagName,
  displayName,
  posts,
  totalPosts,
}: TagPostsProps) {
  // Personal tag blacklist (localStorage on the client, account when signed in).
  const { hiddenTags } = useTagBlacklist();
  // Site-wide content-rating filter (also device-local).
  const {
    ready: ratingsReady,
    isVisible,
    isBlurred,
  } = useContentRatingFilter();
  // Keep the first client render identical to the server HTML, then filter.
  const [blacklistReady, setBlacklistReady] = useState(false);
  useEffect(() => {
    setBlacklistReady(true);
  }, []);

  // Every listed post carries the page tag; `post.tags` adds the rest.
  const blacklisted = blacklistReady
    ? filterHidden(
        posts,
        (post) => [tagName, ...(post.tags ?? [])],
        hiddenTags,
      )
    : posts;
  // Rating filter on top: posts whose rating is not selected disappear, so the
  // tag page never shows media the visitor excluded.
  const visiblePosts = ratingsReady
    ? blacklisted.filter((post) => isVisible(post.contentRating))
    : blacklisted;
  const ratingHiddenCount = blacklisted.length - visiblePosts.length;

  const postsHref = `/posts?tag=${encodeURIComponent(tagName)}`;
  const totalLabel = totalPosts.toLocaleString("en-US");

  return (
    <section
      aria-labelledby="tag-posts-heading"
      className="p-4 sm:p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2
          id="tag-posts-heading"
          className="text-lg font-semibold tracking-tight text-gray-900 dark:text-zinc-50"
        >
          Latest posts
        </h2>
        {totalPosts > 0 && (
          <Link
            href={postsHref}
            prefetch={false}
            className="text-sm text-purple-600 hover:text-purple-500 dark:text-purple-300"
          >
            View all {totalLabel} {totalPosts === 1 ? "post" : "posts"} tagged{" "}
            {displayName} →
          </Link>
        )}
      </div>

      {visiblePosts.length === 0 ? (
        <p className="mt-3 text-sm text-gray-600 dark:text-zinc-400">
          {posts.length === 0
            ? `No public posts tagged ${displayName} yet.`
            : ratingHiddenCount > 0 && blacklisted.length > 0
              ? "Nothing matches the current content rating filter. Switch the rating to see more."
              : "All posts here are hidden by your tag filter."}
        </p>
      ) : (
        <ul
          className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6"
          aria-label={`Posts tagged ${displayName}`}
        >
          {visiblePosts.map((post) => {
            // Restricted ratings are always blurred for anonymous visitors
            // (hook fails closed while the session is loading) and must not
            // expose their raw media URL in the markup.
            const blurred = isBlurred(post.contentRating);
            const imageSrc = blurred
              ? `/api/preview/${encodeURIComponent(String(post.id))}`
              : post.thumbnailUrl || post.imageUrl;
            return (
              <li key={post.id} className="min-w-0">
                <Link
                  href={`/post/${post.id}`}
                  prefetch={false}
                  className="group block overflow-hidden rounded-xl border border-zinc-200 bg-white/60 transition-colors hover:border-purple-400 dark:border-zinc-800 dark:bg-zinc-900/60 dark:hover:border-purple-500"
                >
                  <span className="relative block aspect-square overflow-hidden bg-gray-100 dark:bg-gray-800">
                    {imageSrc ? (
                      <img
                        src={imageSrc}
                        alt={post.title}
                        loading="lazy"
                        className={`h-full w-full object-cover transition-transform group-hover:scale-105${
                          blurred ? " blur-xl" : ""
                        }`}
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center px-2 text-center text-[11px] text-gray-500 dark:text-zinc-400">
                        No preview
                      </span>
                    )}
                  </span>
                  <span className="block truncate px-2 py-1.5 text-xs text-gray-700 dark:text-zinc-300">
                    {post.title}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
