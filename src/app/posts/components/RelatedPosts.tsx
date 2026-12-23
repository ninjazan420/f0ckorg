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
import {
  embedImage,
  getPostVector,
  isSemanticSearchEnabled,
  postEmbeddingMediaUrl,
  postVectorId,
  searchVectors,
} from "@/lib/embeddings";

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

/** How the related list was ranked: CLIP/Qdrant similarity or shared tags. */
export type RelatedPostsMode = "semantic" | "tags";

export type RelatedPostsResult =
  | { status: "not-found" }
  | { status: "forbidden"; rating: ContentRating }
  | { status: "ok"; posts: RelatedPostCard[]; mode?: RelatedPostsMode };

const DEFAULT_RELATED_LIMIT = 6;
const MAX_RELATED_LIMIT = 12;
/** The sidebar box stays compact: 2 columns × 3 rows. */
const SIDEBAR_RELATED_LIMIT = 6;

/**
 * Nearest-neighbour oversampling for the semantic stage: the base post itself
 * is (near-)always the top hit, and hydration drops ads/unreadable/stale
 * vectors, so ask Qdrant for more candidates than the caller wants cards.
 */
const SEMANTIC_CANDIDATE_MULTIPLIER = 4;
const SEMANTIC_CANDIDATE_CAP = 48;

const CARD_FIELDS =
  "id numericId title thumbnailUrl imageUrl contentRating stats isAd";

interface RelatedSourcePost {
  _id: Types.ObjectId;
  id?: number | string | null;
  numericId?: number | string | null;
  tags?: string[];
  contentRating?: string;
  imageUrl?: string;
  thumbnailUrl?: string;
  meta?: { isVideo?: unknown; format?: unknown } | null;
}

export interface RelatedCandidate {
  _id?: Types.ObjectId;
  id?: number | string | null;
  numericId?: number | string | null;
  title?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
  contentRating?: string;
  isAd?: boolean;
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

/** Loose vector-hit shape accepted by `selectSemanticHitIds`. */
export interface SemanticVectorHitLike {
  postId: number;
  score: number;
}

/**
 * Normalizes raw Qdrant hits into the ordered numeric post ids to hydrate:
 * highest score first (stable for equal scores, Qdrant order otherwise),
 * invalid ids and duplicates dropped and the base post itself removed (the
 * source image is trivially its own nearest neighbour).
 */
export function selectSemanticHitIds(
  hits: readonly SemanticVectorHitLike[] | null | undefined,
  excludePostId: number | null,
  limit: number,
): number[] {
  if (!hits || hits.length === 0) return [];
  const safeLimit = Number.isFinite(limit) ? Math.trunc(limit) : 0;
  if (safeLimit <= 0) return [];

  const decorated = hits.map((hit, index) => {
    const rawScore = Number(
      (hit as SemanticVectorHitLike | null | undefined)?.score,
    );
    return {
      postId: Number(
        (hit as SemanticVectorHitLike | null | undefined)?.postId,
      ),
      score: Number.isFinite(rawScore) ? rawScore : Number.NEGATIVE_INFINITY,
      index,
    };
  });

  decorated.sort((a, b) => b.score - a.score || a.index - b.index);

  const selected: number[] = [];
  const seen = new Set<number>();
  for (const hit of decorated) {
    if (selected.length >= safeLimit) break;
    if (!Number.isInteger(hit.postId) || hit.postId <= 0) continue;
    if (hit.postId === excludePostId || seen.has(hit.postId)) continue;
    seen.add(hit.postId);
    selected.push(hit.postId);
  }
  return selected;
}

/**
 * Canonical image URL handed to the embedding sidecar for the semantic stage.
 * Reuses the indexing helper (thumbnail preferred, absolutized against
 * `PUBLIC_URL`), with one guard: a video post without its poster thumbnail
 * yields null instead of an MP4 URL the sidecar could not embed anyway.
 */
export function semanticImageUrlFor(source: {
  thumbnailUrl?: unknown;
  imageUrl?: unknown;
  meta?: { isVideo?: unknown; format?: unknown } | null;
}): string | null {
  const hasThumbnail =
    typeof source?.thumbnailUrl === "string" &&
    source.thumbnailUrl.trim().length > 0;
  if (source?.meta?.isVideo === true && !hasThumbnail) return null;
  return postEmbeddingMediaUrl(source);
}

/**
 * Puts hydrated Mongo documents back into vector-score order and re-applies
 * every access rule in JS (defense in depth — the Mongo query already filters,
 * but a stale vector or a query/driver surprise must never widen access):
 * ads, unreadable ratings, the base post and duplicate cards are dropped.
 * Candidates without a canonical public id never become cards (`toCard`).
 */
export function hydrateSemanticCards(
  candidates: readonly RelatedCandidate[] | null | undefined,
  orderedPostIds: readonly number[],
  readable: readonly ContentRating[],
  excludeCanonicalId?: string | null,
): RelatedPostCard[] {
  if (!candidates || candidates.length === 0 || orderedPostIds.length === 0) {
    return [];
  }

  const readableSet = new Set<ContentRating>(readable);
  const byVectorId = new Map<number, RelatedCandidate>();
  for (const candidate of candidates) {
    const vectorId = postVectorId(candidate);
    if (vectorId !== null && !byVectorId.has(vectorId)) {
      byVectorId.set(vectorId, candidate);
    }
  }

  const cards: RelatedPostCard[] = [];
  const seen = new Set<string>();
  if (excludeCanonicalId) seen.add(excludeCanonicalId);

  for (const postId of orderedPostIds) {
    const candidate = byVectorId.get(postId);
    if (!candidate) continue;
    if (candidate.isAd === true) continue;
    if (!readableSet.has(normalizeContentRating(candidate.contentRating))) {
      continue;
    }
    const card = toCard(candidate);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
  }
  return cards;
}

/**
 * Loads related posts for a single post.
 *
 * Order:
 *  0. When semantic search is configured, the CLIP/Qdrant nearest neighbours
 *     of the base post's image (score order, access-filtered). Any sidecar
 *     problem, missing embedding URL or empty/stale result silently falls
 *     through to the tag ranking below — this stage never fails the request.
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
        "_id id numericId tags contentRating imageUrl thumbnailUrl meta",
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
      if (candidate._id) excludedIds.push(candidate._id);
    }
  };

  // Semantic stage: CLIP embedding of the base image (its thumbnail/poster
  // for video posts) + Qdrant nearest neighbours. Both client calls are
  // timeout-bounded and return null instead of throwing on any sidecar
  // problem; the try/catch is a second net so this stage can never turn a
  // working tag-based box into a 500. Ratings are filtered inside Qdrant
  // AND re-applied during hydration — never trusted from the vector store.
  if (isSemanticSearchEnabled()) {
    try {
      const imageUrl = semanticImageUrlFor(basePost);
      const baseVectorId = postVectorId(basePost);
      if (baseVectorId !== null) {
        // Prefer the stored vector: a fresh CLIP embed costs ~3 s via the
        // sidecar and used to dominate every post-page request. Only posts
        // that were never indexed fall back to embedding (time-boxed).
        let vector = await getPostVector(baseVectorId).catch(() => null);
        if (!vector && imageUrl) {
          vector = await Promise.race([
            embedImage(imageUrl),
            new Promise<null>((resolve) =>
              setTimeout(() => resolve(null), 2000),
            ),
          ]).catch(() => null);
        }
        const candidateWindow = Math.min(
          safeLimit * SEMANTIC_CANDIDATE_MULTIPLIER,
          SEMANTIC_CANDIDATE_CAP,
        );
        const hits = vector
          ? await searchVectors(vector, {
              limit: candidateWindow,
              filter: { ratings: readable },
            })
          : null;
        const orderedIds = selectSemanticHitIds(
          hits,
          baseVectorId,
          candidateWindow,
        );

        if (orderedIds.length > 0) {
          const docs = (await Post.find({
            _id: { $ne: basePost._id },
            isAd: { $ne: true },
            contentRating: ratingsQueryFilter(readable),
            $or: [
              { id: { $in: orderedIds } },
              { numericId: { $in: orderedIds } },
            ],
          })
            .select(CARD_FIELDS)
            .lean()) as unknown as RelatedCandidate[];

          const cards = hydrateSemanticCards(
            docs,
            orderedIds,
            readable,
            getCanonicalPostId(basePost),
          );
          if (cards.length > 0) {
            return {
              status: "ok",
              posts: cards.slice(0, safeLimit),
              mode: "semantic",
            };
          }
        }
      }
    } catch (error) {
      console.warn(
        "Semantic related-posts lookup failed; falling back to tag-based related posts:",
        error,
      );
    }
  }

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

  return { status: "ok", posts, mode: "tags" };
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

  // Anonymous visitors (and crawlers) get the pixel-blurred preview URL for
  // restricted posts instead of the raw media URL in the server HTML.
  const viewerAuthenticated = access.authenticated;
  const cardThumbnailSrc = (post: { id: string; thumbnailUrl: string; imageUrl: string; contentRating: string }) =>
    !viewerAuthenticated && post.contentRating !== "safe"
      ? `/api/preview/${encodeURIComponent(String(post.id))}`
      : post.thumbnailUrl || post.imageUrl;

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
            const thumbnailSrc = cardThumbnailSrc(post);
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
          const thumbnailSrc = cardThumbnailSrc(post);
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
