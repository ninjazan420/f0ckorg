import { Footer } from "@/components/Footer";
import { PostDetails, type PostData } from "../../posts/components/PostDetails";
import { PostNavigation } from "../../posts/components/PostNavigation";
import { RelatedPosts } from "../../posts/components/RelatedPosts";
import { Metadata } from "next";
import Link from "next/link";
import { siteConfig, generatePostMetadata, cleanPostTitle, buildPostDescription } from "../../metadata";
import { isVideoMedia, selectPostOgImage } from "@/lib/og-image";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Tag from "@/models/Tag";
import Comment from "@/models/Comment";
import { toPublicAuthor } from "@/lib/public-post";
import {
  canReadRating,
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  validRatingsIn,
  RESTRICTED_VIEW_MESSAGE,
  type ContentAccessIdentity,
  type ContentRating,
} from "@/lib/content-access";
import {
  findPostByAnyId,
  getCanonicalPostId,
  isNumericPostRouteId,
  isObjectIdString,
} from "@/lib/post-id";
import { cache, Suspense } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { resolveAdToken } from "@/lib/ad-token";
import { JsonLdScript } from "@/components/JsonLdScript";
import {
  generateImageObjectJsonLd,
  generateVideoObjectJsonLd,
  shouldEmitPostMediaJsonLd,
} from "../../metadata";

function resolveAdTokenPage(token: string): number | null {
  return resolveAdToken(token);
}

/**
 * Resolves a public post route id to the id `findPostByAnyId` expects.
 *
 * Resolution order:
 *   1. `ad-<token>` — the already-issued rotating ad links.
 *   2. numeric id / ObjectId — used unchanged.
 *   3. anything else — treated as a bare ad token (the newer opaque
 *      `/post/<token>` shape) and resolved to its numeric id.
 *
 * Returns null when the value is neither a usable id nor a valid ad token.
 */
function resolvePostLookupId(rawId: string): string | null {
  const id = rawId.trim();
  if (!id) return null;

  if (id.startsWith("ad-")) {
    const numericId = resolveAdTokenPage(id.slice(3));
    return numericId === null ? null : String(numericId);
  }

  if (isNumericPostRouteId(id) || isObjectIdString(id)) return id;

  const numericId = resolveAdTokenPage(id);
  return numericId === null ? null : String(numericId);
}

// Mock function to fetch post data (replace with your actual data fetching)
async function getPost(id: string) {
  // Simulate API call - replace with real API call
  return {
    id,
    title: "Amazing Artwork #1",
    description: "This is a beautiful piece of art that I found.",
    imageUrl: "https://picsum.photos/1200/800",
    uploader: { name: "User1" },
    contentRating: "safe",
  };
}

// Helper function to sanitize titles for SEO
function sanitizeTitle(title: string): string {
  // Remove file extensions
  const withoutExtension = title.replace(
    /\.(jpe?g|png|gif|webp|bmp|mp4|mov|avi)$/i,
    "",
  );

  // Replace underscores and hyphens with spaces
  const withSpaces = withoutExtension.replace(/[_-]+/g, " ");

  // Remove excessive special characters and format the title for SEO
  const cleaned = withSpaces
    .replace(/[^\w\s\-.,!?:]/g, "") // Remove unwanted special characters
    .replace(/\s+/g, " ") // Standardize spaces
    .trim();

  // Capitalize first letters for better readability
  const formattedTitle = cleaned
    .split(" ")
    .map((word) => {
      if (word.length <= 2) return word; // Keep short words unchanged
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");

  return formattedTitle || title; // Fallback to original title if everything was removed
}

// Helper function to create a tag description
function createTagDescription(
  tags: Array<{ name: string; type: string }>,
  maxTags = 5,
): string {
  if (!tags || tags.length === 0) return "";

  // Sort tags by type, prioritizing 'character' and 'copyright'
  const sortedTags = [...tags].sort((a, b) => {
    const typeOrder: Record<string, number> = {
      character: 1,
      copyright: 2,
      artist: 3,
      general: 4,
      meta: 5,
    };
    return (typeOrder[a.type] || 999) - (typeOrder[b.type] || 999);
  });

  // Take the first maxTags tags
  const selectedTags = sortedTags.slice(0, maxTags);

  // Create the description
  return selectedTags.map((tag) => `#${tag.name}`).join(" ");
}

async function loadPostData(id: string) {
  try {
    await dbConnect();

    // Route-IDs: `ad-<token>`, bare ad tokens, numeric ids and ObjectIds.
    const resolvedId = resolvePostLookupId(id);
    if (resolvedId === null) return null;

    // Kanonischer Lookup: id → numericId → _id (zentraler Helper)
    const post = await findPostByAnyId(Post, resolvedId, (q: unknown) =>
      (q as { populate: (...a: unknown[]) => unknown }).populate(
        "author",
        "username avatar bio role premium.isActive premium.endDate premium.nicknameStyle premium.avatarFrame premium.font profileTheme privacySettings.showProfileHeader privacySettings.isProfilePrivate",
      ),
    );

    if (!post) {
      return null;
    }

    // Kanonische Regel: _id darf niemals in einer URL erscheinen. Posts
    // ohne numerische id/numericId haben keine oeffentliche URL und werden
    // wie nicht vorhanden behandelt (404), statt _id zu leak-en.
    if (!getCanonicalPostId(post)) {
      return null;
    }

    // Comment count runs in parallel with the tag enrichment below.
    const commentCountPromise = Comment.countDocuments({
      post: post._id,
      status: "approved",
    });

    // Get the actual number of tags
    const tagCount = post.tags?.length || 0;

    // Enrich tag information if not already done
    let tagData: Array<{ id: string; name: string; type: string; count: number }> = [];
    if (post.tags && Array.isArray(post.tags)) {
      if (typeof post.tags[0] === "string") {
        const normalizedNames: string[] = (post.tags as string[])
          .map((tagName: string) => String(tagName).trim().toLowerCase())
          .filter((tagName: string) => tagName.length > 0);
        const uniqueNames: string[] = Array.from(new Set(normalizedNames));

        const tags = await Tag.find({
          $or: [
            { name: { $in: uniqueNames } },
            { id: { $in: uniqueNames } },
          ],
        }).lean();

        const tagMap = new Map<string, (typeof tags)[number]>();
        for (const tag of tags) {
          const key = tag.name.toLowerCase();
          if (!tagMap.has(key)) {
            tagMap.set(key, tag);
          }
        }

        for (const tagName of uniqueNames) {
          const tag = tagMap.get(tagName);
          if (tag) {
            tagData.push({
              id: tag.id || tag._id?.toString() || tagName,
              name: tag.name,
              type: tag.type ?? null,
              count: tag.postsCount || 0,
            });
          } else {
            // Fallback
            tagData.push({
              id: tagName,
              name: tagName,
              type: null as any,
              count: 0,
            });
          }
        }
      } else {
        // Tags are already complex objects
        tagData = (post.tags as Array<{ name: string; type: string }>).map((tag) => ({
          id: tag.name,
          name: tag.name,
          type: tag.type,
          count: 0,
        }));
      }
    }

    const commentCount = await commentCountPromise;

    // Public author projection: display fields only. Billing (premium
    // subdocument), lastSeen and social arrays never reach the page payload.
    const authorData = post.author ? toPublicAuthor(post.author) : null;

    return {
      // Kanonisch: URL-ID = post.id (Helper: id-first), nie _id.
      id: getCanonicalPostId(post) as string,
      numericId: post.numericId ?? post.id ?? null,
      title: post.title || "Untitled",
      description: post.description || "",
      imageUrl: post.imageUrl || "",
      thumbnailUrl: post.thumbnailUrl || post.imageUrl || "",
      contentRating: post.contentRating || "safe",
      isVideo: !!post.meta?.isVideo,
      isAd: !!post.isAd,
      // Echte Maße aus dem Upload (bei Videos 0 → JSON-LD-Feld entfällt).
      meta: {
        width: post.meta?.width || 0,
        height: post.meta?.height || 0,
        size: post.meta?.size || 0,
        format: post.meta?.format || "",
        source: post.meta?.source || null,
        duration:
          typeof post.meta?.duration === "number" &&
          Number.isFinite(post.meta.duration) &&
          post.meta.duration > 0
            ? post.meta.duration
            : 0,
      },
      author: authorData,
      tags: tagData,
      createdAt: post.createdAt || new Date(),
      updatedAt: post.updatedAt || post.createdAt || new Date(),
      stats: {
        ...post.stats,
        comments: commentCount,
        tags: tagCount,
      },
    };
  } catch (error) {
    console.error("Error fetching post:", error);
    return null;
  }
}

type PostPageData = NonNullable<Awaited<ReturnType<typeof loadPostData>>>;

/** Request-scoped memo: generateMetadata + page share one DB round. */
const getPostData = cache(loadPostData);

/**
 * Request identity for the content-rating gate. `resolveContentAccess` is the
 * single policy implementation (session cookie, X-API-Key, or the 18+ age
 * cookie for anonymous visitors); the page only adapts the incoming headers
 * into a Request — which carries the `cookie` header, so the age gate is seen
 * here too. Cached so metadata and page share one resolution per request.
 */
const getRequestAccess = cache(async (): Promise<ContentAccessIdentity> => {
  const incoming = await headers();
  const requestHeaders = new Headers();
  incoming.forEach((value, key) => requestHeaders.set(key, value));
  return resolveContentAccess(
    new Request("https://internal.f0ck.org/post", {
      headers: requestHeaders,
    }),
  );
});

/**
 * One access decision for both the HTML body and generateMetadata, taken from
 * `canReadRating()`: safe and sketchy are rendered for everyone (no session,
 * no cookie — the 18+ dialog is a client-side confirmation), unsafe only for a
 * session or API key. Everything else gets the sign-in gate.
 */
const getPostGate = cache(async (id: string) => {
  const postData = await getPostData(id);
  if (!postData) {
    return { postData: null, gated: false, viewerAuthenticated: false };
  }
  const access = await getRequestAccess();
  const gated = !canReadRating(access, postData.contentRating);
  return { postData, gated, viewerAuthenticated: access.authenticated };
});

const toPostRating = (value: string): PostData["contentRating"] =>
  value === "sketchy"
    ? "sketchy"
    : value === "unsafe" || value === "nsfw"
      ? "unsafe"
      : "safe";

const toPostTagType = (
  value: string | null,
): PostData["tags"][number]["type"] =>
  value === "character" ||
  value === "copyright" ||
  value === "artist" ||
  value === "meta"
    ? value
    : null;

/**
 * Narrow mapping from the server-only post shape to PostDetails' PostData.
 *
 * Media URLs are part of the mapping on purpose — callers must only build an
 * `initialPost` for posts the caller is allowed to see (see `canReadRating()`:
 * safe + sketchy for everyone, unsafe only for a session or API key).
 */
function toInitialPost(
  post: PostPageData,
  options: { redactMedia?: boolean } = {},
): PostData {
  const format = (post.meta.format || "").toLowerCase();
  const isAnimated =
    format === "gif" ||
    format === "apng" ||
    /\.(gif|apng)(\?|$)/i.test(post.imageUrl);
  const author = post.author;
  const canonicalId = getCanonicalPostId(post) ?? String(post.id);
  // Restricted media is never handed to anonymous clients: only the blurred
  // preview endpoint URL is serialized (raw sketchy/unsafe URLs stay out of
  // the HTML/RSC payload for crawlers and logged-out visitors).
  const imageUrl = options.redactMedia
    ? `/api/preview/${encodeURIComponent(canonicalId)}`
    : post.imageUrl;
  const thumbnailUrl = options.redactMedia
    ? `/api/preview/${encodeURIComponent(canonicalId)}`
    : post.thumbnailUrl;

  return {
    id: post.id,
    title: post.title,
    description: post.description,
    imageUrl,
    thumbnailUrl,
    uploadDate: new Date(post.createdAt).toISOString(),
    uploader: {
      id: "",
      name: author?.username || "Anonymous",
      avatar: author?.avatar ?? null,
      bio: "",
      role: author?.role || "user",
      isPremium: author?.isPremium === true,
      nicknameStyle: author?.nicknameStyle ?? null,
      avatarFrame: author?.avatarFrame ?? null,
      font: author?.font ?? null,
      header: author?.header ?? null,
      admin: author?.role === "admin",
      moderator: author?.role === "moderator",
      member: author?.role === "member",
      joinDate: "",
      stats: {
        uploads: 0,
        comments: 0,
        likes: 0,
        favorites: 0,
        tags: 0,
        level: 1,
        xp: 0,
        xpNeeded: 100,
      },
    },
    stats: {
      views: post.stats?.views ?? 0,
      likes: post.stats?.likes ?? 0,
      dislikes: post.stats?.dislikes ?? 0,
      comments: post.stats?.comments ?? 0,
      favorites: post.stats?.favorites ?? 0,
    },
    meta: {
      width: post.meta.width,
      height: post.meta.height,
      size: post.meta.size,
      format: post.meta.format,
      source: post.meta.source,
      duration: post.meta.duration,
      isVideo: post.isVideo,
    },
    tags: post.tags.map((tag) => ({
      id: tag.id,
      name: tag.name,
      type: toPostTagType(tag.type),
      count: tag.count,
    })),
    contentRating: toPostRating(post.contentRating),
    isAnimated,
    isAd: post.isAd,
  };
}

// Function to check if a post exists (kanonisch: id → numericId → _id)
async function checkPostExists(id: number | string): Promise<boolean> {
  try {
    await dbConnect();

    const key = String(id);
    if (isNumericPostRouteId(key)) {
      const n = parseInt(key, 10);
      if (await Post.exists({ id: n })) return true;
      return !!(await Post.exists({ numericId: n }));
    }
    // ObjectId-String oder andere: _id-Lookup
    try {
      return !!(await Post.exists({ _id: key }));
    } catch {
      return false;
    }
  } catch (error) {
    console.error("Error checking if post exists:", error);
    return false;
  }
}

/**
 * Narrows the caller's readable ratings by an explicit `?contentRating=`
 * selection. The request can only ever *reduce* the readable set — never widen
 * it. An absent/invalid parameter keeps the full readable set; a valid but
 * unreadable selection (e.g. `unsafe` for an anonymous visitor) yields an empty
 * set, which `ratingsQueryFilter([])` turns into "matches nothing".
 */
function narrowReadableRatings(
  readable: readonly ContentRating[],
  raw: string | undefined,
): ContentRating[] {
  if (!raw) return [...readable];

  const requested = validRatingsIn(
    raw
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0),
  );
  if (requested.length === 0) return [...readable];

  return requested.filter((rating) => readable.includes(rating));
}

// Function to find next and previous posts (respects content rating filter)
async function getAdjacentPosts(currentId: string, ratingSelection?: string) {
  try {
    await dbConnect();

    const resolvedId = resolvePostLookupId(currentId);
    if (resolvedId === null) return { next: null, previous: null };

    // Kanonischer Lookup: id → numericId → _id (zentraler Helper)
    const currentPost = await findPostByAnyId(Post, resolvedId, (q: unknown) =>
      (q as { select: (s: string) => unknown }).select("numericId id"),
    );

    if (!currentPost) {
      return { next: null, previous: null };
    }

    const sortValue = Number(getCanonicalPostId(currentPost));
    if (!Number.isFinite(sortValue)) {
      return { next: null, previous: null };
    }

    const sortField = "id";

    // Rating filter: the readable set comes from the one policy source
    // (`readableRatings()` — safe + sketchy for anonymous visitors, + unsafe
    // for a session or API key). The visitor's own selection (`?ratings=` or
    // the legacy `?contentRating=`; the browser filter lives in localStorage,
    // so the client echoes it into the URL) can narrow that set, never widen
    // it, so prev/next can never point at a post the caller may not read or has
    // filtered out.
    const readable = readableRatings(await getRequestAccess());
    const effectiveRatings = narrowReadableRatings(readable, ratingSelection);

    // Ads are excluded from neighbour navigation, exactly like the related
    // posts / navigation queries.
    const neighbourFilter: Record<string, unknown> = {
      isAd: { $ne: true },
      contentRating: ratingsQueryFilter(effectiveRatings),
    };

    const nextPost = await Post.findOne({
      [sortField]: { $gt: sortValue },
      ...neighbourFilter,
    })
      .sort({ [sortField]: 1 })
      .select("numericId id");

    const previousPost = await Post.findOne({
      [sortField]: { $lt: sortValue },
      ...neighbourFilter,
    })
      .sort({ [sortField]: -1 })
      .select("numericId id");

    return {
      next: nextPost
        ? {
            // Kanonisch: URL-ID = post.id (id-first)
            id: getCanonicalPostId(nextPost),
            numericId: nextPost.numericId,
          }
        : null,
      previous: previousPost
        ? {
            id: getCanonicalPostId(previousPost),
            numericId: previousPost.numericId,
          }
        : null,
    };
  } catch (error) {
    console.error("Error finding adjacent posts:", error);
    return { next: null, previous: null };
  }
}

// Helper function to check if URL is localhost
function getAbsoluteImageUrl(relativeUrl: string): string {
  // If URL is already absolute, return unchanged
  if (relativeUrl.startsWith("http")) {
    return relativeUrl;
  }

  // Always use production URL for preview images, never localhost
  // This solves issues with missing previews during local development
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://f0ck.org";

  // Ensure URL starts with a slash
  const formattedRelativeUrl = relativeUrl.startsWith("/")
    ? relativeUrl
    : `/${relativeUrl}`;

  return `${baseUrl}${formattedRelativeUrl}`;
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const resolvedParams = await params;
  const { postData, gated } = await getPostGate(resolvedParams.id);

  if (!postData) {
    return {
      title: { absolute: `Post not found | ${siteConfig.name}` },
      description: `This post could not be found on ${siteConfig.name}`,
      robots: { index: false, follow: false },
    };
  }

  // Kanonisch: URL = post.id (Helper: id-first, nie _id in URL)
  const postId = getCanonicalPostId(postData);
  if (!postId) {
    return {
      title: { absolute: `Post not found | ${siteConfig.name}` },
      description: `This post could not be found on ${siteConfig.name}`,
      robots: { index: false, follow: false },
    };
  }

  // Only safe posts may expose their media in OG/Twitter previews and be
  // indexed. Sketchy is blurred for anonymous visitors and must stay out of
  // Google; unsafe stays gated (same as before). Gated/restricted pages get
  // the neutral default card and are marked noindex.
  const readable = !gated && postData.contentRating === "safe";
  // Video detection also covers legacy posts that only carry an `.mp4`/
  // `.webm`/`.mov` URL (no `meta.isVideo`), because those still deserve an
  // inline player preview.
  const isVideo = isVideoMedia({
    declared: postData.isVideo,
    format: postData.meta.format,
    url: postData.imageUrl,
  });
  // Per-post OG card for readable posts; the neutral default for gated ones
  // (the card route re-checks the read policy, this only keeps media out of
  // the HTML head).
  const ogSelection = selectPostOgImage({ postId, readable });
  const selectedImageUrl = getAbsoluteImageUrl(ogSelection.path);
  // A video keeps its real poster as `og:image`: scrapers use it as the
  // player poster, a rendered card would replace the actual frame. The
  // fallback chain in `loadPostData` can make `thumbnailUrl` identical to the
  // video URL — that would put an MP4 into `og:image`, so it is skipped.
  const posterUrl =
    postData.thumbnailUrl && postData.thumbnailUrl !== postData.imageUrl
      ? getAbsoluteImageUrl(postData.thumbnailUrl)
      : undefined;
  const imageUrl =
    readable && isVideo ? posterUrl || selectedImageUrl : selectedImageUrl;
  const videoUrl =
    readable && isVideo && postData.imageUrl
      ? getAbsoluteImageUrl(postData.imageUrl)
      : undefined;
  const postUrl = `${siteConfig.url}/post/${postId}`;
  const createdAt = postData.createdAt ? new Date(postData.createdAt).toISOString() : undefined;

  const metadata = generatePostMetadata({
    // Roher Titel (Dateiname-Erkennung passiert in generatePostMetadata)
    title: postData.title || `Image #${postId}`,
    description: postData.description || undefined,
    imageUrl,
    videoUrl,
    postId: postId.toString(),
    tags: postData.tags.map((t: { name: string }) => t.name),
    authorName: postData.author?.username,
    createdAt,
    updatedAt: createdAt,
    contentRating: postData.contentRating,
    isVideo,
    // Real container/dimensions for `og:video:type` + width/height.
    videoFormat: postData.meta.format || undefined,
    videoWidth: postData.meta.width || undefined,
    videoHeight: postData.meta.height || undefined,
  });

  return gated
    ? { ...metadata, robots: { index: false, follow: true } }
    : metadata;
}

export default async function PostPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolvedParams = await params;
  const resolvedSearchParams = await searchParams;
  const id = resolvedParams.id;

  // The visitor's rating selection is device-local (localStorage). The client
  // echoes it into the URL (`?ratings=`) when it needs server-rendered
  // neighbours; the legacy `?contentRating=` single value still works. Without
  // either, the full readable set is used (crawler/default behaviour).
  const ratingParam =
    resolvedSearchParams.ratings ?? resolvedSearchParams.contentRating;
  const ratingSelection = Array.isArray(ratingParam)
    ? ratingParam.join(",")
    : ratingParam;
  // Adjacent posts and the post itself are independent: run them together
  // instead of serialising two full DB round trips on every page view.
  const [adjacentPosts, gate] = await Promise.all([
    getAdjacentPosts(id, ratingSelection),
    getPostGate(id),
  ]);
  const { postData, gated, viewerAuthenticated } = gate;

  if (!postData) {
    notFound();
  }

  const postId = getCanonicalPostId(postData) ?? id;
  const postUrl = `${siteConfig.url}/post/${postId}`;
  const postTagNames = postData.tags.map((t: { name: string }) => t.name);
  const jsonLdTitle = cleanPostTitle({
    title: postData?.title,
    tags: postTagNames,
    authorName: postData?.author?.username,
    postId,
    isVideo: postData?.isVideo,
  });
  const jsonLdDescription = buildPostDescription({
    description: postData?.description,
    tags: postTagNames,
    isVideo: postData?.isVideo,
  });

  // Media-JSON-LD nur für indexierbare, tatsächlich vorhandene Medien:
  // unsafe/sketchy Posts bekommen KEIN ImageObject/VideoObject - und ein
  // gated Post (restricted + anonym) darf seine Media-URL nirgends ausgeben.
  const mediaJsonLd =
    !gated &&
    shouldEmitPostMediaJsonLd(postData?.contentRating, postData?.imageUrl)
      ? postData?.isVideo
        ? generateVideoObjectJsonLd({
            title: jsonLdTitle,
            description: jsonLdDescription,
            contentUrl: getAbsoluteImageUrl(postData!.imageUrl),
            pageUrl: postUrl,
            thumbnailUrl: postData?.thumbnailUrl
              ? getAbsoluteImageUrl(postData.thumbnailUrl)
              : getAbsoluteImageUrl(postData!.imageUrl),
            authorName: postData?.author?.username,
            datePublished: postData?.createdAt,
            dateModified: postData?.updatedAt,
            width: postData?.meta.width,
            height: postData?.meta.height,
            durationSeconds: postData?.meta.duration || undefined,
          })
        : generateImageObjectJsonLd({
            title: jsonLdTitle,
            description: jsonLdDescription,
            contentUrl: getAbsoluteImageUrl(postData!.imageUrl),
            pageUrl: postUrl,
            thumbnailUrl: postData?.thumbnailUrl
              ? getAbsoluteImageUrl(postData.thumbnailUrl)
              : getAbsoluteImageUrl(postData!.imageUrl),
            authorName: postData?.author?.username,
            datePublished: postData?.createdAt,
            dateModified: postData?.updatedAt,
            width: postData?.meta.width,
            height: postData?.meta.height,
          })
      : null;

  const loginHref = `/login?callbackUrl=${encodeURIComponent(
    `/post/${postId}`,
  )}`;

  return (
    <div className="min-h-screen flex flex-col">
      <JsonLdScript id="json-ld-post" data={mediaJsonLd} />
      <div className="container mx-auto px-4 py-4 max-w-6xl flex-grow">
        <div className="mt-2">
          <Suspense fallback={<div className="h-10" aria-hidden="true" />}>
          <PostNavigation
            currentId={id}
            nextPostId={
              adjacentPosts.next?.id ||
              adjacentPosts.next?.numericId?.toString()
            }
            previousPostId={
              adjacentPosts.previous?.id ||
              adjacentPosts.previous?.numericId?.toString()
            }
          />
        </Suspense>
        <div className="mt-6">
          {gated ? (
            // No read access ("unsafe" for any anonymous visitor): title only,
            // never the media. Identical markup for crawlers and anonymous
            // visitors (no UA branching).
            <div className="space-y-6">
              <h1 className="text-2xl font-bold break-words">
                {postData.title || "Untitled"}
              </h1>
              <div className="p-6 rounded-xl bg-yellow-50/60 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800/40 text-center">
                <p className="text-gray-700 dark:text-gray-200">
                  {RESTRICTED_VIEW_MESSAGE}
                </p>
                <Link
                  href={loginHref}
                  className="inline-block mt-3 px-4 py-2 rounded-lg text-sm font-medium bg-purple-600 text-white hover:bg-purple-500 transition-colors"
                >
                  Sign in to continue
                </Link>
              </div>
            </div>
          ) : (
            <>
              <PostDetails
                postId={id}
                initialUploader={postData.author}
                initialPost={toInitialPost(postData, {
                  redactMedia:
                    !viewerAuthenticated &&
                    postData.contentRating !== "safe",
                })}
                prevPostId={
                  adjacentPosts.previous?.id ??
                  adjacentPosts.previous?.numericId?.toString() ??
                  null
                }
                nextPostId={
                  adjacentPosts.next?.id ??
                  adjacentPosts.next?.numericId?.toString() ??
                  null
                }
                relatedSlot={
                  <Suspense
                    fallback={
                      <div
                        className="rounded-2xl border border-zinc-200 bg-white/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/50"
                        aria-hidden="true"
                      >
                        <div className="h-4 w-28 rounded bg-gray-200 dark:bg-zinc-700 animate-pulse" />
                        <div className="mt-3 grid grid-cols-3 gap-2">
                          {[0, 1, 2].map((i) => (
                            <div
                              key={i}
                              className="aspect-square rounded-lg bg-gray-200 dark:bg-zinc-800 animate-pulse"
                            />
                          ))}
                        </div>
                      </div>
                    }
                  >
                    <RelatedPosts postId={postId} variant="sidebar" />
                  </Suspense>
                }
              />
            </>
          )}
        </div>
        </div>
      </div>
      <Footer />
    </div>
  );
}
