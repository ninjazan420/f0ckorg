import { NextRequest, NextResponse } from "next/server";
import { join } from "path";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { validateAndSanitizePath } from "@/lib/path-utils";
import { awardPoints } from "@/lib/premium-points-server";
import { uploadPointKey } from "@/lib/premium-points";
import { processUpload } from "@/lib/upload";
import {
  TAG_MAX_COUNT,
  TAG_MIN_COUNT,
  normalizeTagList,
  tagRejectMessage,
} from "@/lib/tags";
import {
  MAX_CHUNK_SIZE,
  MAX_TOTAL_CHUNKS,
  MAX_UPLOAD_SIZE,
  releaseStorageQuota,
  reserveStorageQuota,
} from "@/lib/storage-quota";
import { fileTypeFromStream } from "file-type";
import { Readable } from "stream";
import { ApplicationError } from "@/lib/error-handling";
import {
  CONTENT_RATINGS,
  DEFAULT_CONTENT_RATING,
  isContentRating,
  resolveContentAccess,
} from "@/lib/content-access";
import { getUploadGate } from "@/lib/user-restrictions-server";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { getClientIp } from "@/lib/client-ip";

// Directories for chunks and temporary files
const CHUNKS_DIR = join(process.cwd(), "public", "uploads", "chunks");
const TEMP_DIR = join(process.cwd(), "public", "uploads", "temp");

// The assembly request is a small JSON document; nothing legitimate is large.
const MAX_ASSEMBLY_REQUEST_BYTES = 256 * 1024;

interface ChunkSessionMeta {
  tags?: unknown[];
  contentRating?: string;
  totalChunks?: number;
  totalFileSize?: number;
  ownerId?: string;
  chunkSizes?: Record<string, number>;
  bytesReceived?: number;
}

/**
 * Strict containment test (path.relative, not a string prefix).
 */
function isStrictlyContained(baseDir: string, targetPath: string): boolean {
  const relative = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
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

export async function POST(request: NextRequest) {
  // Directories that must be cleaned up no matter how we exit.
  let tempFilePath: string | null = null;
  let userChunkDir: string | null = null;
  let ownerId: string | null = null;
  let reservedBytes = 0;
  let reservationCommitted = false;
  let mergeStarted = false;

  try {
    // Check authentication (session or full-scope API key)
    const access = await resolveContentAccess(request, {
      allowApiKeyScopes: ["full"],
    });
    if (!access.authenticated) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const userId = access.userId as string;
    ownerId = userId;

    const throttled = rateLimitLegacy(
      `assemble_upload_${userId}_${getClientIp(request)}`,
      30,
      60,
    );
    if (throttled) {
      return NextResponse.json(
        { error: "Too many upload assemblies. Please slow down." },
        { status: 429 },
      );
    }

    // Upload gate (staff actions) - the assembly is the step that actually
    // produces a post, so the gate belongs here as well: a freshly read
    // `role: "banned"` lock (403 ACCOUNT_BANNED) or an active upload
    // suspension (403 UPLOAD_SUSPENDED).
    {
      const gate = await getUploadGate(userId);
      if (!gate.allowed) {
        return NextResponse.json(gate.body, { status: 403 });
      }
    }

    // Reject oversized JSON bodies before parsing.
    const declaredLength = Number.parseInt(
      request.headers.get("content-length") ?? "",
      10,
    );
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_ASSEMBLY_REQUEST_BYTES
    ) {
      return NextResponse.json(
        { error: "Assembly request body too large" },
        { status: 413 },
      );
    }

    // Extract body data
    const data = await request.json();
    const {
      fileId,
      fileName,
      tags: requestTags,
      contentRating: requestContentRating,
      autoTag: requestAutoTag,
    } = data;
    const autoTag = requestAutoTag === true;

    if (!fileId || !fileName) {
      return NextResponse.json(
        { error: "Missing fileId or fileName" },
        { status: 400 },
      );
    }

    const baseFileName = path
      .basename(String(fileName))
      .replace(/[^\w.-]/g, "_");
    if (!baseFileName || baseFileName === "." || baseFileName === "..") {
      return NextResponse.json({ error: "Invalid fileName" }, { status: 400 });
    }

    // Sanitize fileId for security
    const sanitizedFileId = validateAndSanitizePath(String(fileId));
    if (!sanitizedFileId) {
      return NextResponse.json({ error: "Invalid file ID" }, { status: 400 });
    }

    // Directory with the chunks
    const userRootDir = join(CHUNKS_DIR, userId);
    userChunkDir = join(userRootDir, sanitizedFileId);
    if (!isStrictlyContained(userRootDir, userChunkDir)) {
      return NextResponse.json({ error: "Invalid file ID" }, { status: 400 });
    }

    try {
      // Check if chunk directory exists
      await fs.access(userChunkDir);
    } catch (error) {
      return NextResponse.json(
        { error: "No chunks found for this file" },
        { status: 404 },
      );
    }

    // List all chunk files
    const files = await fs.readdir(userChunkDir);
    const chunkFiles = files
      .filter((f) => f.startsWith("chunk-"))
      .sort((a, b) => {
        const numA = parseInt(a.split("-")[1], 10);
        const numB = parseInt(b.split("-")[1], 10);
        return numA - numB;
      });

    if (chunkFiles.length === 0) {
      return NextResponse.json(
        { error: "No chunks found for assembly" },
        { status: 400 },
      );
    }

    if (chunkFiles.length > MAX_TOTAL_CHUNKS) {
      return NextResponse.json(
        { error: `Too many chunks (max ${MAX_TOTAL_CHUNKS})` },
        { status: 400 },
      );
    }

    // Ensure the chunk sequence is complete and contiguous (0..n-1)
    for (let i = 0; i < chunkFiles.length; i++) {
      const chunkNumber = Number.parseInt(chunkFiles[i].split("-")[1], 10);
      if (!Number.isInteger(chunkNumber) || chunkNumber !== i) {
        return NextResponse.json(
          { error: "Missing or invalid chunk sequence" },
          { status: 400 },
        );
      }
    }

    const meta = await readSessionMeta(userChunkDir);

    // Bind the session to the caller before touching any bytes. A session id
    // is never a capability: every message is owned by the authenticated user
    // recorded at chunk time, and foreign/mismatched sessions answer 404 (no
    // existence oracle).
    if (meta.ownerId !== userId) {
      return NextResponse.json(
        { error: "Upload session not found" },
        { status: 404 },
      );
    }

    // The session declared how many chunks it would send — require all of
    // them before assembling a possibly truncated file.
    if (
      typeof meta.totalChunks === "number" &&
      meta.totalChunks > 0 &&
      chunkFiles.length !== meta.totalChunks
    ) {
      return NextResponse.json(
        {
          error: `Missing chunks: expected ${meta.totalChunks}, received ${chunkFiles.length}`,
        },
        { status: 400 },
      );
    }

    console.log(
      `Found ${chunkFiles.length} chunks for assembly of file ${baseFileName}`,
    );

    // Server-generated temp name: no client string ever reaches a path.
    await fs.mkdir(TEMP_DIR, { recursive: true });
    const tempFileName = `assemble_${crypto.randomBytes(16).toString("hex")}.part`;
    tempFilePath = join(TEMP_DIR, tempFileName);
    if (!isStrictlyContained(TEMP_DIR, tempFilePath)) {
      return NextResponse.json(
        { error: "Invalid temporary file path" },
        { status: 400 },
      );
    }
    // Never append to a leftover file from an earlier attempt.
    await fs.rm(tempFilePath, { force: true });

    // Merge chunks. Each chunk is capped, so the loop stays bounded.
    let assembledBytes = 0;
    mergeStarted = true;
    for (const chunkFile of chunkFiles) {
      const chunkPath = join(userChunkDir, chunkFile);
      if (!isStrictlyContained(userChunkDir, chunkPath)) {
        return NextResponse.json(
          { error: "Invalid chunk path" },
          { status: 400 },
        );
      }

      const chunkData = await fs.readFile(chunkPath);

      // Per-chunk cap (defence in depth: chunk route already enforces it).
      if (chunkData.length > MAX_CHUNK_SIZE) {
        return NextResponse.json(
          {
            error: `Chunk too large. Maximum chunk size is ${MAX_CHUNK_SIZE / (1024 * 1024)}MB.`,
          },
          { status: 413 },
        );
      }

      assembledBytes += chunkData.length;
      if (assembledBytes > MAX_UPLOAD_SIZE) {
        return NextResponse.json(
          {
            error: `File exceeds the maximum size of ${MAX_UPLOAD_SIZE / (1024 * 1024)}MB`,
          },
          { status: 413 },
        );
      }

      await fs.appendFile(tempFilePath, chunkData);
    }

    // Verify what actually landed on disk.
    const assembledStat = await fs.stat(tempFilePath);
    const assembledSize = assembledStat.size;

    if (assembledSize <= 0) {
      return NextResponse.json(
        { error: "Assembled file is empty" },
        { status: 400 },
      );
    }

    if (assembledSize > MAX_UPLOAD_SIZE) {
      return NextResponse.json(
        {
          error: `File exceeds the maximum size of ${MAX_UPLOAD_SIZE / (1024 * 1024)}MB`,
        },
        { status: 413 },
      );
    }

    // The session must have declared a valid total and the bytes on disk must
    // match both the declared total and the per-chunk accounting recorded at
    // chunk time (rejects truncated / padded / swapped sessions).
    if (
      typeof meta.totalFileSize !== "number" ||
      !Number.isFinite(meta.totalFileSize) ||
      meta.totalFileSize <= 0 ||
      meta.totalFileSize > MAX_UPLOAD_SIZE
    ) {
      return NextResponse.json(
        { error: "Upload session has an invalid declared file size" },
        { status: 400 },
      );
    }
    if (assembledSize !== meta.totalFileSize) {
      return NextResponse.json(
        {
          error: `Assembled file size (${assembledSize} bytes) does not match the declared size (${meta.totalFileSize} bytes)`,
        },
        { status: 400 },
      );
    }
    if (
      typeof meta.bytesReceived === "number" &&
      meta.bytesReceived !== assembledSize
    ) {
      return NextResponse.json(
        {
          error: `Chunk accounting (${meta.bytesReceived} bytes) does not match the assembled file (${assembledSize} bytes)`,
        },
        { status: 400 },
      );
    }
    if (
      typeof meta.totalChunks === "number" &&
      meta.totalChunks > 0 &&
      chunkFiles.length !== meta.totalChunks
    ) {
      return NextResponse.json(
        { error: "Chunk count does not match the upload session" },
        { status: 400 },
      );
    }

    // Read the merged file
    const fileBuffer = await fs.readFile(tempFilePath);

    // Check file type (support both video and image formats)
    const fileType = await fileTypeFromStream(
      Readable.toWeb(Readable.from(fileBuffer)),
    );
    if (!fileType || !(fileType.mime.startsWith("video/") || fileType.mime.startsWith("image/"))) {
      return NextResponse.json(
        { error: `Assembled file type not supported: ${fileType?.mime || "unknown"}` },
        { status: 400 },
      );
    }

    let chunkTags: string[] = [];
    let chunkContentRating: "safe" | "sketchy" | "unsafe" = DEFAULT_CONTENT_RATING;

    // Same normalization/validation as every other layer (trim → lowercase →
    // whitespace to "_", single charset regex). Rejects fail loudly with a
    // 400 naming each tag — never a silent partial tag list.
    const rawChunkTags: unknown[] = Array.isArray(requestTags)
      ? requestTags
      : Array.isArray(meta.tags)
        ? meta.tags
        : [];

    const { tags: normalizedChunkTags, rejected: rejectedChunkTags } =
      normalizeTagList(rawChunkTags);

    if (rejectedChunkTags.length > 0) {
      const details = rejectedChunkTags
        .map((r) => tagRejectMessage(r.input, r.reason))
        .join(" ");
      return NextResponse.json(
        { error: `Invalid tags rejected: ${details}` },
        { status: 400 },
      );
    }

    if (normalizedChunkTags.length > TAG_MAX_COUNT) {
      return NextResponse.json(
        { error: `Max ${TAG_MAX_COUNT} tags allowed` },
        { status: 400 },
      );
    }

    if (!autoTag && normalizedChunkTags.length < TAG_MIN_COUNT) {
      return NextResponse.json(
        {
          error: `At least ${TAG_MIN_COUNT} tags are required (got ${normalizedChunkTags.length})`,
        },
        { status: 400 },
      );
    }

    chunkTags = normalizedChunkTags;

    if (requestContentRating && ["safe", "sketchy", "unsafe"].includes(requestContentRating)) {
      chunkContentRating = requestContentRating as "safe" | "sketchy" | "unsafe";
    } else if (requestContentRating) {
      // Explicit but invalid rating → reject loudly (no silent downgrade).
      return NextResponse.json(
        {
          error: `contentRating must be one of: ${CONTENT_RATINGS.join(", ")}`,
        },
        { status: 400 },
      );
    } else {
      chunkContentRating = isContentRating(meta.contentRating)
        ? meta.contentRating
        : DEFAULT_CONTENT_RATING;
    }

    // Reserve the quota ATOMICALLY before any post is created. If we cannot
    // reserve, nothing is written; if processing fails afterwards, the
    // reservation is released in `finally`.
    const reservation = await reserveStorageQuota(userId, assembledSize);
    if (!reservation.allowed) {
      return NextResponse.json(
        { error: reservation.errorMessage || "Storage quota exceeded" },
        { status: 429 },
      );
    }
    reservedBytes = assembledSize;

    // Upload verarbeiten
    console.log(
      `Processing assembled file: ${baseFileName} (${fileType.mime})`,
    );
    const processedUpload = await processUpload(
      fileBuffer,
      baseFileName,
      fileType.mime,
      userId,
      chunkContentRating as "safe" | "sketchy" | "unsafe",
      chunkTags,
      undefined,
      undefined,
      autoTag,
    );

    // Account for the difference between what we reserved (input bytes) and
    // what was actually stored (transcoded/optimised output).
    const storedSize = processedUpload.size;
    if (storedSize > reservedBytes) {
      const topUp = await reserveStorageQuota(userId, storedSize - reservedBytes).catch(
        (error) => {
          console.warn(
            "⚠️ Could not top up storage reservation:",
            error instanceof Error ? error.message : "Unknown error",
          );
          return null;
        },
      );
      if (topUp?.allowed) {
        reservedBytes = storedSize;
      }
    } else if (storedSize < reservedBytes) {
      await releaseStorageQuota(userId, reservedBytes - storedSize);
      reservedBytes = storedSize;
    }

    // Keep the reservation: the bytes are now on disk.
    reservationCommitted = true;

    // Premium points for the finished upload (best-effort, never blocks).
    await awardPoints(
      userId,
      "upload",
      {
        relatedType: "post",
        relatedId: String(processedUpload.id),
        actorId: userId,
      },
      uploadPointKey(processedUpload.id),
    ).catch((error) =>
      console.warn(
        "Premium points award failed for assembled upload:",
        error instanceof Error ? error.message : "Unknown error",
      ),
    );

    return NextResponse.json({
      success: true,
      message: "File successfully assembled and processed",
      file: {
        id: processedUpload.id,
        filename: processedUpload.filename,
        url: processedUpload.originalPath,
        thumbnailUrl: processedUpload.thumbnailUrl,
        rating: processedUpload.contentRating,
        uploadDate: processedUpload.uploadDate.toISOString(),
        tags: processedUpload.tags,
        uploader: userId,
        // 7.0.0 (WS-G): near-duplicate warning + advisory spam score.
        duplicateOf: processedUpload.duplicateOf ?? null,
        spamScore: processedUpload.spamScore ?? 0,
      },
    });
  } catch (error) {
    console.error("Error assembling chunks:", error);
    // Keep the processUpload contract: client errors (blocklisted hash = 403,
    // validation = 400) must reach the client with their own status instead of
    // a generic 500.
    if (error instanceof ApplicationError && error.statusCode < 500) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Failed to assemble chunks" },
      { status: 500 },
    );
  } finally {
    // Never leak the merged temp file, and never leave a reservation behind
    // when the upload did not complete.
    if (tempFilePath) {
      await fs.unlink(tempFilePath).catch(() => {});
    }
    if (userChunkDir && mergeStarted) {
      await fs.rm(userChunkDir, { recursive: true, force: true }).catch(() => {});
    }
    if (reservedBytes > 0 && !reservationCommitted && ownerId) {
      await releaseStorageQuota(ownerId, reservedBytes);
    }
  }
}
