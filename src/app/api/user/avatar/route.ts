import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import path from "path";
import { writeFile, mkdir, unlink, access } from "fs/promises";
import { v4 as uuidv4 } from "uuid";
import User from "@/models/User";
import dbConnect from "@/lib/db/mongodb";
import { fileTypeFromStream } from "file-type";
import { Readable } from "stream";
import { revalidatePath } from "next/cache";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  avatarStaticUrl,
  isPremiumAvatarUser,
  validateAvatarUpload,
} from "@/lib/avatar";

// Process form data with file
async function processFormData(
  req: NextRequest,
): Promise<{ buffer: Buffer; sizeBytes: number } | { error: string }> {
  const formData = await req.formData();
  const avatarFile = formData.get("avatar") as File | null;

  if (!avatarFile) {
    return { error: "No avatar file provided" };
  }

  const buffer = Buffer.from(await avatarFile.arrayBuffer());
  return { buffer, sizeBytes: buffer.length };
}

// Utility function to verify file exists
async function fileExists(filePath: string) {
  try {
    await access(filePath);
    return true;
  } catch (error) {
    console.warn("Avatar file existence check failed:", error);
    return false;
  }
}

/**
 * Resolve a stored avatar URL to an absolute path, but only if it stays inside
 * `public/`. A stored value is data, not a trusted path: `../.env` used to be
 * joined blindly and then unlinked.
 */
function resolvePublicPath(url: string): string | null {
  if (!url || typeof url !== "string") return null;
  const publicDir = path.resolve(process.cwd(), "public");
  const resolved = path.resolve(publicDir, "." + (url.startsWith("/") ? url : "/" + url));
  if (resolved !== publicDir && !resolved.startsWith(publicDir + path.sep)) {
    return null;
  }
  return resolved;
}

/**
 * Generate a static JPG poster (first frame) for an animated GIF so
 * `prefers-reduced-motion` clients can render a still image.
 * Returns the poster filename, or null when generation fails.
 * The animated original is always kept untouched.
 */
async function generateStaticPoster(
  gifBuffer: Buffer,
  avatarsDir: string,
  baseName: string,
): Promise<string | null> {
  try {
    const sharp = (await import("sharp")).default;
    const poster = await sharp(gifBuffer, { animated: true })
      .resize(256, 256, { fit: "cover" })
      .jpeg({ quality: 82 })
      .toBuffer();
    const posterFilename = `${baseName}_static.jpg`;
    await writeFile(path.join(avatarsDir, posterFilename), poster);
    return posterFilename;
  } catch (error) {
    console.warn("Could not generate static avatar poster:", error);
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    // Get session
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Not authenticated", success: false },
        { status: 401 },
      );
    }

    const userId = session.user.id;

    // Rate limiting: 5 avatar uploads per minute per user
    const ip = req.headers.get("x-forwarded-for") || "anonymous";
    const rateLimitKey = `avatar_upload_${userId}_${ip}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 5, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }

    const parsed = await processFormData(req);

    if ("error" in parsed) {
      return NextResponse.json(
        { error: parsed.error, success: false },
        { status: 400 },
      );
    }

    const { buffer, sizeBytes } = parsed;

    // Security Check: Validate file type using magic numbers (never trust headers)
    const detectedType = await fileTypeFromStream(
      Readable.toWeb(Readable.from(buffer)),
    );

    // Tier check: GIF avatars require Premium; per-tier size limits
    await dbConnect();
    const uploader = await User.findById(userId)
      .select("role isPremium premium")
      .lean();
    const isPremium = isPremiumAvatarUser(uploader);

    const validation = validateAvatarUpload({
      mime: detectedType?.mime ?? null,
      sizeBytes: sizeBytes ?? buffer.length,
      isPremium,
    });

    if (!validation.ok) {
      const status = validation.error?.includes("require Premium") ? 403 : 400;
      return NextResponse.json(
        { error: validation.error, success: false, requiresPremium: !isPremium && !!validation.animated },
        { status },
      );
    }

    // Create avatar directory if it doesn't exist
    const avatarsDir = path.join(process.cwd(), "public", "uploads", "avatars");
    await mkdir(avatarsDir, { recursive: true });

    // Generate unique filename with timestamp to prevent caching issues.
    // The file is stored byte-for-byte so GIF animation is preserved.
    const timestamp = Date.now();
    const uniqueId = uuidv4().replace(/-/g, "");
    const extension = detectedType!.ext;
    const baseName = `avatar_${userId}_${uniqueId}_${timestamp}`;
    const filename = `${baseName}.${extension}`;
    const filePath = path.join(avatarsDir, filename);

    // Save file - make sure it's written completely before returning
    await writeFile(filePath, buffer);

    // Verify the file was written correctly
    const fileWasWritten = await fileExists(filePath);
    if (!fileWasWritten) {
      throw new Error("Failed to write avatar file to disk");
    }

    // For animated avatars, generate a static poster for reduced-motion clients
    let staticUrl: string | null = null;
    if (validation.animated) {
      const posterFilename = await generateStaticPoster(
        buffer,
        avatarsDir,
        baseName,
      );
      if (posterFilename) {
        staticUrl = `/uploads/avatars/${posterFilename}`;
      }
    }

    // Update avatar path in database
    const avatarUrl = `/uploads/avatars/${filename}`;

    // Delete old avatar if exists (plus its static poster)
    const user = await User.findById(userId);
    const oldAvatar: string | null = user?.avatar ?? null;
    if (oldAvatar && !oldAvatar.includes("defaultavatar")) {
      const oldAvatarPath = resolvePublicPath(oldAvatar);
      const oldStatic = avatarStaticUrl(oldAvatar);
      const oldStaticPath = oldStatic ? resolvePublicPath(oldStatic) : null;
      // Don't delete the old file immediately to prevent 404s during transition
      setTimeout(async () => {
        try {
          if (oldAvatarPath && (await fileExists(oldAvatarPath))) {
            await unlink(oldAvatarPath);
          }
          if (oldStaticPath && (await fileExists(oldStaticPath))) {
            await unlink(oldStaticPath);
          }
        } catch (error) {
          console.error("Could not delete old avatar:", error);
        }
      }, 5000); // 5 second delay before deleting old file
    }

    // Update database with new avatar URL
    await User.findByIdAndUpdate(userId, { avatar: avatarUrl });

    revalidatePath("/sitemap_users.xml");

    return NextResponse.json({
      success: true,
      avatarUrl,
      animated: validation.animated ?? false,
      staticUrl,
      requiresPremium: false,
    });
  } catch (error) {
    console.error("Avatar upload error:", error);
    return NextResponse.json(
      { error: "Error uploading avatar", success: false },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    // Get session
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Not authenticated", success: false },
        { status: 401 },
      );
    }

    const userId = session.user.id;

    // Rate limiting: 3 avatar deletions per minute per user
    const ip = req.headers.get("x-forwarded-for") || "anonymous";
    const rateLimitKey = `avatar_delete_${userId}_${ip}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 3, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }

    // Get user and current avatar
    await dbConnect();
    const user = await User.findById(userId);

    if (!user) {
      return NextResponse.json(
        { error: "User not found", success: false },
        { status: 404 },
      );
    }

    // If user has a custom avatar, delete it (plus its static poster)
    if (user.avatar && !user.avatar.includes("defaultavatar")) {
      const avatarPath = resolvePublicPath(user.avatar);
      if (avatarPath) {
        try {
          await unlink(avatarPath);
        } catch (error) {
          console.error("Could not delete avatar file:", error);
          // Continue even if delete fails
        }
      }
      const staticUrl = avatarStaticUrl(user.avatar);
      const staticPath = staticUrl ? resolvePublicPath(staticUrl) : null;
      if (staticPath) {
        try {
          await unlink(staticPath);
        } catch (error) {
          console.error("Could not delete static avatar poster:", error);
        }
      }
    }

    // Update user to remove avatar reference
    await User.findByIdAndUpdate(userId, { avatar: null });

    revalidatePath("/sitemap_users.xml");

    return NextResponse.json({
      success: true,
    });
  } catch (error) {
    console.error("Avatar delete error:", error);
    return NextResponse.json(
      { error: "Error deleting avatar", success: false },
      { status: 500 },
    );
  }
}
