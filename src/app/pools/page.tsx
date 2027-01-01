import { Suspense } from "react";
import { PoolsPage } from "./components/PoolsPage";
import type { PoolListItem } from "./components/PoolList";
import { Metadata } from "next";
import { siteConfig, getBaseUrl, generateCollectionPageJsonLd } from "../metadata";
import { getPoolsListJsonLd } from "@/lib/list-jsonld";
import { JsonLdScript } from "@/components/JsonLdScript";
import dbConnect from "@/lib/db/mongodb";
import Pool from "@/models/Pool";
import Post from "@/models/Post";
import {
  collectMissingPostIds,
  statsForPool,
} from "@/lib/pool-stats";
import { DEFAULT_CONTENT_RATING } from "@/lib/content-access";

// Static metadata keeps this page ISR/static-cached. Filtered URLs
// (`/pools?search=…`, `/pools?creator=…`) get `X-Robots-Tag: noindex, follow`
// in proxy.ts.
export const metadata: Metadata = {
  title: "Curated Pools & Collections",
  description:
    "Discover curated image, GIF and video collections on f0ck.org. Browse public pools by creator, topic and rating, collect your favorite posts and share themed collections.",
  keywords: [
    "image collections",
    "curated pools",
    "imageboard pools",
    "gif collections",
    "video collections",
    "f0ck.org pools",
  ],
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
  alternates: {
    canonical: `${siteConfig.url}/pools`,
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: "Curated Pools & Collections | f0ck.org",
    description:
      "Discover curated image, GIF and video collections on f0ck.org. Browse public pools by creator, topic and rating.",
    type: "website",
    siteName: siteConfig.name,
    locale: siteConfig.locale,
    url: `${siteConfig.url}/pools`,
    images: [
      {
        url: `${siteConfig.url}${siteConfig.ogImage}`,
        width: 1200,
        height: 630,
        alt: "Curated Pools & Collections on f0ck.org",
      },
    ],
  },
};

// ISR: the ItemList in the JSON-LD and the server-rendered first page must not
// freeze from deploy day.
export const revalidate = 3600;

/** Number of pools rendered into the server HTML (= page size of the list). */
const INITIAL_POOLS_LIMIT = 24;

interface InitialPoolsResult {
  pools: PoolListItem[];
  totalPages: number;
}

/** Shape of a lean Pool document after `populate("creator")`. */
interface LeanPoolDoc {
  _id?: unknown;
  name?: string;
  description?: string;
  coverImage?: string | null;
  contentRating?: string | null;
  isPublic?: boolean | null;
  posts?: unknown[] | null;
  contributors?: unknown[] | null;
  stats?: { views?: number | null } | null;
  createdAt?: Date | string | null;
  updatedAt?: Date | string | null;
  creator?: { username?: string | null; isPremium?: boolean | null } | null;
}

function toIsoString(value: unknown): string {
  const date =
    value instanceof Date
      ? value
      : new Date(
          typeof value === "string" || typeof value === "number"
            ? value
            : Date.now(),
        );
  return Number.isNaN(date.getTime())
    ? new Date(0).toISOString()
    : date.toISOString();
}

/**
 * Fetches the first page of public pools on the server so `/pools` is not an
 * empty shell for crawlers.
 *
 * Same rules as `GET /api/pools` for an anonymous visitor:
 *   - `isPublic: true`
 *   - only `contentRating: "safe"` (sketchy/unsafe need a session)
 *   - newest first
 *
 * Failures are swallowed (a build-time prerender without Mongo must not break
 * the page) and simply yield no server-rendered pools.
 */
async function getInitialPools(): Promise<InitialPoolsResult> {
  try {
    await dbConnect();

    const query = {
      isPublic: true,
      contentRating: DEFAULT_CONTENT_RATING,
    };

    const [docs, totalPools] = await Promise.all([
      Pool.find(query)
        .populate("creator", "username isPremium")
        .sort({ createdAt: -1 })
        .limit(INITIAL_POOLS_LIMIT)
        .lean()
        .exec(),
      Pool.countDocuments(query),
    ]);

    // Real newItemsToday/newItemsThisWeek (same definition as the API routes):
    // one Post lookup covers legacy pools without an addedAt stamp.
    const now = new Date();
    const missingIds = collectMissingPostIds(docs as unknown as LeanPoolDoc[]);
    const createdAtById = new Map<string, Date>();
    if (missingIds.length > 0) {
      const legacyPosts = await Post.find({ _id: { $in: missingIds } })
        .select("createdAt")
        .lean();
      for (const post of legacyPosts) {
        if (post.createdAt) createdAtById.set(post._id.toString(), post.createdAt);
      }
    }
    const statsByPoolId = new Map(
      (docs as unknown as LeanPoolDoc[]).map((pool) => [
        String(pool._id),
        statsForPool(pool, createdAtById, now),
      ]),
    );

    const pools = (docs as unknown as LeanPoolDoc[])
      .map((pool): PoolListItem | null => {
        if (!pool._id) return null;
        const id = String(pool._id);
        const updatedAt = toIsoString(pool.updatedAt ?? pool.createdAt);

        return {
          id,
          name: pool.name?.trim() || "Untitled pool",
          description: pool.description || "",
          thumbnail: pool.coverImage || "",
          thumbnails: (pool.posts ?? [])
            .slice(0, 4)
            .map((post) => `/api/posts/${String(post)}/thumbnail`),
          itemCount: pool.posts?.length ?? 0,
          viewCount: pool.stats?.views ?? 0,
          // The query is pinned to the anonymous rating.
          contentRating:
            (pool.contentRating as PoolListItem["contentRating"] | undefined) ??
            DEFAULT_CONTENT_RATING,
          isPublic: pool.isPublic !== false,
          creator: {
            name: pool.creator?.username || "anonymous",
            isPremium: pool.creator?.isPremium === true,
          },
          createdAt: toIsoString(pool.createdAt),
          updatedAt,
          lastItemAddedAt: updatedAt,
          newItemsToday: statsByPoolId.get(id)?.newItemsToday ?? 0,
          newItemsThisWeek: statsByPoolId.get(id)?.newItemsThisWeek ?? 0,
          contributors: pool.contributors?.length || 1,
        };
      })
      .filter((pool): pool is PoolListItem => pool !== null);

    return {
      pools,
      totalPages: Math.max(1, Math.ceil(totalPools / INITIAL_POOLS_LIMIT)),
    };
  } catch (error) {
    console.warn("Server-side pool prefetch failed for /pools:", error);
    if (process.env.NEXT_PHASE !== "phase-production-build") throw error;
    return { pools: [], totalPages: 1 };
  }
}

export default async function Pools() {
  const [data, initial] = await Promise.all([
    getPoolsListJsonLd(),
    getInitialPools(),
  ]);
  const jsonLd = generateCollectionPageJsonLd({
    name: `Pools | ${siteConfig.name}`,
    description: "Browse and discover content collections on f0ck.org",
    url: `${getBaseUrl()}/pools`,
    items: data.items,
    numberOfItems: data.numberOfItems,
  });

  return (
    <>
      <JsonLdScript id="json-ld-pools" data={jsonLd} />
      <header className="container mx-auto px-4 pt-6">
        <h1 className="font-[family-name:var(--font-space-grotesk)] text-2xl font-semibold text-gray-900 md:text-3xl dark:text-gray-100">
          Curated Pools &amp; Collections
        </h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          Browse public image, GIF and video collections on f0ck.org — curated
          by the community and sorted by topic, creator and popularity.
        </p>
      </header>
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="w-6 h-6 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" /></div>}>
        <PoolsPage
          initialPools={initial.pools}
          initialTotalPages={initial.totalPages}
        />
      </Suspense>
    </>
  );
}
