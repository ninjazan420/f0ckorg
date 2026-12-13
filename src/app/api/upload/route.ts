import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import {
  processUpload,
  downloadImageFromUrl,
  initializeUploadDirectories,
  ContentRating,
  DEFAULT_CONTENT_RATING,
  getTempFileOwnerId,
  getTranscodeProgress,
  getUploaderTier,
  normalizeTempOwnerSegment,
} from "@/lib/upload";
import {
  CONTENT_RATINGS,
  RESTRICTED_UPLOAD_MESSAGE,
  isContentRating,
  isRestrictedRating,
  normalizeContentRating,
  resolveContentAccess,
  restrictedUploadResponse,
} from "@/lib/content-access";
import {
  maxUploadBytesForTier,
  uploadLimitMessage,
} from "@/lib/upload-limits";import { rateLimit } from "@/lib/rateLimit";
import {
  TAG_MAX_COUNT,
  TAG_MIN_COUNT,
  normalizeTagList,
  tagRejectMessage,
} from "@/lib/tags";
import dbConnect from "@/lib/db/mongodb";
import { fileTypeFromStream } from "file-type";
import { Readable } from "stream";
import { checkUploadLimit } from "@/lib/upload-limit";
import {
  ApplicationError,
  ErrorType,
  createErrorResponse,
} from "@/lib/error-handling";
import fs from "fs/promises";
import path from "path";
import { getVideoMetadata } from "@/lib/video-utils";
import {
  MAX_UPLOAD_SIZE,
  releaseStorageQuota,
  reserveStorageQuota,
} from "@/lib/storage-quota";
import { getUploadGate } from "@/lib/user-restrictions-server";
import { awardPoints } from "@/lib/premium-points-server";
import { uploadPointKey } from "@/lib/premium-points";

// Multipart framing overhead (boundaries and part headers).
const MULTIPART_OVERHEAD_BYTES = 5 * 1024 * 1024;
// Hard cap for the whole request body: two max-size files plus framing.
const MAX_REQUEST_BYTES = MAX_UPLOAD_SIZE * 2 + MULTIPART_OVERHEAD_BYTES;

const TEMP_DIR = path.join(process.cwd(), "public", "uploads", "temp");

/** Strict containment test (path.relative, never a string prefix). */
function isStrictlyContained(baseDir: string, targetPath: string): boolean {
  const relative = path.relative(path.resolve(baseDir), path.resolve(targetPath));
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

// Extract tags from FormData. Normalization is identical to every other
// layer (trim → lowercase → inner whitespace to "_", single charset regex,
// 30-char limit). Invalid entries are NEVER silently dropped: they fail the
// item with an explicit message naming each rejected tag and why.
function extractTags(
  formData: FormData,
  options: { autoTag?: boolean } = {},
): string[] {
  const autoTag = options.autoTag === true;
  const tagsData = formData.get("tags");
  if (!tagsData || typeof tagsData !== "string" || !tagsData.trim()) {
    if (autoTag) return [];
    throw new Error("Tags are required");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(tagsData);
  } catch {
    throw new Error("Tags must be a valid JSON array");
  }

  if (!Array.isArray(parsed)) {
    throw new Error("Tags must be a valid JSON array");
  }

  const { tags: unique, rejected } = normalizeTagList(parsed);

  if (rejected.length > 0) {
    const details = rejected
      .map((r) => tagRejectMessage(r.input, r.reason))
      .join(" ");
    throw new Error(`Invalid tags rejected: ${details}`);
  }

  if (unique.length > TAG_MAX_COUNT) {
    throw new Error(`Max ${TAG_MAX_COUNT} tags allowed`);
  }

  if (!autoTag && unique.length < TAG_MIN_COUNT) {
    throw new Error(
      `At least ${TAG_MIN_COUNT} tags are required (got ${unique.length})`,
    );
  }

  return unique;
}

/**
 * Reserve quota for a payload, then reconcile the reservation with the size
 * actually written by `processUpload` (transcoding/optimising changes it).
 * Returns the number of bytes currently held for this upload.
 */
async function reserveForUpload(
  userId: string | null,
  inputSize: number,
): Promise<number> {
  if (!userId) return 0;
  const reservation = await reserveStorageQuota(userId, inputSize);
  if (!reservation.allowed) {
    throw new ApplicationError(
      reservation.errorMessage || "Storage quota exceeded",
      ErrorType.QuotaError,
      429,
    );
  }
  return inputSize;
}

async function reconcileReservation(
  userId: string | null,
  reservedBytes: number,
  storedBytes: number,
): Promise<void> {
  if (!userId || reservedBytes <= 0) return;
  const delta = storedBytes - reservedBytes;
  if (delta > 0) {
    try {
      const extra = await reserveStorageQuota(userId, delta);
      if (!extra.allowed) {
        console.warn(
          "⚠️ Upload stored more than reserved and no quota was left:",
          extra.errorMessage,
        );
      }
    } catch (error) {
      console.warn(
        "⚠️ Could not top up storage reservation:",
        error instanceof Error ? error.message : "Unknown error",
      );
    }
    return;
  }
  if (delta < 0) {
    await releaseStorageQuota(userId, -delta);
  }
}

/**
 * Premium points for a successful upload (best-effort): credited only when
 * a signed-in user is the proven uploader — anonymous uploads and uploads
 * flagged "upload anonymously" (`userId` null at the call sites) earn
 * nothing. Never throws; a points failure must not fail the upload.
 */
async function awardUploadPremiumPoints(
  userId: string | null,
  postId: number,
): Promise<void> {
  if (!userId) return;
  await awardPoints(
    userId,
    "upload",
    { relatedType: "post", relatedId: String(postId), actorId: userId },
    uploadPointKey(postId),
  ).catch((error) =>
    console.warn(
      "Premium points award failed for upload:",
      error instanceof Error ? error.message : "Unknown error",
    ),
  );
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const uploadId = searchParams.get("uploadId");
  if (!uploadId)
    return NextResponse.json({ error: "Missing uploadId" }, { status: 400 });
  return NextResponse.json({ progress: getTranscodeProgress(uploadId) });
}

export async function POST(request: NextRequest) {
  try {
    // Write policy: restricted (sketchy/unsafe) uploads require a session or
    // a full-scope API key. Anonymous visitors may still upload safe content.
    // This runs before any filesystem/database work.
    const access = await resolveContentAccess(request, {
      allowApiKeyScopes: ["full"],
    });
    if (access.source === "api-key" && access.apiKeyScope === "read") {
      return NextResponse.json(
        { error: "Read-only API keys cannot upload" },
        { status: 403 },
      );
    }
    // `ownerId` is the PROVEN identity and is never nulled by the
    // "upload anonymously" flag — it is what temp files are bound to.
    const ownerId = access.userId;
    let userId = access.userId; // null for anonymous safe uploads

    console.log("Starting upload process...");

    await initializeUploadDirectories();
    await dbConnect();

    // Upload gate (staff actions, see
    // /api/moderation/users/<name>/restrictions): a freshly read
    // `role: "banned"` lock (403 ACCOUNT_BANNED) or an active time-boxed
    // upload suspension (403 UPLOAD_SUSPENDED). Anonymous uploads carry no
    // identity to check and stay allowed (safe policy).
    {
      const gate = await getUploadGate(ownerId);
      if (!gate.allowed) {
        return NextResponse.json(gate.body, { status: 403 });
      }
    }

    // Rate limiting (10 uploads per minute)
    const rateLimitResult = await rateLimit({
      request,
      limit: 10,
      window: 60 * 1000, // 1 minute
    });

    if (!rateLimitResult.success) {
      return NextResponse.json(
        {
          error:
            rateLimitResult.message ||
            "Rate limit exceeded. Please try again later.",
        },
        { status: 429 },
      );
    }

    // Reject oversized bodies BEFORE the multipart parser buffers them.
    const declaredLength = Number.parseInt(
      request.headers.get("content-length") ?? "",
      10,
    );
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_REQUEST_BYTES
    ) {
      return NextResponse.json(
        {
          error: `Request body too large. Maximum request size is ${Math.floor(
            MAX_REQUEST_BYTES / (1024 * 1024),
          )}MB.`,
        },
        { status: 413 },
      );
    }

    // Per-hour upload limit BEFORE parsing the body.
    const limitCheck = await checkUploadLimit(ownerId);
    if (!limitCheck.allowed) {
      return NextResponse.json({ error: limitCheck.reason }, { status: 429 });
    }

    // Parse form data
    const formData = await request.formData();
    const files = formData.getAll("file") as File[];
    let imageUrl = formData.get("imageUrl") as string | null;
    if (!imageUrl) {
      imageUrl = formData.get("url") as string | null;
    }
    const tempFilePath = formData.get("tempFilePath") as string | null;
    const rawRating = formData.get("rating") as string | null;
    const uploadId = formData.get("uploadId") as string | null;
    const uploadAnonymously = formData.get("uploadAnonymously") === "true";
    const autoTag = formData.get("autoTag") === "true";
    if (uploadAnonymously) {
      userId = null;
    }

    console.log("Upload request received:", {
      filesCount: files.length,
      imageUrl: imageUrl ? "present" : "not present",
      tempFilePath: tempFilePath ? "present" : "not present",
      rating: rawRating || DEFAULT_CONTENT_RATING,
    });

    // Rating policy (server-enforced, fail-closed):
    //   safe     → anonymous uploads allowed
    //   sketchy  → session or full-scope API key required
    //   unsafe   → session or full-scope API key required
    // An unknown rating is rejected loudly instead of silently downgraded.
    if (rawRating !== null && !isContentRating(rawRating)) {
      return NextResponse.json(
        {
          error: `rating must be one of: ${CONTENT_RATINGS.join(", ")}`,
        },
        { status: 400 },
      );
    }
    const rating = normalizeContentRating(rawRating);

    if (isRestrictedRating(rating) && !access.authenticated) {
      return restrictedUploadResponse(
        RESTRICTED_UPLOAD_MESSAGE,
        rating as string,
      );
    }

    // Get tags if provided
    const tags = extractTags(formData, { autoTag });

    // Tier drives every size limit (GIF: 10/50 MB, everything else: 100 MB).
    // The exact same helper is used by the URL import and the chunked upload.
    const tier = await getUploaderTier(userId);

    // Check if we have either files or imageUrl
    if (!files.length && !imageUrl) {
      return NextResponse.json(
        { error: "No file or image URL provided" },
        { status: 400 },
      );
    }

    // Allowed content types (checked against DETECTED content below).
    const validFileTypes = [
      // Image formats
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/webp",
      "image/avif",
      "image/heif",
      "image/heic",
      "image/bmp",
      "image/tiff",
      "image/svg+xml",
      // Animated image formats
      "image/apng",
      // Video formats
      "video/webm",
      "video/mp4",
      "video/quicktime",
      "video/avi",
      "video/x-msvideo",
      "video/mkv",
      "video/x-matroska",
      "video/ogg",
      "video/x-mov",
    ];

    // Early, allocation-free size gate: `File.size` is known from the parsed
    // part headers, so oversized files are rejected before `arrayBuffer()`.
    for (const file of files) {
      if (file.size === 0) {
        return NextResponse.json(
          { error: `Empty file: ${file.name}` },
          { status: 400 },
        );
      }
      const maxBytes = maxUploadBytesForTier(
        tier.isPremium,
        file.type,
        file.name,
      );
      if (file.size > maxBytes) {
        return NextResponse.json(
          {
            error: uploadLimitMessage(
              file.name,
              file.size,
              tier.isPremium,
              file.type,
            ),
          },
          { status: 413 },
        );
      }
    }

    const results = [];

    // Process uploaded files
    for (const file of files) {
      // Convert file to buffer for processing
      const buffer = Buffer.from(await file.arrayBuffer());

      // Determine actual file type from content
      const detectedType = await fileTypeFromStream(
        Readable.toWeb(Readable.from(buffer)),
      );
      if (!detectedType) {
        return NextResponse.json(
          { error: `Could not determine file type` },
          { status: 400 },
        );
      }

      // MIME type check against whitelist
      if (!validFileTypes.includes(detectedType.mime)) {
        return NextResponse.json(
          { error: `Unsupported file type: ${detectedType.mime}` },
          { status: 400 },
        );
      }

      // Additional check for video files
      if (detectedType.mime.startsWith("video/")) {
        console.log("🎬 Processing video file:", file.name);
        try {
          // Extract video metadata with ffprobe (requires FFmpeg)
          const videoMetadata = await getVideoMetadata(buffer);

          // Log video metadata for debugging
          console.log(`Video metadata: ${videoMetadata.width}x${videoMetadata.height}, ${videoMetadata.durationSeconds}s`);

          // Maximum video duration (5 minutes)
          const maxDurationSeconds = 300;
          if (videoMetadata.durationSeconds > maxDurationSeconds) {
            return NextResponse.json(
              {
                error: `Video duration exceeds the maximum limit of ${maxDurationSeconds} seconds`,
              },
              { status: 400 },
            );
          }

          // Maximum resolution (4K)
          const maxResolution = 3840 * 2160;
          if (videoMetadata.width * videoMetadata.height > maxResolution) {
            return NextResponse.json(
              { error: `Video resolution exceeds the maximum limit of 4K` },
              { status: 400 },
            );
          }
        } catch (videoError) {
          console.warn("⚠️ Could not extract video metadata (proceeding anyway):", videoError instanceof Error ? videoError.message : "Unknown error");
          // Continue with upload even if metadata extraction fails
          // This can happen if FFmpeg is not installed or file format is unsupported
        }
      }

      // Re-check with the DETECTED type: a file declared as PNG but really a
      // GIF must hit the same tier limit (413, never a generic failure).
      const detectedMax = maxUploadBytesForTier(
        tier.isPremium,
        detectedType.mime,
        file.name,
      );
      if (buffer.length > detectedMax) {
        return NextResponse.json(
          {
            error: uploadLimitMessage(
              file.name,
              buffer.length,
              tier.isPremium,
              detectedType.mime,
            ),
          },
          { status: 413 },
        );
      }

      // Reserve quota atomically; released again if processing fails.
      const reservedBytes = await reserveForUpload(userId, buffer.length);

      try {
        console.log(`Processing file upload: ${file.name}`);

        // Process the upload
        const processedUpload = await processUpload(
          buffer,
          file.name,
          detectedType.mime,
          userId,
          rating,
          tags,
          uploadId || undefined,
          imageUrl || undefined,
          autoTag,
        );

        // Count the bytes actually stored (not the upload size).
        await reconcileReservation(userId, reservedBytes, processedUpload.size);

        console.log(`Successfully processed file: ${file.name}`);
        console.log("Paths:", {
          original: processedUpload.originalPath,
          thumbnail: processedUpload.thumbnailUrl,
        });

        results.push({
          id: processedUpload.id,
          filename: processedUpload.filename,
          url: processedUpload.originalPath,
          thumbnailUrl: processedUpload.thumbnailUrl,
          rating: rating,
          uploadDate: new Date().toISOString(),
          tags: processedUpload.tags,
          tagErrors: (processedUpload as { tagErrors?: { tag: string; reason: string }[] }).tagErrors ?? [],
          uploader: userId ? "User" : "Anonymous",
          // 7.0.0 (WS-G): near-duplicate warning + advisory spam score.
          duplicateOf: processedUpload.duplicateOf ?? null,
          spamScore: processedUpload.spamScore ?? 0,
        });

        // Premium points (best-effort): the file is stored, credit the uploader.
        await awardUploadPremiumPoints(userId, processedUpload.id);
      } catch (err) {
        console.error(`Error processing file ${file.name}:`, err);
        await releaseStorageQuota(userId ?? "", reservedBytes);
        throw err;
      }
    }

    // Process image from URL if provided
    if (imageUrl) {
      // URL imports are a Premium feature. The dedicated temp-download route
      // enforces this too; this guard closes the direct-API path, where a
      // caller could otherwise skip that route entirely.
      const role = access.role ?? null;
      const isStaff = role === "admin" || role === "moderator";
      if (!tier.isPremium && !isStaff) {
        return NextResponse.json(
          {
            error:
              "URL uploads are a Premium feature. Upgrade to import from a link - direct file uploads stay free.",
            code: "PREMIUM_REQUIRED",
          },
          { status: 403 },
        );
      }

      // The temp source is always removed, success or failure.
      let tempSourcePath: string | null = null;

      try {
        let buffer: Buffer;
        let contentType: string;
        let filename: string;

        if (tempFilePath) {
          console.log("Received tempFilePath:", tempFilePath);

          // Temp files are bound to the PROVEN identity. Anonymous visitors
          // cannot create one, so they can never consume one either — before
          // this check, any "temp_*" file was fair game for everybody.
          if (!ownerId) {
            return NextResponse.json(
              {
                error:
                  "Temp file uploads require a signed-in session. Please upload the file directly.",
              },
              { status: 403 },
            );
          }

          // Only the basename is used: no directory component from the
          // client can influence the resolved path.
          const tempBaseName = path.basename(String(tempFilePath).trim());
          if (
            !tempBaseName ||
            tempBaseName === "." ||
            tempBaseName === ".." ||
            tempBaseName.includes("\0")
          ) {
            return NextResponse.json(
              { error: "Invalid file path" },
              { status: 400 },
            );
          }

          const tempOwner = getTempFileOwnerId(tempBaseName);
          if (
            !tempOwner ||
            tempOwner === "anon" ||
            tempOwner !== normalizeTempOwnerSegment(ownerId)
          ) {
            return NextResponse.json(
              { error: "Temp file does not belong to current user" },
              { status: 403 },
            );
          }

          const resolvedTempPath = path.join(TEMP_DIR, tempBaseName);
          if (!isStrictlyContained(TEMP_DIR, resolvedTempPath)) {
            console.error("Path traversal attempt detected:", {
              tempFilePath,
              resolvedTempPath,
            });
            return NextResponse.json(
              { error: "Invalid file path (outside upload directory)" },
              { status: 400 },
            );
          }

          try {
            const stat = await fs.stat(resolvedTempPath);
            if (!stat.isFile()) {
              throw new Error("Temp path is not a file");
            }
            if (stat.size <= 0) {
              throw new Error("Temp file is empty");
            }
            if (stat.size > MAX_UPLOAD_SIZE) {
              await fs.unlink(resolvedTempPath).catch(() => {});
              return NextResponse.json(
                {
                  error: `File size exceeds the maximum limit of ${MAX_UPLOAD_SIZE / (1024 * 1024)}MB`,
                },
                { status: 413 },
              );
            }

            // From here on the temp file is owned by this request and is
            // deleted in the finally block - success or failure.
            tempSourcePath = resolvedTempPath;
            buffer = await fs.readFile(resolvedTempPath);
            filename = tempBaseName;

            // Detect the real type instead of guessing from the extension.
            const tempType = await fileTypeFromStream(
              Readable.toWeb(Readable.from(buffer)),
            );
            contentType = tempType?.mime ?? "image/jpeg";

            // Same tier-aware limit as the multipart path.
            const tempMax = maxUploadBytesForTier(
              tier.isPremium,
              contentType,
              filename,
            );
            if (buffer.length > tempMax) {
              return NextResponse.json(
                {
                  error: uploadLimitMessage(
                    filename,
                    buffer.length,
                    tier.isPremium,
                    contentType,
                  ),
                },
                { status: 413 },
              );
            }

            console.log("Successfully read temporary file:", filename);
          } catch (error) {
            console.error("Error reading temp file:", error);
            // A broken temp file must not leak just because we fell back.
            if (tempSourcePath) {
              await fs.unlink(tempSourcePath).catch(() => {});
              tempSourcePath = null;
            }
            console.log(
              "Falling back to downloading image from URL:",
              imageUrl,
            );
            const downloadedImage = await downloadImageFromUrl(
              imageUrl,
              ownerId ?? undefined,
              { isPremium: tier.isPremium },
            );
            buffer = await fs.readFile(downloadedImage.tempFilePath);
            tempSourcePath = downloadedImage.tempFilePath;
            contentType = downloadedImage.contentType;
            filename = downloadedImage.filename;
          }
        } else {
          // Download the image from URL
          console.log("Downloading image directly from URL:", imageUrl);
          const downloadedImage = await downloadImageFromUrl(
            imageUrl,
            ownerId ?? undefined,
            { isPremium: tier.isPremium },
          );
          buffer = await fs.readFile(downloadedImage.tempFilePath);
          tempSourcePath = downloadedImage.tempFilePath;
          contentType = downloadedImage.contentType;
          filename = downloadedImage.filename;
        }

        // Process the upload with the image
        console.log("Processing upload for:", filename);
        const reservedBytes = await reserveForUpload(userId, buffer.length);

        let processedUpload: Awaited<ReturnType<typeof processUpload>>;
        try {
          processedUpload = await processUpload(
            buffer,
            filename,
            contentType,
            userId,
            rating,
            tags,
            uploadId || undefined,
            imageUrl || undefined,
            autoTag,
          );
        } catch (processError) {
          await releaseStorageQuota(userId ?? "", reservedBytes);
          throw processError;
        }

        await reconcileReservation(userId, reservedBytes, processedUpload.size);

        results.push({
          id: processedUpload.id,
          filename: processedUpload.filename,
          url: processedUpload.originalPath,
          thumbnailUrl: processedUpload.thumbnailUrl,
          rating: rating,
          uploadDate: new Date().toISOString(),
          tags: processedUpload.tags,
          tagErrors: (processedUpload as { tagErrors?: { tag: string; reason: string }[] }).tagErrors ?? [],
          uploader: userId ? "User" : "Anonymous",
          // 7.0.0 (WS-G): near-duplicate warning + advisory spam score.
          duplicateOf: processedUpload.duplicateOf ?? null,
          spamScore: processedUpload.spamScore ?? 0,
        });

        // Premium points (best-effort): the URL import is stored, credit the uploader.
        await awardUploadPremiumPoints(userId, processedUpload.id);
      } catch (error) {
        console.error("Error processing image URL:", error);
        if (error instanceof ApplicationError && error.statusCode < 500) {
          return NextResponse.json(
            { error: error.message },
            { status: error.statusCode },
          );
        }
        if (error instanceof Error && "statusCode" in error) {
          const status = Number(
            (error as { statusCode?: number }).statusCode ?? 500,
          );
          return NextResponse.json(
            { error: error.message },
            { status: Number.isFinite(status) ? status : 500 },
          );
        }
        const message =
          error instanceof Error && error.message
            ? error.message
            : "Failed to process image URL";
        return NextResponse.json({ error: message }, { status: 500 });
      } finally {
        // The temp source is single-use: delete it even when processing
        // throws, so it can never be replayed by anyone.
        if (tempSourcePath) {
          await fs.unlink(tempSourcePath).catch((error) => {
            console.error("Failed to delete temp file:", error);
          });
        }
      }
    }

    // Revalidate paths if needed
    if (results.length > 0) {
      revalidatePath("/");
      revalidatePath("/posts");
      revalidatePath("/sitemap_uploads.xml");
    }

    return NextResponse.json(
      {
        success: true,
        files: results.map((result) => ({
          ...result,
          id: result.id,
        })),
        file: results[0], // For backward compatibility
      },
      {
        headers: {
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
          Expires: "0",
        },
      },
    );
  } catch (error) {
    console.error("Upload error:", error);
    return createErrorResponse(error);
  }
}
