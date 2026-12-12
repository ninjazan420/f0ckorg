import { hashBands, hammingDistance } from "@/lib/image-hash";
import { getCanonicalPostId } from "@/lib/post-id";
import Post from "@/models/Post";
import ImageHashBlocklist from "@/models/ImageHashBlocklist";

/** Hash distance at or below which two uploads count as the same image. */
export const DUPLICATE_DISTANCE = 8;
/** Blocklisted hashes are matched more strictly (same image, not similar). */
export const BLOCKLIST_DISTANCE = 6;
/** How many band candidates are compared before giving up. */
const CANDIDATE_LIMIT = 200;

export interface BlockedHashMatch {
  hash: string;
  reason: string;
}

export interface DuplicatePostMatch {
  postId: number | string;
  title: string;
  thumbnailUrl: string;
  distance: number;
}

export async function findBlockedHash(
  hash: string,
): Promise<BlockedHashMatch | null> {
  const bands = hashBands(hash);
  if (bands.length === 0) return null;
  const candidates = await ImageHashBlocklist.find({
    active: true,
    bands: { $in: bands },
  })
    .select({ hash: 1, reason: 1, _id: 0 })
    .limit(CANDIDATE_LIMIT)
    .lean();

  for (const candidate of candidates) {
    if (hammingDistance(candidate.hash, hash) <= BLOCKLIST_DISTANCE) {
      return { hash: candidate.hash, reason: candidate.reason || "blocked" };
    }
  }
  return null;
}

export async function findNearDuplicatePost(
  hash: string,
  options: { excludePostId?: number | string } = {},
): Promise<DuplicatePostMatch | null> {
  const bands = hashBands(hash);
  if (bands.length === 0) return null;

  const query: Record<string, unknown> = {
    "meta.imageHashBands": { $in: bands },
  };
  if (options.excludePostId !== undefined) {
    query.id = { $ne: Number(options.excludePostId) };
  }

  const candidates = await Post.find(query)
    .select({
      id: 1,
      numericId: 1,
      title: 1,
      thumbnailUrl: 1,
      "meta.imageHash": 1,
      _id: 0,
    })
    .limit(CANDIDATE_LIMIT)
    .lean();

  let best: DuplicatePostMatch | null = null;
  for (const candidate of candidates) {
    const existing = candidate.meta?.imageHash;
    if (!existing) continue;
    const distance = hammingDistance(existing, hash);
    if (distance > DUPLICATE_DISTANCE) continue;
    const postId = getCanonicalPostId(candidate);
    if (!postId) continue;
    if (!best || distance < best.distance) {
      best = {
        postId,
        title: candidate.title || `Post #${postId}`,
        thumbnailUrl: candidate.thumbnailUrl || "",
        distance,
      };
    }
  }
  return best;
}

export interface UploadHashCheck {
  blocked: BlockedHashMatch | null;
  duplicate: DuplicatePostMatch | null;
}

export async function checkUploadHash(
  hash: string,
  options: { excludePostId?: number | string } = {},
): Promise<UploadHashCheck> {
  const [blocked, duplicate] = await Promise.all([
    findBlockedHash(hash),
    findNearDuplicatePost(hash, options),
  ]);
  return { blocked, duplicate };
}
