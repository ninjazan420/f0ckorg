import type { Types } from "mongoose";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import { findPostByAnyId, getCanonicalPostId } from "@/lib/post-id";
import { ContentRatingGate } from "@/components/PostLightbox";
import {
  canReadRating,
  normalizeContentRating,
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  type ContentAccessIdentity,
  type ContentRating,
} from "@/lib/content-access";

/**
 * Minimal card shape of the related-posts API and the server-rendered
 * "Related posts" section on /post/<id>.
 */
export interface RelatedPostCard {
  id: string;
  title: string;
  thumbnailUrl: string;
  imageUrl: string;
  contentRating: ContentRating;
  stats: {
    likes: number;
    comments: number;
  };
}

export type RelatedPostsResult =
  | { status: "not-found" }
  | { status: "forbidden"; rating: ContentRating }
  | { status: "ok"; posts: RelatedPostCard[] };

const DEFAULT_RELATED_LIMIT = 6;
const MAX_RELATED_LIMIT = 12;
/** The sidebar box stays compact: 2 columns × 3 rows. */
const SIDEBAR_RELATED_LIMIT = 6;

const CARD_FIELDS =
  "id numericId title thumbnailUrl imageUrl contentRating stats";

interface RelatedSourcePost {
  _id: Types.ObjectId;
  id?: number | string | null;
  numericId?: number | string | null;
  tags?: string[];
  contentRating?: string;
}

interface RelatedCandidate {
  _id: Types.ObjectId;
  id?: number | string | null;
  numericId?: number | string | null;
  title?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
  contentRating?: string;
  stats?: { likes?: number; comments?: number };
}

/** Same normalization the Post model applies on save (lowercase, underscores). */
function normalizeTag(tag: unknown): string | null {
  if (typeof tag !== "string") return null;
  const normalized = tag.trim().toLowerCase().replace(/\s+/g, "_");
  return normalized.length > 0 ? normalized : null;
}

function toCard(candidate: RelatedCandidate): RelatedPostCard | null {
  // Canonical rule: a post without a numeric public id has no URL and is
  // treated as not existing (never leak _id into a link).
  const id = getCanonicalPostId(candidate);
  if (!id) return null;

  const imageUrl =
    typeof candidate.imageUrl === "string" ? candidate.imageUrl : "";
  const thumbnailUrl =
    typeof candidate.thumbnailUrl === "string" && candidate.thumbnailUrl
      ? candidate.thumbnailUrl
      : imageUrl;

  return {
    id,
    title: candidate.title || "Untitled",
    thumbnailUrl,
    imageUrl,
    contentRating: normalizeContentRating(candidate.contentRating),
    stats: {
      likes: candidate.stats?.likes ?? 0,
      comments: candidate.stats?.comments ?? 0,
    },
  };
}

/**
 * Loads related posts for a single post.
 *
 * Order:
 *  1. Posts sharing at least one tag, scored by the number of shared tags
 *     (tie-break: newest first). Ads, the post itself and anything the caller
 *     may not read are excluded.
 *  2. If that is not enough, fill with the newest posts of the same rating.
 *  3. If still empty, the newest readable posts, so a post that has tags never
 *     renders an empty section.
 *
 * The read matrix comes from `readableRatings()`/`canReadRating()`; this
 * module never hardcodes a rating list of its own.
 */
export async function loadRelatedPosts(
  postId: string,
  access: ContentAccessIdentity,
  limit: number = DEFAULT_RELATED_LIMIT,
): Promise<RelatedPostsResult> {
  const safeLimit = Number.isFinite(limit)
    ? Math.min(Math.max(Math.trunc(limit), 1), MAX_RELATED_LIMIT)
    : DEFAULT_RELATED_LIMIT;

  await dbConnect();

  const basePost = await findPostByAnyId<RelatedSourcePost>(
    Post,
    postId,
    (query) =>
      (query as { select: (fields: string) => unknown }).select(
        "_id id numericId tags contentRating",
      ),
  );

  if (!basePost || !getCanonicalPostId(basePost)) {
    return { status: "not-found" };
  }

  const baseRating = normalizeContentRating(basePost.contentRating);
  if (!canReadRating(access, baseRating)) {
    return { status: "forbidden", rating: baseRating };
  }

  const readable = readableRatings(access);
  const baseTags = Array.from(
    new Set(
      (basePost.tags ?? [])
        .map(normalizeTag)
        .filter((tag): tag is string => tag !== null),
    ),
  );

  const posts: RelatedPostCard[] = [];
  const seen = new Set<string>();
  const excludedIds: Types.ObjectId[] = [basePost._id];

  const addCandidates = (candidates: RelatedCandidate[]) => {
    for (const candidate of candidates) {
      if (posts.length >= safeLimit) return;
      const card = toCard(candidate);
      if (!card || seen.has(card.id)) continue;
      seen.add(card.id);
      posts.push(card);
      excludedIds.push(candidate._id);
    }
  };

  if (baseTags.length > 0) {
    const shared = await Post.aggregate<RelatedCandidate>([
      {
        $match: {
          _id: { $ne: basePost._id },
          isAd: { $ne: true },
          contentRating: ratingsQueryFilter(readable),
          tags: { $in: baseTags },
        },
      },
      {
        $addFields: {
          _sharedTagCount: {
            $size: {
              $setIntersection: [
                {
                  $map: {
                    input: { $ifNull: ["$tags", []] },
                    as: "tag",
                    in: {
                      $replaceAll: {
                        input: { $toLower: { $trim: { input: "$$tag" } } },
                        find: " ",
                        replacement: "_",
                      },
                    },
                  },
                },
                baseTags,
              ],
            },
          },
        },
      },
      { $match: { _sharedTagCount: { $gt: 0 } } },
      { $sort: { _sharedTagCount: -1, createdAt: -1 } },
      { $limit: safeLimit },
      {
        $project: {
          _id: 1,
          id: 1,
          numericId: 1,
          title: 1,
          thumbnailUrl: 1,
          imageUrl: 1,
          contentRating: 1,
          stats: 1,
        },
      },
    ]);
    addCandidates(shared);
  }

  if (posts.length < safeLimit) {
    const sameRating = (await Post.find({
      _id: { $nin: excludedIds },
      isAd: { $ne: true },
      contentRating: baseRating,
    })
      .sort({ createdAt: -1 })
      .limit(safeLimit - posts.length)
      .select(CARD_FIELDS)
      .lean()) as unknown as RelatedCandidate[];
    addCandidates(sameRating);
  }

  if (posts.length === 0) {
    const newestReadable = (await Post.find({
      _id: { $nin: excludedIds },
      isAd: { $ne: true },
      contentRating: ratingsQueryFilter(readable),
    })
      .sort({ createdAt: -1 })
      .limit(safeLimit)
      .select(CARD_FIELDS)
      .lean()) as unknown as RelatedCandidate[];
    addCandidates(newestReadable);
  }

  return { status: "ok", posts };
}

/**
 * Server-rendered related-posts box.
 *
 * - `variant="section"` (default): full-width grid, historically rendered
 *   below the post.
 * - `variant="sidebar"`: compact box for the post page's right column
 *   (2 columns, max 6 small thumbnails, title on hover) that matches the
 *   other sidebar boxes ("Post Actions", "Reverse Image Search").
 *
 * Same markup for crawlers and visitors (no user-agent branching): the cards
 * are plain <a href> tiles with lazy <img> thumbnails, matching the visual
 * language of the /posts grid. Access is resolved exactly like the post page
 * itself, so a caller never sees a card it may not read.
 *
 * The visitor's own rating filter cannot be resolved here (it lives in the
 * browser), so the cards ship unfiltered and `ContentRatingGate` hides/blurs
 * them on the client. Crawlers therefore keep the complete, readable list.
 */
export async function RelatedPosts({
  postId,
  variant = "section",
}: {
  postId: string;
  variant?: "section" | "sidebar";
}) {
  const access = await resolveContentAccess();

  let result: RelatedPostsResult;
  try {
    result = await loadRelatedPosts(postId, access);
  } catch (error) {
    console.warn("Could not load related posts:", error);
    return null;
  }

  if (result.status !== "ok" || result.posts.length === 0) return null;

  if (variant === "sidebar") {
    const sidebarHeadingId = "related-posts-sidebar-heading";
    return (
      <section
        className="p-4 rounded-xl bg-gray-50/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800"
        aria-labelledby={sidebarHeadingId}
        data-related-posts="true"
        data-variant="sidebar"
      >
        <h3
          id={sidebarHeadingId}
          className="text-sm font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400 mb-3"
        >
          Related
        </h3>
        <ContentRatingGate className="grid grid-cols-2 gap-2">
          {result.posts.slice(0, SIDEBAR_RELATED_LIMIT).map((post) => {
            const thumbnailSrc = post.thumbnailUrl || post.imageUrl;
            return (
              <a
                key={post.id}
                href={`/post/${post.id}`}
                title={post.title}
                data-post-id={post.id}
                data-content-rating={post.contentRating}
                className="group relative aspect-square rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-800 block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
              >
                {thumbnailSrc ? (
                  // Plain <img> on purpose: the server-rendered box must ship
                  // a crawlable, lazy-loaded thumbnail.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={thumbnailSrc}
                    alt={post.title}
                    loading="lazy"
                    decoding="async"
                    width={160}
                    height={160}
                    data-content-media="true"
                    className="object-cover w-full h-full group-hover:opacity-75 transition-opacity"
                  />
                ) : (
                  <span className="flex h-full items-center justify-center px-2 text-center text-xs text-gray-600 dark:text-gray-400">
                    {post.title}
                  </span>
                )}

                {/* Rating badge: the sidebar box must show the correct rating
                    of every card, exactly like the full-width variant. */}
                <span className="absolute top-1 right-1">
                  <span
                    className={`px-1 py-0.5 rounded text-[8px] leading-3 font-medium ${
                      post.contentRating === "safe"
                        ? "bg-green-500/40 text-white border border-green-500/50"
                        : post.contentRating === "sketchy"
                          ? "bg-yellow-500/40 text-white border border-yellow-500/50"
                          : "bg-red-500/40 text-white border border-red-500/50"
                    }`}
                  >
                    {post.contentRating.toUpperCase()}
                  </span>
                </span>
              </a>
            );
          })}
        </ContentRatingGate>
      </section>
    );
  }

  return (
    <section
      className="mt-8"
      aria-labelledby="related-posts-heading"
      data-related-posts="true"
    >
      <h2
        id="related-posts-heading"
        className="text-lg sm:text-xl font-bold mb-3"
      >
        Related posts
      </h2>
      <ContentRatingGate className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 auto-rows-fr gap-2">
        {result.posts.map((post) => {
          const thumbnailSrc = post.thumbnailUrl || post.imageUrl;
          return (
            <div
              key={post.id}
              data-post-id={post.id}
              data-content-rating={post.contentRating}
            >
              <a
                href={`/post/${post.id}`}
                className="group relative aspect-square rounded-xl overflow-hidden bg-gray-100 dark:bg-gray-800 block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
              >
                <span className="relative w-full h-full flex items-center justify-center">
                  {thumbnailSrc ? (
                    // Plain <img> on purpose: the server-rendered grid must
                    // ship a crawlable, lazy-loaded thumbnail.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={thumbnailSrc}
                      alt={post.title}
                      loading="lazy"
                      decoding="async"
                      width={200}
                      height={200}
                      data-content-media="true"
                      className="object-contain w-full h-full group-hover:opacity-75 transition-opacity"
                    />
                  ) : (
                    <span className="px-2 text-center text-xs text-gray-600 dark:text-gray-400">
                      {post.title}
                    </span>
                  )}
                  <span className="sr-only">{`Open post: ${post.title}`}</span>
                </span>

                {/* Top badge row: content rating */}
                <span className="absolute top-1 sm:top-2 left-1 sm:left-2 right-1 sm:right-2 flex justify-end items-start">
                  <span
                    className={`px-1 sm:px-1.5 py-0.5 rounded text-[8px] sm:text-[10px] leading-3 sm:leading-4 font-medium ${
                      post.contentRating === "safe"
                        ? "bg-green-500/40 text-white border border-green-500/50"
                        : post.contentRating === "sketchy"
                          ? "bg-yellow-500/40 text-white border border-yellow-500/50"
                          : "bg-red-500/40 text-white border border-red-500/50"
                    }`}
                  >
                    {post.contentRating.toUpperCase()}
                  </span>
                </span>

                {/* Bottom info bar: stats */}
                <span className="absolute bottom-0 left-0 right-0 p-1 sm:p-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent">
                  <span className="flex items-center gap-1 sm:gap-2 text-gray-300 text-[8px] sm:text-[10px]">
                    <span className="flex items-center gap-0.5">
                      <span className="opacity-60">👍</span>
                      <span>{post.stats.likes}</span>
                    </span>
                    <span className="flex items-center gap-0.5">
                      <span className="opacity-60">💬</span>
                      <span>{post.stats.comments}</span>
                    </span>
                  </span>
                </span>
              </a>
            </div>
          );
        })}
      </ContentRatingGate>
    </section>
  );
}
