import {
  InitialPostsGrid,
  PostsPage,
  type InitialPost,
} from "./components/PostsPage";
import { Metadata } from "next";
import { siteConfig, getBaseUrl, generateCollectionPageJsonLd } from "../metadata";
import { getPostsListJsonLd } from "@/lib/list-jsonld";
import { JsonLdScript } from "@/components/JsonLdScript";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { generateAdToken } from "@/lib/ad-token";
import { PostsWithTagCheck } from "./components/PostsWithTagCheck";
import { PostStatsUpdater } from "./components/PostStatsUpdater";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import { getCanonicalPostId } from "@/lib/post-id";
import { HIDDEN_UPLOADS_AUTHOR_FILTER } from "@/lib/post-visibility";
import {
  normalizeContentRating,
  readableRatings,
  ratingsQueryFilter,
  resolveContentAccess,
} from "@/lib/content-access";

// ISR: die ItemList im JSON-LD soll nicht seit dem Deploy einfrieren.
export const revalidate = 3600;

/**
 * Number of posts rendered in the server HTML. Mirrors `POSTS_PER_PAGE` in
 * `./components/PostGrid` (kept as a local constant because that value lives
 * in a client module).
 */
const INITIAL_POSTS_LIMIT = 28;

type SearchParamValue = string | string[] | undefined;

type PostsSearchParams = {
  page?: SearchParamValue;
  tag?: SearchParamValue;
} & Record<string, SearchParamValue>;

/**
 * Query params that turn `/posts` into a filtered view. A filtered list is not
 * a separate indexable page, so those URLs keep the plain `/posts` canonical
 * instead of paginating away from the page Google should index.
 */
const FILTER_PARAMS = [
  "tag",
  "search",
  "author",
  "uploader",
  "commenter",
  "minLikes",
  "dateFrom",
  "dateTo",
  "sortBy",
  "contentRating",
  "liked_by",
  "liked",
  "favorited_by",
  "favorited",
  "disliked_by",
  "disliked",
] as const;

function firstParamValue(value: SearchParamValue): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * `?page=N` → N, never below 1. Missing or unparsable values are page 1, which
 * is what the list showed before pagination was reflected in the metadata.
 */
function parsePageParam(searchParams?: PostsSearchParams): number {
  const raw = firstParamValue(searchParams?.page);
  if (!raw) return 1;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return parsed;
}

function hasActiveFilter(searchParams?: PostsSearchParams): boolean {
  return FILTER_PARAMS.some((key) =>
    Array.isArray(searchParams?.[key])
      ? (searchParams[key] as string[]).some((entry) => Boolean(entry))
      : Boolean(searchParams?.[key]),
  );
}

/**
 * Canonical for the list.
 *
 * `/posts?page=1` stays `/posts`, `/posts?page=N` canonicalises to itself (so
 * pages 2..N stop being "duplicate of page 1" and can be indexed), and any
 * filtered view points back at `/posts`.
 */
function getPostsCanonical(searchParams?: PostsSearchParams): string {
  if (hasActiveFilter(searchParams)) return `${siteConfig.url}/posts`;
  const page = parsePageParam(searchParams);
  return page > 1 ? `${siteConfig.url}/posts?page=${page}` : `${siteConfig.url}/posts`;
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams?: Promise<PostsSearchParams>;
}): Promise<Metadata> {
  const sp = (await searchParams) ?? {};
  const filtered = hasActiveFilter(sp);

  const canonical = getPostsCanonical(sp);
  return {
    title: "Browse Images, GIFs & Videos",
    description:
      "Browse thousands of free images, GIFs and videos on f0ck.org - filter by tag, uploader, rating or search. No account needed for safe content.",
    keywords: [
      "anonymous imageboard",
      "browse images",
      "browse gifs",
      "browse videos",
      "imageboard",
      "tags",
      "f0ck.org posts",
    ],
    alternates: {
      canonical,
      types: {
        "application/rss+xml": `${siteConfig.url}/posts/rss.xml`,
      },
    },
    robots: filtered
      ? { index: false, follow: true }
      : { index: true, follow: true },
    icons: {
      icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
    },
    openGraph: {
      title: "Browse Images, GIFs & Videos | f0ck.org",
      description:
        "Browse thousands of free images, GIFs and videos on f0ck.org - filter by tag, uploader, rating or search. No account needed for safe content.",
      type: "website",
      siteName: siteConfig.name,
      locale: siteConfig.locale,
      url: canonical,
      images: [
        {
          url: `${siteConfig.url}${siteConfig.ogImage}`,
          width: 1200,
          height: 630,
          alt: "Browse images, GIFs and videos on f0ck.org",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "Browse Images, GIFs & Videos | f0ck.org",
      description:
        "Browse thousands of free images, GIFs and videos on f0ck.org - filter by tag, uploader, rating or search.",
      images: [`${siteConfig.url}${siteConfig.ogImage}`],
    },
  };
}

interface InitialPostsResult {
  posts: InitialPost[];
  totalPages: number;
  /** True when the caller has a session/API key (not an anonymous crawler). */
  authenticated: boolean;
  /**
   * False when the count could not be read (DB unreachable). The out-of-range
   * `notFound()` must not fire on a guess: a transient DB failure would 404
   * valid pages 2..N and drop them out of the index.
   */
  totalPagesKnown: boolean;
}

/**
 * Fetches the requested page of the public list on the server so the page is
 * not an empty shell for crawlers (page 1 used to be all that was rendered, so
 * `/posts?page=2` shipped only a couple of `/post/` links).
 *
 * Same rules as the client list (`/api/feed`): the ratings the caller may read
 * (`safe` + `sketchy` for anonymous visitors, including `unsafe` with a
 * session), pinned posts first, newest first, and no uploads of private /
 * upload-hidden authors. Page 1 also takes one sponsored post, which replaces
 * a normal tile instead of adding one (mirrors the API's ad mixing).
 *
 * Failures are swallowed (build-time prerender without Mongo must not break
 * the page) and simply yield no server-rendered posts.
 */
async function getInitialPosts(page: number): Promise<InitialPostsResult> {
  try {
    await dbConnect();

    const access = await resolveContentAccess();
    const authenticated = access.authenticated;
    const readable = ratingsQueryFilter(readableRatings(access));

    // Explicit "Show uploads" off hides authors globally. A private profile
    // alone only hides the profile page - its public posts stay in the feed.
    const hiddenAuthors = await User.find(HIDDEN_UPLOADS_AUTHOR_FILTER)
      .select("_id")
      .lean()
      .exec();

    const hiddenAuthorIds = hiddenAuthors
      .map((user) => user._id)
      .filter(Boolean);

    const query: Record<string, unknown> = {
      contentRating: readable,
      isAd: { $ne: true },
    };
    if (hiddenAuthorIds.length > 0) {
      query.author = { $nin: hiddenAuthorIds };
    }

    // Page 1 of the client list gets one ad mixed in (see /api/feed), so the
    // server-rendered first page must do the same - otherwise the ad only ever
    // appears from page 2 on. The ad *replaces* one normal post instead of
    // being added, so the grid keeps exactly `INITIAL_POSTS_LIMIT` tiles and
    // the page height never changes.
    const adDocs =
      page === 1
        ? await Post.find({ ...query, isAd: true })
            .select({
              id: 1,
              numericId: 1,
              title: 1,
              thumbnailUrl: 1,
              imageUrl: 1,
              contentRating: 1,
              stats: 1,
              meta: 1,
              isPinned: 1,
              tags: 1,
              _id: 0,
            })
            .sort({ id: -1 })
            .limit(1)
            .lean()
            .exec()
        : [];

    const normalPostsLimit = INITIAL_POSTS_LIMIT - adDocs.length;

    const [docs, totalPosts] = await Promise.all([
      Post.find(query)
        .select({
          id: 1,
          numericId: 1,
          title: 1,
          thumbnailUrl: 1,
          imageUrl: 1,
          contentRating: 1,
          stats: 1,
          meta: 1,
          isPinned: 1,
          tags: 1,
          _id: 0,
        })
        .sort({ isPinned: -1, id: -1 })
        // The sort above is a stable, total order, so `skip` lands on exactly
        // the same posts the client's `offset` request would return.
        .skip(Math.max(0, (page - 1) * INITIAL_POSTS_LIMIT))
        .limit(normalPostsLimit)
        .lean()
        .exec(),
      Post.countDocuments(query),
    ]);

    const posts = docs
      .map((post) => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;

        const title = post.title?.trim() || `Post #${postId}`;
        const thumbnail = post.thumbnailUrl || post.imageUrl || "";

        const initialPost: InitialPost = {
          id: postId,
          title,
          thumbnail,
          imageUrl: post.imageUrl || "",
          // Each tile keeps its own rating; `readable` only filtered the query.
          contentRating: normalizeContentRating(post.contentRating),
          likes: post.stats?.likes ?? 0,
          comments: post.stats?.comments ?? 0,
          favorites: post.stats?.favorites ?? 0,
          mediaType: post.meta?.isVideo
            ? "video"
            : post.meta?.format === "gif"
              ? "gif"
              : "image",
          isPinned: post.isPinned || false,
          tags: Array.isArray(post.tags) ? post.tags.filter(Boolean) : [],
        };
        return initialPost;
      })
      .filter((post): post is InitialPost => post !== null);

    // Mix one ad into the first page, at the same kind of random position the
    // API uses (never before the first two tiles). The tile links to the
    // rotating token URL, so the ad post's numeric id never appears in a link.
    if (adDocs.length > 0) {
      const ad = adDocs[0];
      const adNumericId = getCanonicalPostId(ad);
      if (adNumericId && /^\d+$/.test(adNumericId)) {
        const adPost: InitialPost = {
          // Keep the numeric id: `data-post-id`/`data-like-count` must match
          // the real post so the stats updater keeps working. Only the link
          // goes through the opaque token.
          id: adNumericId,
          adUrl: `/post/${generateAdToken(Number(adNumericId))}`,
          isAd: true,
          title: (ad.title || "").trim() || "Sponsored",
          thumbnail: ad.thumbnailUrl || ad.imageUrl || "",
          imageUrl: ad.imageUrl || "",
          contentRating: normalizeContentRating(ad.contentRating),
          likes: ad.stats?.likes ?? 0,
          comments: ad.stats?.comments ?? 0,
          favorites: ad.stats?.favorites ?? 0,
          mediaType: ad.meta?.isVideo
            ? "video"
            : ad.meta?.format === "gif"
              ? "gif"
              : "image",
          isPinned: false,
          tags: Array.isArray(ad.tags) ? ad.tags.filter(Boolean) : [],
        };

        const pinnedCount = posts.filter((post) => post.isPinned).length;
        const minPosition = Math.max(pinnedCount, 2);
        const maxPosition = posts.length;
        const position =
          maxPosition > minPosition
            ? minPosition + Math.floor(Math.random() * (maxPosition - minPosition + 1))
            : maxPosition;
        posts.splice(position, 0, adPost);
      }
    }

    return {
      posts,
      totalPages: Math.max(1, Math.ceil(totalPosts / INITIAL_POSTS_LIMIT)),
      totalPagesKnown: true,
      authenticated,
    };
  } catch (error) {
    console.warn("Server-side posts prefetch failed for /posts:", error);
    if (process.env.NEXT_PHASE !== "phase-production-build") throw error;
    return { posts: [], totalPages: 1, totalPagesKnown: false, authenticated: false };
  }
}

export default async function Posts({
  searchParams,
}: {
  searchParams: Promise<PostsSearchParams>;
}) {
  const sp = (await searchParams) ?? {};
  const requestedPage = parsePageParam(sp);

  const [data, initial] = await Promise.all([
    getPostsListJsonLd(),
    getInitialPosts(requestedPage),
  ]);

  // An out-of-range page used to answer 200 with an empty grid, which Google
  // files as a soft 404. Only the unfiltered list knows its page count here;
  // filtered views keep the client-side behaviour.
  if (
    !hasActiveFilter(sp) &&
    initial.totalPagesKnown &&
    requestedPage > initial.totalPages
  ) {
    notFound();
  }

  // Clamp into the real range. A page past the end already produced no posts,
  // so nothing has to be re-fetched; only the rendered page number matters.
  const page = initial.totalPagesKnown
    ? Math.min(requestedPage, initial.totalPages)
    : requestedPage;

  const jsonLd = generateCollectionPageJsonLd({
    name: `Posts | ${siteConfig.name}`,
    description: "Browse and discover content on f0ck.org",
    url: `${getBaseUrl()}/posts`,
    items: data.items,
    numberOfItems: data.numberOfItems,
  });

  return (
    <>
      <h1 className="sr-only">Browse Images, GIFs &amp; Videos</h1>
      <JsonLdScript id="json-ld-posts" data={jsonLd} />

      <Suspense
        fallback={
          // Identical markup to the interactive list's initial state, so the
          // first server paint and the hydrated view match (no blank shell).
          <div className="container mx-auto px-4 pt-4">
            <InitialPostsGrid
              posts={initial.posts}
              blurRestricted={!initial.authenticated}
            />
          </div>
        }
      >
        <PostsWithTagCheck>
          <PostsPage
            initialPosts={initial.posts}
            initialPage={page}
            initialTotalPages={initial.totalPages}
            viewerAuthenticated={initial.authenticated}
          />
          <PostStatsUpdater />
        </PostsWithTagCheck>
      </Suspense>
    </>
  );
}
