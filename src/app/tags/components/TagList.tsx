"use client";
import { useCallback, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { TagFollowButton, useTagFavorites } from "@/components/TagFollowButton";
import {
  formatCount,
  tagTypeBadgeClass,
  tagTypeLabel,
} from "@/lib/tags-stats";

interface Tag {
  id: string;
  name: string;
  type?: "character" | "copyright" | "artist" | "meta" | null;
  postsCount: number;
  followersCount?: number;
  newPostsToday: number;
  newPostsThisWeek: number;
  createdAt: string;
  updatedAt: string;
  creator?: string | { username: string } | null;
  creatorUsername?: string;
}

interface TagListProps {
  tags: Tag[];
}

export function TagList({ tags }: TagListProps) {
  const { data: session } = useSession();
  const isModerator =
    session?.user?.role === "moderator" || session?.user?.role === "admin";
  const { isFollowing, toggleTag, pendingTag, error, loading } = useTagFavorites();
  const [countOverrides, setCountOverrides] = useState<Record<string, number>>({});

  const handleToggle = useCallback(
    async (tagName: string) => {
      const wasFollowing = isFollowing(tagName);
      const result = await toggleTag(tagName);
      setCountOverrides((prev) => {
        const base = prev[tagName];
        const next =
          result.followersCount !== null
            ? result.followersCount
            : (base ?? 0) + (result.following === wasFollowing ? 0 : result.following ? 1 : -1);
        return { ...prev, [tagName]: Math.max(0, next) };
      });
    },
    [isFollowing, toggleTag],
  );

  if (tags.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-zinc-300 px-6 py-16 text-center dark:border-zinc-700">
        <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
          No tags found
        </p>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Try a different search term or clear the filters.
        </p>
      </div>
    );
  }

  return (
    <div>
      {error && (
        <p className="mb-3 text-xs text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {tags.map((tag) => {
          const creatorName =
            typeof tag.creator === "object" && tag.creator
              ? tag.creator.username
              : (tag.creatorUsername ?? (typeof tag.creator === "string" ? tag.creator : null));
          const badgeClass = tagTypeBadgeClass(tag.type);
          const typeLabel = tagTypeLabel(tag.type);

          return (
            <article
              key={tag.id}
              className="group flex flex-col rounded-2xl border border-zinc-200 bg-white/50 p-4 shadow-sm backdrop-blur-sm transition-shadow hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900/50"
            >
              <div className="flex items-start justify-between gap-2">
                {tag.postsCount > 0 ? (
                  <Link
                    href={`/tag/${encodeURIComponent(tag.name)}`}
                    className="min-w-0 flex-1 truncate text-base font-semibold text-zinc-900 hover:text-purple-700 dark:text-zinc-50 dark:hover:text-purple-300"
                  >
                    #{tag.name}
                  </Link>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-base font-semibold text-zinc-500 dark:text-zinc-400">
                    #{tag.name}
                  </span>
                )}
                {badgeClass && typeLabel ? (
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badgeClass}`}
                  >
                    {typeLabel}
                  </span>
                ) : null}
              </div>

              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400">
                <span className="font-medium tabular-nums text-zinc-800 dark:text-zinc-200">
                  {formatCount(tag.postsCount)} {tag.postsCount === 1 ? "post" : "posts"}
                </span>
                {tag.newPostsToday > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums text-green-700 dark:text-green-400">
                      +{tag.newPostsToday} today
                    </span>
                  </>
                )}
                {tag.newPostsThisWeek > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums text-blue-700 dark:text-blue-400">
                      +{tag.newPostsThisWeek} this week
                    </span>
                  </>
                )}
              </p>

              <div className="mt-auto flex items-center justify-between gap-2 border-t border-zinc-100 pt-3 text-xs dark:border-zinc-800">
                {creatorName ? (
                  <span className="truncate text-zinc-500 dark:text-zinc-400">
                    By{" "}
                    <Link
                      href={`/user/${encodeURIComponent(creatorName)}`}
                      className="font-medium text-purple-700 hover:underline dark:text-purple-300"
                    >
                      {creatorName}
                    </Link>
                  </span>
                ) : (
                  <span className="text-zinc-400 dark:text-zinc-500">Community tag</span>
                )}
                <span className="flex shrink-0 items-center gap-2">
                  {!loading && (
                    <TagFollowButton
                      tagName={tag.name}
                      size="sm"
                      following={isFollowing(tag.name)}
                      pending={pendingTag === tag.name}
                      followersCount={countOverrides[tag.name] ?? tag.followersCount ?? 0}
                      onToggle={handleToggle}
                    />
                  )}
                  {isModerator && (
                    <button
                      type="button"
                      title={`Delete tag "${tag.name}"`}
                      aria-label={`Delete tag "${tag.name}"`}
                      onClick={(e) => {
                        e.preventDefault();
                        if (
                          confirm(
                            `Are you sure you want to delete the tag "${tag.name}"?`,
                          )
                        ) {
                          fetch("/api/moderation/tags", {
                            method: "DELETE",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              tagName: tag.name,
                              reason: "Moderation - Tag deletion",
                            }),
                          })
                            .then((res) => {
                              if (res.ok) {
                                window.location.reload();
                              } else {
                                res
                                  .json()
                                  .then((data) => {
                                    alert(
                                      `Error deleting tag: ${data.error || "Unknown error"}`,
                                    );
                                  })
                                  .catch(() => {
                                    alert("Error deleting tag");
                                  });
                              }
                            })
                            .catch((err) => {
                              console.error("Error deleting tag:", err);
                              alert("Error deleting tag");
                            });
                        }
                      }}
                      className="shrink-0 rounded-md p-1.5 text-zinc-400 opacity-0 transition-all hover:bg-red-500/10 hover:text-red-500 focus-visible:opacity-100 group-hover:opacity-100 dark:text-zinc-500 dark:hover:text-red-400"
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 6h18" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                        <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>
                  )}
                </span>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
