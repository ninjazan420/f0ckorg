import User from "@/models/User";
import { ApplicationError, ErrorType } from "@/lib/error-handling";

// Default storage quota for each user (500MB)
export const DEFAULT_STORAGE_QUOTA = 500 * 1024 * 1024;
// Maximum video size (100MB)
export const MAX_VIDEO_SIZE = 100 * 1024 * 1024;
// Hard per-upload ceiling (same as MAX_VIDEO_SIZE, named for the upload path)
export const MAX_UPLOAD_SIZE = MAX_VIDEO_SIZE;
// Hard per-chunk ceiling for resumable uploads (8MB). The in-browser
// ChunkedUploader sends 5MB chunks, so this is the "one size up" limit.
export const MAX_CHUNK_SIZE = 8 * 1024 * 1024;
// Hard chunk-count ceiling, derived from the max upload size. Assumes a
// minimum effective chunk size of 1MB, i.e. 100 chunks for a 100MB file.
export const MAX_TOTAL_CHUNKS = Math.ceil(MAX_UPLOAD_SIZE / (1024 * 1024));

interface QuotaCheckResult {
  allowed: boolean;
  remainingQuota: number;
  usedStorage: number;
  totalQuota: number;
  errorMessage?: string;
}

function quotaError(result: QuotaCheckResult): ApplicationError {
  return new ApplicationError(
    result.errorMessage || "Storage quota exceeded",
    ErrorType.QuotaError,
    429,
  );
}

/** 429-able error carrying the user-facing quota message. */
export function storageQuotaError(result: QuotaCheckResult): ApplicationError {
  return quotaError(result);
}

/**
 * Checks if an upload would exceed a user's storage quota.
 * Read-only: it never reserves. Use `reserveStorageQuota` when the answer
 * must still hold at write time (concurrent uploads).
 */
export async function checkStorageQuota(
  userId: string,
  fileSize: number,
): Promise<QuotaCheckResult> {
  try {
    if (!userId) {
      throw new ApplicationError(
        "Storage quota requires a signed-in user",
        ErrorType.AuthorizationError,
        401,
      );
    }

    // Fetch user with current storage usage
    const user = await User.findById(userId);
    if (!user) {
      throw new ApplicationError(
        "User not found",
        ErrorType.AuthorizationError,
        404,
      );
    }

    // Initialize quota if not set
    if (typeof user.storageQuota !== "number") {
      user.storageQuota = DEFAULT_STORAGE_QUOTA;
    }

    // Initialize usedStorage if not set
    if (typeof user.usedStorage !== "number") {
      user.usedStorage = 0;
    }

    // Check if file is too large
    if (fileSize > MAX_VIDEO_SIZE) {
      return {
        allowed: false,
        remainingQuota: user.storageQuota - user.usedStorage,
        usedStorage: user.usedStorage,
        totalQuota: user.storageQuota,
        errorMessage: `File exceeds the maximum size of ${MAX_VIDEO_SIZE / (1024 * 1024)}MB`,
      };
    }

    // Check if enough storage space is available
    const remainingQuota = user.storageQuota - user.usedStorage;

    if (fileSize > remainingQuota) {
      return {
        allowed: false,
        remainingQuota,
        usedStorage: user.usedStorage,
        totalQuota: user.storageQuota,
        errorMessage: `Insufficient storage space. You have ${(remainingQuota / (1024 * 1024)).toFixed(2)}MB of ${(user.storageQuota / (1024 * 1024)).toFixed(2)}MB available.`,
      };
    }

    return {
      allowed: true,
      remainingQuota,
      usedStorage: user.usedStorage,
      totalQuota: user.storageQuota,
    };
  } catch (error) {
    console.error("Error checking storage quota:", error);
    if (error instanceof ApplicationError) throw error;
    throw new ApplicationError(
      `Failed to check storage quota: ${error instanceof Error ? error.message : "Unknown error"}`,
      ErrorType.QuotaError,
      500,
      error,
    );
  }
}

/**
 * Atomically checks AND consumes quota in a single MongoDB update.
 *
 * Read-then-write (`checkStorageQuota` followed by `updateStorageUsage`)
 * let N concurrent uploads each pass the check and collectively blow past
 * the quota. Here the size condition lives inside the update filter, so the
 * increment only happens when `usedStorage + fileSize <= storageQuota`.
 */
export async function reserveStorageQuota(
  userId: string,
  fileSize: number,
): Promise<QuotaCheckResult> {
  try {
    if (!userId) {
      throw new ApplicationError(
        "Storage quota requires a signed-in user",
        ErrorType.AuthorizationError,
        401,
      );
    }
    if (!Number.isFinite(fileSize) || fileSize <= 0) {
      throw new ApplicationError(
        "Invalid file size",
        ErrorType.ValidationError,
        400,
      );
    }
    if (fileSize > MAX_VIDEO_SIZE) {
      return {
        allowed: false,
        remainingQuota: 0,
        usedStorage: 0,
        totalQuota: DEFAULT_STORAGE_QUOTA,
        errorMessage: `File exceeds the maximum size of ${MAX_VIDEO_SIZE / (1024 * 1024)}MB`,
      };
    }

    const updated = await User.findOneAndUpdate(
      {
        _id: userId,
        $expr: {
          $lte: [
            { $add: [{ $ifNull: ["$usedStorage", 0] }, fileSize] },
            { $ifNull: ["$storageQuota", DEFAULT_STORAGE_QUOTA] },
          ],
        },
      },
      { $inc: { usedStorage: fileSize } },
      { new: true },
    ).lean();

    if (updated) {
      const totalQuota =
        typeof updated.storageQuota === "number"
          ? updated.storageQuota
          : DEFAULT_STORAGE_QUOTA;
      const usedStorage =
        typeof updated.usedStorage === "number" ? updated.usedStorage : fileSize;
      return {
        allowed: true,
        remainingQuota: Math.max(0, totalQuota - usedStorage),
        usedStorage,
        totalQuota,
      };
    }

    // The conditional update missed: either no such user, or no space left.
    const existing = await User.findById(userId)
      .select("storageQuota usedStorage")
      .lean();
    if (!existing) {
      throw new ApplicationError(
        "User not found",
        ErrorType.AuthorizationError,
        404,
      );
    }

    const totalQuota =
      typeof existing.storageQuota === "number"
        ? existing.storageQuota
        : DEFAULT_STORAGE_QUOTA;
    const usedStorage =
      typeof existing.usedStorage === "number" ? existing.usedStorage : 0;
    const remainingQuota = Math.max(0, totalQuota - usedStorage);

    return {
      allowed: false,
      remainingQuota,
      usedStorage,
      totalQuota,
      errorMessage: `Insufficient storage space. You have ${(remainingQuota / (1024 * 1024)).toFixed(2)}MB of ${(totalQuota / (1024 * 1024)).toFixed(2)}MB available.`,
    };
  } catch (error) {
    console.error("Error reserving storage quota:", error);
    if (error instanceof ApplicationError) throw error;
    throw new ApplicationError(
      `Failed to reserve storage quota: ${error instanceof Error ? error.message : "Unknown error"}`,
      ErrorType.QuotaError,
      500,
      error,
    );
  }
}

/**
 * Gives back a previous reservation (failed upload, rejected assembly).
 * Best effort: releasing quota must never mask the original error.
 */
export async function releaseStorageQuota(
  userId: string,
  fileSize: number,
): Promise<void> {
  if (!userId || !Number.isFinite(fileSize) || fileSize <= 0) return;
  try {
    await User.updateOne({ _id: userId }, [
      {
        $set: {
          usedStorage: {
            $max: [
              0,
              { $subtract: [{ $ifNull: ["$usedStorage", 0] }, fileSize] },
            ],
          },
        },
      },
    ]);
  } catch (error) {
    console.warn(
      "⚠️ Could not release storage quota:",
      error instanceof Error ? error.message : "Unknown error",
    );
  }
}

/**
 * Updates a user's used storage space after an upload.
 * Atomic increment — never read-modify-write.
 */
export async function updateStorageUsage(
  userId: string,
  fileSize: number,
): Promise<void> {
  try {
    if (!userId || !Number.isFinite(fileSize) || fileSize <= 0) return;

    const result = await User.updateOne(
      { _id: userId },
      { $inc: { usedStorage: fileSize } },
    );

    if (!result.matchedCount) {
      throw new ApplicationError(
        "User not found",
        ErrorType.AuthorizationError,
        404,
      );
    }

    console.log(
      `Updated storage usage for user ${userId}: +${fileSize} bytes`,
    );
  } catch (error) {
    console.error("Error updating storage usage:", error);
    if (error instanceof ApplicationError) throw error;
    throw new ApplicationError(
      `Failed to update storage usage: ${error instanceof Error ? error.message : "Unknown error"}`,
      ErrorType.QuotaError,
      500,
      error,
    );
  }
}

/**
 * Reduces a user's used storage space (e.g. after deletion)
 */
export async function decreaseStorageUsage(
  userId: string,
  fileSize: number,
): Promise<void> {
  try {
    const user = await User.findById(userId);
    if (!user) {
      throw new ApplicationError(
        "User not found",
        ErrorType.AuthorizationError,
        404,
      );
    }

    // Initialize usedStorage if not set
    if (typeof user.usedStorage !== "number") {
      user.usedStorage = 0;
      await user.save();
      return;
    }

    // Reduce storage usage, but never below 0
    user.usedStorage = Math.max(0, user.usedStorage - fileSize);
    await user.save();

    console.log(
      `Decreased storage usage for user ${userId}: ${user.usedStorage} bytes used`,
    );
  } catch (error) {
    console.error("Error decreasing storage usage:", error);
    throw new ApplicationError(
      `Failed to decrease storage usage: ${error instanceof Error ? error.message : "Unknown error"}`,
      ErrorType.QuotaError,
      500,
      error,
    );
  }
}
