/**
 * Funktion zum Löschen eines Posts und Bereinigen von Benutzerreferenzen
 */
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import Comment from "@/models/Comment";
import ModLog from "@/models/ModLog";
import mongoose from "mongoose";
import fs from "fs/promises";
import path from "path";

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

export async function deletePostAndCleanupReferences(
  postId: string,
  reason: string = "Post deletion",
  moderatorId?: string,
) {
  try {
    await dbConnect();

    // Finde den Post mit verschiedenen ID-Typen
    let post;

    // Versuche zuerst als MongoDB ObjectId
    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findById(postId);
    }

    // Wenn nicht gefunden, versuche als numerische ID
    if (!post) {
      const numericId = parseInt(postId, 10);
      if (!isNaN(numericId)) {
        post = await Post.findOne({ id: numericId });
      }
    }

    if (!post) {
      return { success: false, error: "Post not found" };
    }

    // Finde den Benutzer, dem der Post gehört
    const userId = post.author;
    if (userId) {
      // Aktualisiere den User-Datensatz, indem der Post aus dem uploads-Array entfernt wird
      await User.updateOne({ _id: userId }, { $pull: { uploads: post._id } });
      console.log(`Post ${post._id} removed from user ${userId} uploads array`);
    }

    // Lösche zugehörige Medien-Dateien
    await deleteMediaFiles(post);

    // Lösche zugehörige Kommentare
    await Comment.deleteMany({ post: post._id });

    // Erstelle einen ModLog-Eintrag
    await ModLog.create({
      moderator: moderatorId || "system",
      action: "delete",
      targetType: "post",
      targetId: post._id,
      reason: reason,
    });

    // Lösche den Post
    await Post.findByIdAndDelete(post._id);

    // Semantic search index cleanup (no-op when not configured).
    const deletedVectorId = Number(post.id ?? post.numericId);
    if (Number.isFinite(deletedVectorId) && deletedVectorId > 0) {
      void import("@/lib/embeddings")
        .then(({ deletePostVector }) => deletePostVector(deletedVectorId))
        .catch(() => undefined);
    }

    return { success: true };
  } catch (error) {
    console.error("Error in delete post cleanup:", error);
    return { success: false, error: "Failed to delete post" };
  }
}

// Funktion zum Löschen der Medien-Dateien
async function deleteMediaFiles(post: any) {
  try {
    // Dateipfade aus dem Post-Objekt extrahieren
    const filesToDelete = [];

    // Alle möglichen URL-Felder prüfen
    const urlFields = [
      "thumbnailUrl",
      "fileUrl",
      "imageUrl",
      "videoUrl",
      "mediaUrl",
    ];

    // Sammle alle vorhandenen URLs
    for (const field of urlFields) {
      if (post[field] && typeof post[field] === "string") {
        // Direktes Debugging
        console.log(`Found media URL in field ${field}: ${post[field]}`);

        // Nur lokale Dateien löschen (die mit / beginnen)
        if (post[field].startsWith("/")) {
          const filePath = path.join(process.cwd(), "public", post[field]);
          filesToDelete.push(filePath);
        }
      }
    }

    // Wenn es keine zu löschenden Dateien gibt, beenden
    if (filesToDelete.length === 0) {
      console.log(`No local files found to delete for post ${post._id}`);
      // Zum Debugging: Zeige alle Felder des Posts
      console.log(
        "Post fields:",
        Object.keys(post.toObject ? post.toObject() : post),
      );
      return;
    }

    console.log(
      `Attempting to delete ${filesToDelete.length} media files for post ${post._id}:`,
      filesToDelete,
    );

    // Lösche jede Datei
    for (const filePath of filesToDelete) {
      try {
        await fs.access(filePath); // Prüfen, ob die Datei existiert
        await fs.unlink(filePath); // Datei löschen
        console.log(`Deleted file: ${filePath}`);
      } catch (fileError) {
        // Wenn die Datei nicht existiert oder nicht gelöscht werden kann, loggen aber weitermachen
        console.warn(
          `Could not delete file ${filePath}:`,
          fileError instanceof Error ? fileError.message : String(fileError),
        );
      }
    }
  } catch (error) {
    console.error("Error deleting media files:", error);
    // Wir werfen den Fehler nicht, damit der Rest des Löschvorgangs fortgesetzt wird
  }
}
