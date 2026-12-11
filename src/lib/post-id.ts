/**
 * Canonical Post-ID helpers.
 *
 * KANONISCHE REGEL (single source of truth):
 * - URL = post.id (Number-Feld `id`)
 * - Lookup-Reihenfolge = id → numericId → _id
 * - `numericId` ist ein Legacy-Spiegel von `id` (soll langfristig == id sein).
 * - `_id` (ObjectId) darf NIEMALS in einer öffentlichen URL erscheinen.
 *
 * Alle Linkbauer, generateMetadata, Sitemap und Notifications MÜSSEN diese
 * Helper benutzen (id-first, nie numericId-first, nie _id in URL).
 */

import mongoose from "mongoose";

export interface PostLike {
  id?: number | string | null;
  numericId?: number | string | null;
  _id?: unknown;
}

/** Kanonische Post-ID für URLs: `id` zuerst, dann Legacy-`numericId`. Nie `_id`. */
export function getCanonicalPostId(
  post: PostLike | null | undefined,
): string | null {
  if (!post) return null;
  const id = post.id ?? post.numericId;
  if (id === null || id === undefined || id === "") return null;
  return String(id);
}

/** True wenn der String wie eine numerische Post-Route-ID aussieht. */
export function isNumericPostRouteId(value: string): boolean {
  if (!value) return false;
  return /^\d+$/.test(value.trim());
}

/** True wenn der String eine Mongo-ObjectId ist (strikt 24 Hex-Zeichen). */
export function isObjectIdString(value: string): boolean {
  const v = (value ?? "").trim();
  return /^[a-f\d]{24}$/i.test(v) && mongoose.Types.ObjectId.isValid(v);
}

export type PostLookupKind = "id" | "numericId" | "_id" | "none";

/** Klassifiziert eine Routen-ID nach der kanonischen Lookup-Reihenfolge. */
export function classifyPostRouteId(value: string): PostLookupKind {
  const v = (value ?? "").trim();
  if (!v) return "none";
  if (isNumericPostRouteId(v)) return "id"; // numerisch → zuerst `id`-Feld
  if (isObjectIdString(v)) return "_id";
  return "none";
}

/**
 * Findet einen Post nach der kanonischen Reihenfolge id → numericId → _id.
 * - Numerische Route-ID: erst `{ id }`, dann `{ numericId }`.
 * - ObjectId-String (24 Hex): `{ _id }`.
 * Gibt `null` zurück wenn nichts gefunden wurde.
 *
 * `queryEnhancer` erhält die Mongoose-Query (für .populate/.select/.lean)
 * und muss sie (ggf. modifiziert) zurückgeben.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function findPostByAnyId<T = any>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  PostModel: any,
  rawId: string | number | null | undefined,
  queryEnhancer?: (query: unknown) => unknown,
): Promise<T | null> {
  if (rawId === null || rawId === undefined) return null;
  const v = String(rawId).trim();
  if (!v) return null;

  const run = async (query: unknown): Promise<T | null> => {
    const q = queryEnhancer ? queryEnhancer(query) : query;
    const awaitable = q as Promise<T | null> | { exec: () => Promise<T | null> };
    if (
      awaitable &&
      typeof (awaitable as { exec?: unknown }).exec === "function"
    ) {
      return await (awaitable as { exec: () => Promise<T | null> }).exec();
    }
    return (await q) as T | null;
  };

  if (isNumericPostRouteId(v)) {
    const n = parseInt(v, 10);
    const byId = await run(PostModel.findOne({ id: n }));
    if (byId) return byId;
    return await run(PostModel.findOne({ numericId: n }));
  }

  if (isObjectIdString(v)) {
    return await run(PostModel.findOne({ _id: v }));
  }

  return null;
}

/**
 * Baut den kanonischen Pfad zu einem Post. Gibt "/posts" als sicheren
 * Fallback zurück wenn keine kanonische ID ableitbar ist.
 */
export function postPath(post: PostLike | null | undefined): string {
  const id = getCanonicalPostId(post);
  return id ? `/post/${id}` : "/posts";
}

/** Baut die kanonische absolute Post-URL. */
export function postUrl(
  post: PostLike | null | undefined,
  baseUrl: string,
): string {
  const id = getCanonicalPostId(post);
  return id ? `${baseUrl}/post/${id}` : `${baseUrl}/posts`;
}
