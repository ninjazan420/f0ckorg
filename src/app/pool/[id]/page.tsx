import { Metadata } from "next";
import { siteConfig, generateMetadata as buildMeta, getBaseUrl } from "@/app/metadata";
import { generateCollectionPageJsonLd } from "@/app/metadata";
import dbConnect from "@/lib/db/mongodb";
import PoolModel from "@/models/Pool";
import Post from "@/models/Post";
import { getCanonicalPostId, isObjectIdString } from "@/lib/post-id";
import { PoolDetails } from "./PoolDetails";
import { notFound } from "next/navigation";
import { PoolNavigation } from "../components/PoolNavigation";
import { JsonLdScript } from "@/components/JsonLdScript";

interface Props {
  params: Promise<{ id: string }>;
}

type PoolListItem = { name: string; url: string };

async function getPool(id: string) {
  try {
    await dbConnect();
    if (!isObjectIdString(id)) return null;
    return await PoolModel.findById(id).lean().exec();
  } catch (error) {
    console.error("Error fetching pool:", error);
    return null;
  }
}

/**
 * First page of the pool's posts as real ItemList entries.
 * Private/unsafe content is filtered out — an ItemList must only advertise
 * URLs that are actually publicly indexable.
 */
async function getPoolItems(id: string): Promise<PoolListItem[]> {
  try {
    await dbConnect();
    if (!isObjectIdString(id)) return [];

    const pool = await PoolModel.findById(id).select("posts").lean().exec();
    const rawPostIds: unknown[] = pool?.posts ?? [];
    const postIds = rawPostIds.map((post) => String(post));
    if (postIds.length === 0) return [];

    const posts = await Post.find(
      { _id: { $in: postIds }, contentRating: { $ne: "unsafe" } },
      { id: 1, numericId: 1, title: 1 },
    )
      .limit(10)
      .lean()
      .exec();

    // `$in` liefert keine garantierte Reihenfolge — Pool-Reihenfolge
    // wird hier wiederhergestellt.
    const byId = new Map<string, (typeof posts)[number]>();
    for (const post of posts) byId.set(post._id.toString(), post);

    const items: PoolListItem[] = [];
    for (const postId of postIds) {
      const post = byId.get(postId);
      if (!post) continue;
      const canonicalId = getCanonicalPostId(post);
      if (!canonicalId) continue;
      items.push({
        name: post.title || `Post #${canonicalId}`,
        url: `${getBaseUrl()}/post/${canonicalId}`,
      });
      if (items.length >= 10) break;
    }
    return items;
  } catch (error) {
    console.warn("Error fetching pool items for JSON-LD:", error);
    return [];
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;

  try {
    const pool = await getPool(id);

    if (!pool) {
      return {
        title: "Pool Not Found",
        robots: { index: false, follow: false },
      };
    }

    const description = pool.description
      ? `${pool.description} | ${pool.posts?.length || 0} items`
      : `Browse ${pool.posts?.length || 0} items in ${pool.name} on ${siteConfig.name}`;

    return buildMeta({
      title: pool.name,
      description,
      canonicalUrl: `${process.env.NEXT_PUBLIC_BASE_URL || "https://f0ck.org"}/pool/${id}`,
      ogImage: pool.coverImage || undefined,
    });
  } catch (error) {
    console.error("Error generating pool metadata:", error);
    return {
      title: "Pool Not Found",
      robots: { index: false, follow: false },
    };
  }
}

export default async function Pool({ params }: Props) {
  const { id } = await params;

  const pool = await getPool(id);
  if (!pool) {
    notFound();
  }

  // Only public pools are advertised in structured data. A private pool is
  // not meant for crawlers, so it must not leak its item list into JSON-LD.
  let jsonLd: Record<string, unknown> | null = null;
  try {
    if (pool && pool.isPublic !== false) {
      const items = await getPoolItems(id);
      const itemCount = pool.posts?.length || 0;
      jsonLd = generateCollectionPageJsonLd({
        name: pool.name,
        description: pool.description
          ? `${pool.description} | ${itemCount} items`
          : `Browse ${itemCount} items in ${pool.name} on ${siteConfig.name}`,
        url: `${getBaseUrl()}/pool/${id}`,
        items,
        numberOfItems: itemCount,
      });
    }
  } catch (error) {
    console.warn("Error building pool JSON-LD:", error);
    jsonLd = null;
  }

  return (
    <div className="container mx-auto px-4 py-6 space-y-6">
      <JsonLdScript id="json-ld-pool" data={jsonLd} />
      <PoolNavigation currentId={id} />
      <PoolDetails poolId={id} />
    </div>
  );
}
