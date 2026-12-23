import { NextRequest, NextResponse } from "next/server";
import { join } from "path";
import path from "path";
import fs from "fs/promises";
import { validateAndSanitizePath } from "@/lib/path-utils";
import {
  MAX_CHUNK_SIZE,
  MAX_TOTAL_CHUNKS,
  MAX_UPLOAD_SIZE,
  checkStorageQuota,
} from "@/lib/storage-quota";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { getClientIp } from "@/lib/client-ip";
import dbConnect from "@/lib/db/mongodb";
import { getUploaderTier } from "@/lib/upload";
import {
  gifSizeLimitBytes,
  gifLimitMessage,
  isGifUpload,
} from "@/lib/premium-limits";
import {
  CONTENT_RATINGS,
  DEFAULT_CONTENT_RATING,
  isContentRating,
  resolveContentAccess,
} from "@/lib/content-access";
import { getUploadGate } from "@/lib/user-restrictions-server";

// Storage location for chunks
const CHUNKS_DIR = join(process.cwd(), "public", "uploads", "chunks");

// Multipart framing (boundaries, field headers) on top of the actual chunk.
const MULTIPART_OVERHEAD_BYTES = 2 * 1024 * 1024;
const MAX_CHUNK_REQUEST_BYTES = MAX_CHUNK_SIZE + MULTIPART_OVERHEAD_BYTES;

/**
 * Strict containment test. `path.relative` is the only reliable form —
 * prefix comparisons accept `/a/b-evil` for base `/a/b`.
 */
function isStrictlyContained(baseDir: string, targetPath: string): boolean {
  const relative = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/** Server-side session state, persisted next to the chunks. */
interface ChunkSessionMeta {
  tags?: unknown[];
  contentRating?: string;
  totalChunks?: number;
  totalFileSize?: number;
  fileName?: string;
  fileType?: string;
  ownerId?: string;
  /** Bytes accepted per chunk index — re-uploads replace, never add. */
  chunkSizes?: Record<string, number>;
  bytesReceived?: number;
  createdAt?: string;
}

/**
 * Serializes state updates per upload session. Parallel chunk requests from
 * one client would otherwise read-modify-write the same meta.json and lose
 * byte accounting (which is exactly the quota bypass we are closing).
 */
const sessionLocks = new Map<string, Promise<void>>();

async function withSessionLock<T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = sessionLocks.get(key) ?? Promise.resolve();
  let release: () => void = () => {};
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  sessionLocks.set(key, chained);

  await previous;
  try {
    return await task();
  } finally {
    release();
    if (sessionLocks.get(key) === chained) sessionLocks.delete(key);
  }
}

async function readSessionMeta(dir: string): Promise<ChunkSessionMeta> {
  try {
    const raw = await fs.readFile(join(dir, "meta.json"), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as ChunkSessionMeta) : {};
  } catch {
    return {};
  }
}

async function writeSessionMeta(
  dir: string,
  meta: ChunkSessionMeta,
): Promise<void> {
  const target = join(dir, "meta.json");
  const temporary = join(dir, `meta.json.${process.pid}.tmp`);
  await fs.writeFile(temporary, JSON.stringify(meta));
  await fs.rename(temporary, target);
}

/** A rejected chunk request that carries the HTTP status to answer with. */
class ChunkRejection extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ChunkRejection";
    this.status = status;
  }
}

export async function POST(request: NextRequest) {
  try {
    // Check authentication (session or full-scope API key)
    const access = await resolveContentAccess(request, {
      allowApiKeyScopes: ["full"],
    });
    if (!access.authenticated) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    // Upload gate (staff actions) — checked before anything is written: a
    // freshly read `role: "banned"` lock (403 ACCOUNT_BANNED) or an active
    // upload suspension (403 UPLOAD_SUSPENDED).
    {
      const gate = await getUploadGate(access.userId);
      if (!gate.allowed) {
        return NextResponse.json(gate.body, { status: 403 });
      }
    }

    const throttled = rateLimitLegacy(
      `chunk_upload_${access.userId}_${getClientIp(request)}`,
      240,
      60,
    );
    if (throttled) {
      return NextResponse.json(
        { error: "Too many chunk uploads. Please slow down." },
        { status: 429 },
      );
    }

    // Reject oversized bodies BEFORE buffering the multipart payload.
    const declaredLength = Number.parseInt(
      request.headers.get("content-length") ?? "",
      10,
    );
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_CHUNK_REQUEST_BYTES
    ) {
      return NextResponse.json(
        {
          error: `Chunk request too large. Maximum chunk size is ${MAX_CHUNK_SIZE / (1024 * 1024)}MB.`,
        },
        { status: 413 },
      );
    }

    const userId = access.userId as string;

    // Extract form data
    const formData = await request.formData();
    const chunkIndex = formData.get("chunkIndex") as string;
    const totalChunks = formData.get("totalChunks") as string;
    const fileId = formData.get("fileId") as string;
    const chunkFile = formData.get("chunk") as File;
    const tags = formData.get("tags") as string;
    const contentRating = formData.get("contentRating") as string;
    const totalFileSize = parseInt(formData.get("totalFileSize") as string, 10);
    // Sent by ChunkedUploader; used for the tier-aware GIF size gate below.
    const fileName = (formData.get("fileName") as string) || "";
    const fileType = (formData.get("fileType") as string) || "";

    // Parameter validation
    if (
      !chunkIndex ||
      !totalChunks ||
      !fileId ||
      !chunkFile ||
      !totalFileSize
    ) {
      return NextResponse.json(
        { error: "Missing required parameters" },
        { status: 400 },
      );
    }

    const parsedChunkIndex = Number.parseInt(chunkIndex, 10);
    const parsedTotalChunks = Number.parseInt(totalChunks, 10);
    if (
      !Number.isInteger(parsedChunkIndex) ||
      !Number.isInteger(parsedTotalChunks) ||
      parsedChunkIndex < 0 ||
      parsedTotalChunks < 1 ||
      parsedChunkIndex >= parsedTotalChunks
    ) {
      return NextResponse.json(
        { error: "Invalid chunk index or total chunks" },
        { status: 400 },
      );
    }

    if (!Number.isInteger(totalFileSize) || totalFileSize <= 0) {
      return NextResponse.json(
        { error: "Invalid total file size" },
        { status: 400 },
      );
    }

    // Hard caps. `totalFileSize` and `totalChunks` are client-supplied, so
    // neither may be trusted; both are bounded by server constants.
    if (totalFileSize > MAX_UPLOAD_SIZE) {
      return NextResponse.json(
        {
          error: `File exceeds the maximum size of ${MAX_UPLOAD_SIZE / (1024 * 1024)}MB`,
        },
        { status: 413 },
      );
    }

    if (parsedTotalChunks > MAX_TOTAL_CHUNKS) {
      return NextResponse.json(
        { error: `Too many chunks (max ${MAX_TOTAL_CHUNKS})` },
        { status: 400 },
      );
    }

    // The declared chunk layout must be able to carry the declared size.
    const minimumChunks = Math.ceil(totalFileSize / MAX_CHUNK_SIZE);
    if (parsedTotalChunks < minimumChunks) {
      return NextResponse.json(
        { error: "Invalid chunk layout for the declared file size" },
        { status: 400 },
      );
    }

    if (chunkFile.size <= 0) {
      return NextResponse.json({ error: "Empty chunk" }, { status: 400 });
    }

    if (chunkFile.size > MAX_CHUNK_SIZE) {
      return NextResponse.json(
        {
          error: `Chunk too large. Maximum chunk size is ${MAX_CHUNK_SIZE / (1024 * 1024)}MB.`,
        },
        { status: 413 },
      );
    }

    await dbConnect();

    // Tier-aware GIF size gate (10MB free / 50MB premium) on the chunk
    // path: reject oversized GIFs on the FIRST chunk instead of wasting
    // bandwidth and failing only at assembly. Final enforcement happens
    // in processUpload during assembly.
    if (isGifUpload(fileType || undefined, fileName || undefined)) {
      const tier = await getUploaderTier(userId);
      const gifLimit = gifSizeLimitBytes(tier.isPremium);
      if (totalFileSize > gifLimit) {
        return NextResponse.json(
          { error: gifLimitMessage(fileName || "upload", tier.isPremium, gifLimit) },
          { status: 400 },
        );
      }
    }

    // Quota pre-check (the authoritative, atomic reservation happens at
    // assembly time). Declared size is already bounded by MAX_UPLOAD_SIZE.
    const quotaCheck = await checkStorageQuota(userId, totalFileSize);
    if (!quotaCheck.allowed) {
      return NextResponse.json(
        {
          error: quotaCheck.errorMessage || "Storage quota exceeded",
        },
        { status: 429 },
      );
    }

    // Sanitize fileId to prevent directory traversal
    const sanitizedFileId = validateAndSanitizePath(fileId);
    if (!sanitizedFileId) {
      return NextResponse.json({ error: "Invalid file ID" }, { status: 400 });
    }

    // Ensure that the chunk directory exists
    const userRootDir = join(CHUNKS_DIR, userId);
    const userChunkDir = join(userRootDir, sanitizedFileId);
    if (!isStrictlyContained(userRootDir, userChunkDir)) {
      return NextResponse.json({ error: "Invalid file ID" }, { status: 400 });
    }

    const chunkBuffer = Buffer.from(await chunkFile.arrayBuffer());

    const parsedTags = (() => {
      try {
        const raw = JSON.parse(tags || "[]");
        return Array.isArray(raw) ? raw : [];
      } catch {
        return [];
      }
    })();

    const meta = await withSessionLock(`${userId}:${sanitizedFileId}`, async () => {
      await fs.mkdir(userChunkDir, { recursive: true });

      const existing = await readSessionMeta(userChunkDir);

      // A session may not change its declared shape mid-flight: doing so
      // previously let a client declare 1 byte, then push 100MB.
      if (
        existing.totalFileSize !== undefined &&
        existing.totalFileSize !== totalFileSize
      ) {
        throw new ChunkRejection(
          "Total file size does not match this upload session",
          400,
        );
      }
      if (
        existing.totalChunks !== undefined &&
        existing.totalChunks !== parsedTotalChunks
      ) {
        throw new ChunkRejection(
          "Total chunks do not match this upload session",
          400,
        );
      }
      // Ownership check: a session id is never a capability. Foreign/mismatched
      // sessions answer 404 so the response cannot be used as an existence
      // oracle for another user's upload.
      if (existing.ownerId !== undefined && existing.ownerId !== userId) {
        throw new ChunkRejection("Upload session not found", 404);
      }

      // Cumulative accounting: sum of all accepted chunk sizes. Re-sending
      // an index replaces its previous size instead of adding to it.
      const chunkSizes: Record<string, number> = {
        ...(existing.chunkSizes ?? {}),
      };
      chunkSizes[String(parsedChunkIndex)] = chunkBuffer.length;

      const bytesReceived = Object.values(chunkSizes).reduce(
        (sum, size) => (Number.isFinite(size) ? sum + size : sum),
        0,
      );

      if (bytesReceived > totalFileSize) {
        throw new ChunkRejection(
          "Chunk data exceeds the declared total file size",
          413,
        );
      }

      const chunkPath = join(userChunkDir, `chunk-${parsedChunkIndex}`);
      if (!isStrictlyContained(userChunkDir, chunkPath)) {
        throw new ChunkRejection("Invalid chunk path", 400);
      }
      await fs.writeFile(chunkPath, chunkBuffer);

      const nextMeta: ChunkSessionMeta = {
        ...existing,
        tags: parsedTags,
        contentRating: isContentRating(contentRating)
          ? contentRating
          : DEFAULT_CONTENT_RATING,
        totalChunks: parsedTotalChunks,
        totalFileSize,
        fileName: fileName || existing.fileName || "",
        fileType: fileType || existing.fileType || "",
        ownerId: userId,
        chunkSizes,
        bytesReceived,
        createdAt: existing.createdAt ?? new Date().toISOString(),
      };
      await writeSessionMeta(userChunkDir, nextMeta);
      return nextMeta;
    });

    console.log(
      `Chunk ${parsedChunkIndex}/${parsedTotalChunks} saved for file ${sanitizedFileId} (${meta.bytesReceived ?? 0}/${totalFileSize} bytes)`,
    );

    // If this is the last chunk, note it
    const isLastChunk = parsedChunkIndex === parsedTotalChunks - 1;

    return NextResponse.json({
      success: true,
      chunkIndex: parsedChunkIndex,
      totalChunks: parsedTotalChunks,
      fileId,
      bytesReceived: meta.bytesReceived ?? 0,
      totalFileSize,
      isLastChunk,
      message: isLastChunk
        ? "All chunks received. Ready for assembly."
        : `Chunk ${parsedChunkIndex} received successfully.`,
    });
  } catch (error) {
    if (error instanceof ChunkRejection) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error processing chunk:", error);
    return NextResponse.json(
      { error: "Failed to process chunk" },
      { status: 500 },
    );
  }
}

export async function GET(request: NextRequest) {
  try {
    // Check authentication (session or full-scope API key)
    const access = await resolveContentAccess(request, {
      allowApiKeyScopes: ["full"],
    });
    if (!access.authenticated) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const userId = access.userId as string;

    const statusThrottled = rateLimitLegacy(
      `chunk_status_${userId}_${getClientIp(request)}`,
      120,
      60,
    );
    if (statusThrottled) {
      return NextResponse.json(
        { error: "Too many chunk status requests. Please slow down." },
        { status: 429 },
      );
    }

    // Extract URL parameters
    const { searchParams } = new URL(request.url);
    const fileId = searchParams.get("fileId");

    if (!fileId) {
      return NextResponse.json(
        { error: "Missing fileId parameter" },
        { status: 400 },
      );
    }

    // Sanitize fileId
    const sanitizedFileId = validateAndSanitizePath(fileId);
    if (!sanitizedFileId) {
      return NextResponse.json({ error: "Invalid file ID" }, { status: 400 });
    }

    // Check if directory exists for this file
    const userRootDir = join(CHUNKS_DIR, userId);
    const userChunkDir = join(userRootDir, sanitizedFileId);
    if (!isStrictlyContained(userRootDir, userChunkDir)) {
      return NextResponse.json({ error: "Invalid file ID" }, { status: 400 });
    }
    try {
      await fs.access(userChunkDir);
    } catch (error) {
      return NextResponse.json({
        status: "not_started",
        receivedChunks: 0,
        totalChunks: 0,
      });
    }

    // Count received chunks
    const files = await fs.readdir(userChunkDir);
    const receivedChunks = files.filter((f) => f.startsWith("chunk-")).length;

    // Try to read total chunks from metadata file if present
    let totalChunks = 0;
    let bytesReceived = 0;
    let totalFileSize = 0;
    try {
      const meta = await readSessionMeta(userChunkDir);
      if (meta.ownerId !== undefined && meta.ownerId !== userId) {
        return NextResponse.json(
          { error: "Upload session not found" },
          { status: 404 },
        );
      }
      totalChunks = meta.totalChunks || 0;
      bytesReceived = meta.bytesReceived || 0;
      totalFileSize = meta.totalFileSize || 0;
    } catch (error) {
      // If no metadata file found, we cannot determine total chunks
    }

    return NextResponse.json({
      status: receivedChunks > 0 ? "in_progress" : "not_started",
      fileId,
      receivedChunks,
      totalChunks,
      bytesReceived,
      totalFileSize,
      progress: totalChunks > 0 ? (receivedChunks / totalChunks) * 100 : 0,
    });
  } catch (error) {
    console.error("Error getting upload status:", error);
    return NextResponse.json(
      { error: "Failed to get upload status" },
      { status: 500 },
    );
  }
}
