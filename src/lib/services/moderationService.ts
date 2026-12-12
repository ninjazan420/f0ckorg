import ModLog from "@/models/ModLog";
import mongoose from "mongoose";

interface CreateModLogParams {
  moderator: string;
  action: string;
  targetType: "comment" | "post" | "user" | "tag";
  targetId: string | mongoose.Types.ObjectId;
  reason: string;
  metadata?: any;
}

/**
 * Creates a moderation log entry in the database
 */
export async function createModLog(params: CreateModLogParams) {
  try {
    const {
      moderator,
      action,
      targetType,
      targetId,
      reason,
      metadata = {},
    } = params;

    const modLog = new ModLog({
      moderator,
      action,
      targetType,
      targetId,
      reason,
      metadata: {
        ...metadata,
        timestamp: new Date(),
      },
    });

    await modLog.save();
    console.log(
      `Created ModLog entry: ${action} on ${targetType} by ${moderator}`,
    );

    return modLog;
  } catch (error) {
    console.error("Error creating ModLog entry:", error);
    throw error;
  }
}

/**
 * Reads ModLog entries for a specific target
 */
export async function getModLogsForTarget(
  targetType: string,
  targetId: string,
) {
  try {
    return await ModLog.find({
      targetType,
      targetId,
    })
      .sort({ createdAt: -1 })
      .populate("moderator", "username avatar");
  } catch (error) {
    console.error("Error fetching ModLogs:", error);
    throw error;
  }
}

/**
 * Reads the latest ModLog entries
 */
export async function getRecentModLogs(limit = 20) {
  try {
    return await ModLog.find()
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate("moderator", "username avatar")
      .populate("targetId");
  } catch (error) {
    console.error("Error fetching recent ModLogs:", error);
    throw error;
  }
}

/**
 * Reads the ModLog entries that targeted one user account, newest first.
 * `targetId` is the user's ObjectId; entries written by the moderation action
 * endpoint always log the user document id (not the username).
 */
export async function getModLogsForUserTarget(
  targetId: string | mongoose.Types.ObjectId,
  limit = 50,
) {
  try {
    return await ModLog.find({
      targetType: "user",
      targetId,
    })
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(limit, 1), 50))
      .populate("moderator", "username")
      .lean();
  } catch (error) {
    console.error("Error fetching user ModLogs:", error);
    throw error;
  }
}

/**
 * Moderation action vocabulary that is newer than the closed `action` enum and
 * the fixed `metadata` shape on the ModLog model (`force_logout`,
 * `nickname_change`, `email_delete`, `password_reset`, per-ban `bannedUntil`
 * and `newUsername`).
 *
 * The shared model file is intentionally left alone — several unrelated
 * features depend on its exact shape — so these entries are appended through
 * the collection driver. Reads go through the normal model (`.lean()`), so the
 * extra fields are returned as stored; nothing here is schema-cast, therefore
 * every value is normalised before the insert.
 */
export interface ExtendedModLogParams {
  moderator: string;
  action: string;
  /**
   * `imageHash` covers the perceptual-hash blocklist
   * (`/api/moderation/image-hashes`), which is newer than the closed enum on
   * the model — those entries are written through the collection driver.
   */
  targetType: "comment" | "post" | "user" | "tag" | "imageHash";
  targetId: string | mongoose.Types.ObjectId;
  reason: string;
  metadata?: Record<string, unknown>;
}

export async function logModerationAction(params: ExtendedModLogParams) {
  const now = new Date();
  const targetId = new mongoose.Types.ObjectId(params.targetId.toString());

  if (!mongoose.Types.ObjectId.isValid(params.moderator)) {
    throw new Error("Invalid moderator id for ModLog entry");
  }

  const doc = {
    moderator: new mongoose.Types.ObjectId(params.moderator),
    action: params.action,
    targetType: params.targetType,
    targetId,
    reason: params.reason,
    metadata: { ...(params.metadata ?? {}), timestamp: now },
    createdAt: now,
    updatedAt: now,
    __v: 0,
  };

  await ModLog.collection.insertOne(doc as any);

  console.log(
    `Created ModLog entry: ${params.action} on ${params.targetType} by ${params.moderator}`,
  );

  return doc;
}
