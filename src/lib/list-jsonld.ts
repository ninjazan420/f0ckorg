/**
 * Server-seitige Daten für die JSON-LD ItemList der Listen-Seiten
 * (/posts, /tags, /users, /pools, /f0ck/blog).
 *
 * Jede Funktion liefert NUR echte DB-Werte und schluckt Fehler: wenn Mongo
 * nicht erreichbar ist (z. B. beim `next build`), fallen die Seiten auf ein
 * CollectionPage ohne `mainEntity` zurück statt den Build zu killen.
 *
 * Es werden bewusst KEINE Zähler erfunden: `numberOfItems` ist immer ein
 * echtes `countDocuments()`-Ergebnis.
 */

import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Tag from "@/models/Tag";
import Pool from "@/models/Pool";
import User from "@/models/User";
import Blog from "@/models/Blog";
import { getCanonicalPostId } from "@/lib/post-id";
import { getBaseUrl } from "@/app/metadata";

/** Maximale Anzahl an ItemList-Einträgen pro Liste (erste Seite). */
export const LIST_ITEM_LIMIT = 10;

export interface ListJsonLdItem {
  name: string;
  url: string;
}

export interface ListJsonLdData {
  items: ListJsonLdItem[];
  numberOfItems: number;
}

const EMPTY: ListJsonLdData = { items: [], numberOfItems: 0 };

function postItem(post: {
  id?: number | string | null;
  numericId?: number | string | null;
  _id?: unknown;
  title?: string;
}): ListJsonLdItem | null {
  const postId = getCanonicalPostId(post);
  if (!postId) return null;
  return {
    name: post.title || `Post #${postId}`,
    url: `${getBaseUrl()}/post/${postId}`,
  };
}

export async function getPostsListJsonLd(): Promise<ListJsonLdData> {
  try {
    await dbConnect();
    const [posts, numberOfItems] = await Promise.all([
      Post.find({ contentRating: { $ne: "unsafe" } }, {
        id: 1,
        numericId: 1,
        title: 1,
      })
        .sort({ id: -1 })
        .limit(LIST_ITEM_LIMIT)
        .lean()
        .exec(),
      Post.countDocuments({ contentRating: { $ne: "unsafe" } }),
    ]);

    return {
      items: posts
        .map(postItem)
        .filter((item): item is ListJsonLdItem => item !== null),
      numberOfItems,
    };
  } catch (error) {
    console.warn("JSON-LD list fetch failed for /posts:", error);
    return EMPTY;
  }
}

export async function getTagsListJsonLd(): Promise<ListJsonLdData> {
  try {
    await dbConnect();
    const [tags, numberOfItems] = await Promise.all([
      Tag.find({}, { name: 1 }).sort({ postsCount: -1 }).limit(LIST_ITEM_LIMIT).lean().exec(),
      Tag.countDocuments({}),
    ]);

    return {
      items: tags
        .filter((tag) => !!tag.name)
        .map((tag) => ({
          name: tag.name,
          url: `${getBaseUrl()}/tag/${encodeURIComponent(tag.name)}`,
        })),
      numberOfItems,
    };
  } catch (error) {
    console.warn("JSON-LD list fetch failed for /tags:", error);
    return EMPTY;
  }
}

export async function getUsersListJsonLd(): Promise<ListJsonLdData> {
  try {
    await dbConnect();
    const filter = {
      "privacySettings.isProfilePrivate": { $ne: true },
      role: { $ne: "banned" },
    };
    const [users, numberOfItems] = await Promise.all([
      User.find(filter, { username: 1 })
        .sort({ updatedAt: -1 })
        .limit(LIST_ITEM_LIMIT)
        .lean()
        .exec(),
      User.countDocuments(filter),
    ]);

    return {
      items: users
        .filter((user) => !!user.username)
        .map((user) => ({
          name: user.username,
          url: `${getBaseUrl()}/user/${encodeURIComponent(user.username)}`,
        })),
      numberOfItems,
    };
  } catch (error) {
    console.warn("JSON-LD list fetch failed for /users:", error);
    return EMPTY;
  }
}

export async function getPoolsListJsonLd(): Promise<ListJsonLdData> {
  try {
    await dbConnect();
    const [pools, numberOfItems] = await Promise.all([
      Pool.find({ isPublic: true }, { name: 1 })
        .sort({ updatedAt: -1 })
        .limit(LIST_ITEM_LIMIT)
        .lean()
        .exec(),
      Pool.countDocuments({ isPublic: true }),
    ]);

    return {
      items: pools
        .filter((pool) => !!pool._id)
        .map((pool) => ({
          name: pool.name || "Pool",
          url: `${getBaseUrl()}/pool/${pool._id.toString()}`,
        })),
      numberOfItems,
    };
  } catch (error) {
    console.warn("JSON-LD list fetch failed for /pools:", error);
    return EMPTY;
  }
}

export async function getBlogListJsonLd(): Promise<ListJsonLdData> {
  try {
    await dbConnect();
    const [posts, numberOfItems] = await Promise.all([
      Blog.find({ published: true }, { title: 1, slug: 1 })
        .sort({ updatedAt: -1 })
        .limit(LIST_ITEM_LIMIT)
        .lean()
        .exec(),
      Blog.countDocuments({ published: true }),
    ]);

    return {
      items: posts
        .filter((post) => !!post.slug)
        .map((post) => ({
          name: post.title || post.slug,
          url: `${getBaseUrl()}/f0ck/blog/${encodeURIComponent(post.slug)}`,
        })),
      numberOfItems,
    };
  } catch (error) {
    console.warn("JSON-LD list fetch failed for /f0ck/blog:", error);
    return EMPTY;
  }
}
