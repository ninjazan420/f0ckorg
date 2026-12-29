/**
 * Funktion zum Löschen eines Posts und Bereinigen von Benutzerreferenzen
 */
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import Comment from "@/models/Comment";
import ModLog from "@/models/ModLog";
import Tag from "@/models/Tag";
import Pool from "@/models/Pool";
import mongoose from "mongoose";
import fs from "fs/promises";
import path from "path";
import { isWithinUploadRoot } from "@/lib/upload-serving";
import { isToday, isThisWeek } from "@/lib/timezone";

// ---------------------------------------------------------------------------
// Ban state helpers.
//
// `role === "banned"` is the coarse flag the rest of the app relies on; the
// `moderation` sub-document makes bans expiring, explainable and revocable.
// Every place that decides "is this account locked out?" must go through these
// helpers so a temporary ban really ends at `bannedUntil` and a live session
// can be invalidated for the same reasons.
// ---------------------------------------------------------------------------

/** Only the fields needed to reason about a ban / session validity. */
export interface ModerationAccessState {
  role?: string | null;
  moderation?: {
    bannedUntil?: Date | string | null;
    banReason?: string | null;
    sessionVersion?: number | null;
  } | null;
}

/** Same rule the registration endpoint enforces for new accounts. */
export const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,16}$/;

/**
 * True while the account must stay locked out.
 *
 * - permanent ban  → `role: "banned"` with `bannedUntil: null`
 * - temporary ban  → `bannedUntil` in the future
 * - expired ban    → NOT active (the ban is over, the notice is still pending)
 * - `bannedUntil` in the future on a non-banned role is also treated as
 *   active, so a half-applied ban cannot leak access.
 */
export function isBanActive(
  user: ModerationAccessState | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!user) return false;

  const untilRaw = user.moderation?.bannedUntil ?? null;
  const untilMs = untilRaw ? new Date(untilRaw).getTime() : Number.NaN;
  const hasValidUntil = Number.isFinite(untilMs);

  if (hasValidUntil && untilMs > now) return true;
  if (user.role === "banned") return !hasValidUntil; // permanent ban

  return false;
}

/**
 * Role a session should carry. A banned account whose `bannedUntil` has passed
 * is usable again — but it is restored to `user`, never to premium/staff.
 */
export function resolveEffectiveRole(
  user: ModerationAccessState | null | undefined,
): string {
  const role = user?.role ?? "user";
  if (role !== "banned") return role;
  return isBanActive(user) ? "banned" : "user";
}

/** `2026-12-05 14:00` (UTC) — used in the login refusal message. */
export function formatUtcDateTime(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate(),
  )} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

/**
 * Message shown to a locked-out account. Names the reason and, for temporary
 * bans, the end date in UTC, e.g.
 * `This account is banned until 2026-12-05 14:00 UTC. Reason: spam`.
 */
export function buildBanMessage(
  user: ModerationAccessState | null | undefined,
): string {
  const reason = (user?.moderation?.banReason || "").trim() || "No reason provided";
  const untilRaw = user?.moderation?.bannedUntil ?? null;

  if (!untilRaw) {
    return `This account is permanently banned. Reason: ${reason}`;
  }

  return `This account is banned until ${formatUtcDateTime(untilRaw)} UTC. Reason: ${reason}`;
}

/** Supported ban presets, in days. `custom` uses the `until` timestamp. */
export const BAN_DURATION_DAYS: Record<string, number> = {
  "1d": 1,
  "7d": 7,
  "30d": 30,
};

const MAX_BAN_DAYS = 3650; // 10 years — guards against absurd/hostile input

export type BanPlan =
  | { ok: true; until: Date | null; label: string }
  | { ok: false; error: string };

/**
 * Turns the request's `duration` / `until` into an absolute UTC end date.
 * No duration at all means a permanent ban (`until: null`).
 */
export function calculateBanUntil(
  duration: unknown,
  until: unknown,
  now: number = Date.now(),
): BanPlan {
  if (duration === undefined || duration === null || duration === "") {
    return { ok: true, until: null, label: "permanent" };
  }

  if (typeof duration !== "string") {
    return { ok: false, error: "Invalid ban duration" };
  }

  if (duration === "custom") {
    if (typeof until !== "string" || until.trim() === "") {
      return {
        ok: false,
        error: "A custom ban requires an end date in `until` (ISO 8601)",
      };
    }
    const parsed = new Date(until);
    const parsedMs = parsed.getTime();
    if (!Number.isFinite(parsedMs)) {
      return { ok: false, error: "Invalid `until` date" };
    }
    if (parsedMs <= now) {
      return { ok: false, error: "The ban end date must be in the future" };
    }
    if (parsedMs > now + MAX_BAN_DAYS * 24 * 60 * 60 * 1000) {
      return {
        ok: false,
        error: `A ban cannot last longer than ${MAX_BAN_DAYS} days`,
      };
    }
    return { ok: true, until: new Date(parsedMs), label: "custom" };
  }

  const days = BAN_DURATION_DAYS[duration];
  if (!days) {
    return {
      ok: false,
      error: 'Invalid ban duration. Use "1d", "7d", "30d", "custom" or omit it for a permanent ban.',
    };
  }

  return {
    ok: true,
    until: new Date(now + days * 24 * 60 * 60 * 1000),
    label: duration,
  };
}

const SYSTEM_MODERATOR_ID = new mongoose.Types.ObjectId(
  "000000000000000000000000",
);

/** Valid ObjectId for ModLog even when a legacy caller sends no actor. */
export function moderationActorObjectId(
  moderatorId?: string | mongoose.Types.ObjectId | null,
): mongoose.Types.ObjectId {
  const raw = moderatorId ? String(moderatorId) : "";
  return mongoose.Types.ObjectId.isValid(raw)
    ? new mongoose.Types.ObjectId(raw)
    : SYSTEM_MODERATOR_ID;
}

function resolveManagedUploadPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/uploads/")) return null;
  const clean = trimmed.split(/[?#]/)[0];
  let decoded: string;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const root = path.resolve(process.cwd(), "public", "uploads");
  const candidate = path.resolve(
    process.cwd(),
    "public",
    decoded.replace(/^\/+/, ""),
  );
  return isWithinUploadRoot(root, candidate) ? candidate : null;
}

/**
 * Delete a post and every reference that would otherwise stay behind: comments,
 * user upload/favorite/vote arrays, pool memberships, tag counters, media files
 * and the semantic-search vector. Also writes a ModLog entry with a snapshot so
 * the activity feed can still describe the deleted post.
 */
export async function deletePostAndCleanupReferences(
  postId: string,
  reason: string = "Post deletion",
  moderatorId?: string,
) {
  try {
    await dbConnect();

    let post = null;
    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findById(postId);
    }
    if (!post) {
      const numericId = parseInt(postId, 10);
      if (!isNaN(numericId)) {
        post =
          (await Post.findOne({ id: numericId })) ||
          (await Post.findOne({ numericId }));
      }
    }
    if (!post) {
      return { success: false as const, error: "Post not found" };
    }

    const postObjectId = post._id as mongoose.Types.ObjectId;
    const rawPost = post.toObject ? post.toObject() : { ...(post as any) };
    const previousState = {
      _id: rawPost._id,
      id: rawPost.id,
      numericId: rawPost.numericId,
      title: rawPost.title,
      contentRating: rawPost.contentRating,
      tags: Array.isArray(rawPost.tags) ? rawPost.tags : [],
      imageUrl: rawPost.imageUrl,
      thumbnailUrl: rawPost.thumbnailUrl,
      author: rawPost.author,
      createdAt: rawPost.createdAt,
    };
    const cleanupErrors: string[] = [];
    const safeCleanup = async (label: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (error) {
        cleanupErrors.push(label);
        console.error(`Post deletion cleanup failed (${label}):`, error);
      }
    };

    const comments = await Comment.find({ post: postObjectId })
      .select("_id author")
      .lean();
    const commentIds = comments.map((comment) => comment._id);
    const commentAuthorIds = comments
      .map((comment) => comment.author)
      .filter(Boolean);

    await safeCleanup("post", () => Post.findByIdAndDelete(postObjectId));
    // Abort if the post document itself could not be removed.
    if (await Post.exists({ _id: postObjectId })) {
      return { success: false as const, error: "Failed to delete post" };
    }

    if (commentIds.length > 0) {
      await safeCleanup("comments", () =>
        Comment.deleteMany({ _id: { $in: commentIds } }),
      );
    }
    await safeCleanup("user uploads", () =>
      User.updateMany({ uploads: postObjectId }, { $pull: { uploads: postObjectId } }),
    );
    await safeCleanup("user votes/favorites", () =>
      User.updateMany(
        {
          $or: [
            { favorites: postObjectId },
            { likes: postObjectId },
            { dislikes: postObjectId },
          ],
        },
        {
          $pull: {
            favorites: postObjectId,
            likes: postObjectId,
            dislikes: postObjectId,
          },
        },
      ),
    );
    if (commentIds.length > 0 && commentAuthorIds.length > 0) {
      await safeCleanup("comment author arrays", () =>
        User.updateMany(
          { _id: { $in: commentAuthorIds } },
          { $pull: { comments: { $in: commentIds } } },
        ),
      );
    }
    await safeCleanup("pools", () =>
      Pool.updateMany(
        { posts: postObjectId },
        {
          $pull: {
            posts: postObjectId,
            postsWithMeta: { postId: postObjectId },
          },
        },
      ),
    );

    const postTags = Array.isArray(post.tags)
      ? [
          ...new Set(
            post.tags
              .map((tag: unknown) => String(tag).trim().toLowerCase())
              .filter(Boolean),
          ),
        ]
      : [];
    if (postTags.length > 0) {
      const createdAt =
        post.createdAt instanceof Date ? post.createdAt : new Date(post.createdAt);
      const counterUpdate: Record<string, number> = { postsCount: -1 };
      if (Number.isFinite(createdAt.getTime())) {
        if (isToday(createdAt)) counterUpdate.newPostsToday = -1;
        if (isThisWeek(createdAt)) counterUpdate.newPostsThisWeek = -1;
      }
      await safeCleanup("tag counters", async () => {
        for (const tagName of postTags) {
          await Tag.updateOne({ name: tagName }, { $inc: counterUpdate });
        }
      });
    }

    let filesDeleted = 0;
    await safeCleanup("media files", async () => {
      filesDeleted = await deleteMediaFiles(post);
    });

    await safeCleanup("mod log", () =>
      ModLog.create({
        moderator: moderationActorObjectId(moderatorId),
        action: "delete",
        targetType: "post",
        targetId: postObjectId,
        reason,
        metadata: { previousState, newState: null },
      }),
    );

    // Semantic search index cleanup (no-op when not configured).
    const deletedVectorId = Number(post.id ?? post.numericId);
    if (Number.isFinite(deletedVectorId) && deletedVectorId > 0) {
      void import("@/lib/embeddings")
        .then(({ deletePostVector }) => deletePostVector(deletedVectorId))
        .catch(() => undefined);
    }

    return {
      success: true as const,
      id: post.id ?? post.numericId ?? String(postObjectId),
      title: previousState.title,
      commentsDeleted: commentIds.length,
      filesDeleted,
      ...(cleanupErrors.length > 0 ? { cleanupErrors } : {}),
    };
  } catch (error) {
    console.error("Error in delete post cleanup:", error);
    return { success: false as const, error: "Failed to delete post" };
  }
}

// Funktion zum Löschen der Medien-Dateien
async function deleteMediaFiles(post: any): Promise<number> {
  try {
    const filesToDelete = new Set<string>();
    const urlFields = [
      "thumbnailUrl",
      "fileUrl",
      "imageUrl",
      "videoUrl",
      "mediaUrl",
    ];

    for (const field of urlFields) {
      const resolved = resolveManagedUploadPath(post?.[field]);
      if (resolved) filesToDelete.add(resolved);
    }

    let deleted = 0;
    for (const filePath of filesToDelete) {
      try {
        await fs.unlink(filePath);
        deleted += 1;
      } catch (fileError: any) {
        if (fileError?.code !== "ENOENT") {
          console.warn(
            `Could not delete file ${filePath}:`,
            fileError instanceof Error ? fileError.message : String(fileError),
          );
        }
      }
    }
    return deleted;
  } catch (error) {
    console.error("Error deleting media files:", error);
    return 0;
  }
}

export type PostBulkAction = "delete" | "setRating";

export interface BulkPostModerationResult {
  target: string;
  ok: boolean;
  id?: string;
  title?: string;
  rating?: string;
  changed?: boolean;
  error?: string;
}

async function findPostForModeration(target: string) {
  if (mongoose.Types.ObjectId.isValid(target)) {
    const byId = await Post.findById(target);
    if (byId) return byId;
  }
  if (/^\d+$/.test(target)) {
    const numeric = Number(target);
    if (Number.isSafeInteger(numeric) && numeric > 0) {
      return (
        (await Post.findOne({ id: numeric })) ||
        (await Post.findOne({ numericId: numeric }))
      );
    }
  }
  return null;
}

export async function moderatePostsBulk(params: {
  action: PostBulkAction;
  targets: string[];
  rating?: string;
  reason: string;
  moderatorId?: string;
}): Promise<{
  results: BulkPostModerationResult[];
  summary: { total: number; succeeded: number; failed: number };
}> {
  const { action, targets, rating, reason, moderatorId } = params;
  if (action === "setRating") {
    if (rating !== "safe" && rating !== "sketchy" && rating !== "unsafe") {
      return {
        results: [],
        summary: { total: 0, succeeded: 0, failed: 0 },
      };
    }
  }
  const results: BulkPostModerationResult[] = [];

  await dbConnect();
  for (const target of targets) {
    try {
      if (action === "delete") {
        const result = await deletePostAndCleanupReferences(
          target,
          reason,
          moderatorId,
        );
        if (result.success) {
          results.push({
            target,
            ok: true,
            id: String(result.id ?? target),
            title: result.title,
          });
        } else {
          results.push({ target, ok: false, error: result.error });
        }
        continue;
      }

      const post = await findPostForModeration(target);
      if (!post) {
        results.push({ target, ok: false, error: "Post not found" });
        continue;
      }
      const previousRating = post.contentRating;
      if (previousRating === rating) {
        results.push({
          target,
          ok: true,
          id: String(post.id ?? post.numericId),
          title: post.title,
          rating,
          changed: false,
        });
        continue;
      }
      post.contentRating = rating as "safe" | "sketchy" | "unsafe";
      await post.save();
      await ModLog.create({
        moderator: moderationActorObjectId(moderatorId),
        action: "rating_change",
        targetType: "post",
        targetId: post._id,
        reason,
        metadata: {
          previousState: { contentRating: previousRating },
          newState: { contentRating: rating },
        },
      });
      results.push({
        target,
        ok: true,
        id: String(post.id ?? post.numericId),
        title: post.title,
        rating,
        changed: true,
      });
    } catch (error) {
      console.error("Bulk moderation failed for target:", target, error);
      results.push({
        target,
        ok: false,
        error: error instanceof Error ? error.message : "Action failed",
      });
    }
  }

  const succeeded = results.filter((result) => result.ok).length;
  return {
    results,
    summary: { total: results.length, succeeded, failed: results.length - succeeded },
  };
}
