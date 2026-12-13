import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { revalidatePath } from "next/cache";
import path from "path";
import { access, mkdir, unlink, writeFile } from "fs/promises";
import { Readable } from "stream";
import { v4 as uuidv4 } from "uuid";
import { fileTypeFromStream } from "file-type";

import User from "@/models/User";
import dbConnect from "@/lib/db/mongodb";
import { authOptions } from "@/lib/auth";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { isEffectivePremium, type PremiumAccessUser } from "@/lib/premium-access";
import {
  DEFAULT_PROFILE_THEME,
  PROFILE_HEADER_ACCEPTED_MIME,
  PROFILE_HEADER_MAX_BYTES,
  PROFILE_HEADER_MAX_WIDTH,
  normalizeProfileTheme,
  type ProfileTheme,
} from "@/lib/premiumStyles";

/**
 * Premium profile header image.
 *
 * POST   — multipart upload, premium (or staff) only.
 * DELETE — remove the stored image, allowed for the owner even after a
 *          subscription lapsed (so nobody is stuck with a stale header).
 *
 * Upload rules: max 5 MB, JPG/PNG/WebP only, verified by magic bytes (never by
 * the client's Content-Type / filename), then re-encoded through sharp with a
 * max width of 1600 px. Sharp does not carry EXIF/metadata over unless asked,
 * so the stored file is stripped automatically.
 */

const HEADER_SUBDIR = ["uploads", "profile-headers"] as const;
const MAX_UPLOAD_OVERSIZE_BYTES = 200 * 1024; // multipart framing slack

/** `image/jpeg` → "jpg", … - the extension that matches the re-encoder. */
const EXTENSION_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

function headersDir(): string {
  return path.join(process.cwd(), "public", ...HEADER_SUBDIR);
}

/**
 * Resolve a stored URL to an absolute path, but only if it stays inside
 * `public/uploads/profile-headers/`. A stored URL is data, not a path.
 */
function resolveStoredPath(url: string): string | null {
  const prefix = "/uploads/profile-headers/";
  if (!url.startsWith(prefix)) return null;
  const base = path.resolve(process.cwd(), "public", ...HEADER_SUBDIR);
  const resolved = path.resolve(base, url.slice(prefix.length));
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function removeStoredFile(url: string | null, delayMs = 0): Promise<void> {
  if (!url) return;
  const filePath = resolveStoredPath(url);
  if (!filePath) return;
  const run = async () => {
    try {
      if (await fileExists(filePath)) await unlink(filePath);
    } catch (error) {
      console.warn("Could not delete old profile header:", error);
    }
  };
  if (delayMs > 0) {
    // Give open tabs a moment to finish loading the old image.
    setTimeout(() => void run(), delayMs);
    return;
  }
  await run();
}

/** Current theme + premium entitlement for the signed-in user. */
async function loadOwner(userId: string) {
  const user = await User.findById(userId)
    .select("username role isPremium premium profileTheme")
    .lean();
  if (!user) return null;
  const raw = user as unknown as {
    username?: string;
    role?: string;
    isPremium?: boolean;
    premium?: { isActive?: boolean; endDate?: Date | null };
    profileTheme?: unknown;
  };
  return {
    username: raw.username ?? "",
    isPremium: isEffectivePremium(raw as PremiumAccessUser),
    theme: normalizeProfileTheme(raw.profileTheme),
  };
}

async function saveTheme(userId: string, theme: ProfileTheme): Promise<void> {
  // Write the whole subdocument so older documents (created before
  // profileTheme existed) get the schema defaults in one step.
  await User.updateOne(
    { _id: userId },
    { $set: { profileTheme: theme } },
    { runValidators: false },
  );
}

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Not authenticated", success: false },
        { status: 401 },
      );
    }
    const userId = session.user.id;

    const ip = req.headers.get("x-forwarded-for") || "anonymous";
    const limited = rateLimitLegacy(`profile_header_upload_${userId}_${ip}`, 5, 60);
    if (limited) return limited;

    // Cheap early guard so an oversized body never has to be buffered.
    const declaredLength = Number(req.headers.get("content-length") ?? "0");
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > PROFILE_HEADER_MAX_BYTES + MAX_UPLOAD_OVERSIZE_BYTES
    ) {
      return NextResponse.json(
        { error: "Image is too large. Maximum size is 5 MB.", success: false },
        { status: 413 },
      );
    }

    await dbConnect();
    const owner = await loadOwner(userId);
    if (!owner) {
      return NextResponse.json({ error: "User not found", success: false }, { status: 404 });
    }
    if (!owner.isPremium) {
      return NextResponse.json(
        {
          error: "Profile header images are a premium feature.",
          success: false,
          requiresPremium: true,
        },
        { status: 403 },
      );
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json(
        { error: "Invalid upload. Send the image as multipart/form-data.", success: false },
        { status: 400 },
      );
    }

    const file = formData.get("header");
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "No image provided. Use the field name \"header\".", success: false },
        { status: 400 },
      );
    }
    if (file.size === 0) {
      return NextResponse.json({ error: "The uploaded file is empty.", success: false }, { status: 400 });
    }
    if (file.size > PROFILE_HEADER_MAX_BYTES) {
      return NextResponse.json(
        { error: "Image is too large. Maximum size is 5 MB.", success: false },
        { status: 413 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length > PROFILE_HEADER_MAX_BYTES) {
      return NextResponse.json(
        { error: "Image is too large. Maximum size is 5 MB.", success: false },
        { status: 413 },
      );
    }

    // Magic bytes, never the client-supplied mime type.
    const detected = await fileTypeFromStream(Readable.toWeb(Readable.from(buffer)));
    const mime = detected?.mime ?? null;
    if (!mime || !PROFILE_HEADER_ACCEPTED_MIME.includes(mime)) {
      return NextResponse.json(
        { error: "Only JPG, PNG, WebP and GIF images are allowed.", success: false },
        { status: 415 },
      );
    }
    const extension = EXTENSION_BY_MIME[mime];
    if (!extension) {
      return NextResponse.json(
        { error: "Only JPG, PNG, WebP and GIF images are allowed.", success: false },
        { status: 415 },
      );
    }

    const sharp = (await import("sharp")).default;

    let reencoded: Buffer;
    try {
      let pipeline = sharp(buffer, {
        // Decompression-bomb guard: header images need far less than this.
        limitInputPixels: 40_000_000,
        failOn: "error",
      }).rotate(); // honour EXIF orientation before stripping it

      const metadata = await sharp(buffer, { limitInputPixels: 40_000_000 }).metadata();
      const width = metadata.width ?? 0;
      if (width > PROFILE_HEADER_MAX_WIDTH) {
        pipeline = pipeline.resize({
          width: PROFILE_HEADER_MAX_WIDTH,
          withoutEnlargement: true,
        });
      }

      if (extension === "gif") {
        // Animated banners: only re-encode when a resize is actually needed,
        // and do it with `animated: true` so every frame survives. Otherwise
        // the verified bytes are stored as-is - sharp would keep just the
        // first frame of an animated GIF.
        reencoded =
          width > PROFILE_HEADER_MAX_WIDTH
            ? await sharp(buffer, { animated: true, limitInputPixels: 40_000_000 })
                .resize({ width: PROFILE_HEADER_MAX_WIDTH, withoutEnlargement: true })
                .gif()
                .toBuffer()
            : buffer;
      } else {
        // Re-encode without `.withMetadata()` → EXIF/ICC/XMP are dropped.
        reencoded =
          extension === "png"
            ? await pipeline.png({ compressionLevel: 9 }).toBuffer()
            : extension === "webp"
              ? await pipeline.webp({ quality: 82 }).toBuffer()
              : await pipeline.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
      }
    } catch (error) {
      console.error("Profile header processing failed:", error);
      return NextResponse.json(
        { error: "That image could not be processed. Try another file.", success: false },
        { status: 422 },
      );
    }

    const dir = headersDir();
    await mkdir(dir, { recursive: true });

    const filename = `${uuidv4()}.${extension}`;
    const filePath = path.join(dir, filename);
    await writeFile(filePath, reencoded);

    if (!(await fileExists(filePath))) {
      return NextResponse.json(
        { error: "The image could not be saved. Please try again.", success: false },
        { status: 500 },
      );
    }

    const headerUrl = `/uploads/profile-headers/${filename}`;
    const theme: ProfileTheme = {
      ...(owner.theme ?? DEFAULT_PROFILE_THEME),
      headerUrl,
    };
    await saveTheme(userId, theme);

    // Old file only goes away after the new URL is stored.
    await removeStoredFile(owner.theme.headerUrl, 5000);

    if (owner.username) {
      revalidatePath(`/user/${encodeURIComponent(owner.username)}`);
    }

    return NextResponse.json({ success: true, headerUrl, profileTheme: theme });
  } catch (error) {
    console.error("Profile header upload error:", error);
    return NextResponse.json(
      { error: "Error uploading the header image", success: false },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Not authenticated", success: false },
        { status: 401 },
      );
    }
    const userId = session.user.id;

    const ip = req.headers.get("x-forwarded-for") || "anonymous";
    const limited = rateLimitLegacy(`profile_header_delete_${userId}_${ip}`, 3, 60);
    if (limited) return limited;

    await dbConnect();
    const owner = await loadOwner(userId);
    if (!owner) {
      return NextResponse.json({ error: "User not found", success: false }, { status: 404 });
    }

    const theme: ProfileTheme = { ...owner.theme, headerUrl: null };
    await saveTheme(userId, theme);
    await removeStoredFile(owner.theme.headerUrl);

    if (owner.username) {
      revalidatePath(`/user/${encodeURIComponent(owner.username)}`);
    }

    return NextResponse.json({ success: true, profileTheme: theme });
  } catch (error) {
    console.error("Profile header delete error:", error);
    return NextResponse.json(
      { error: "Error removing the header image", success: false },
      { status: 500 },
    );
  }
}
