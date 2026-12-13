import { NextRequest, NextResponse } from "next/server";
import {
  downloadImageFromUrl,
  getUploaderTier,
  isInternalOrPrivateIP,
  UrlFetchError,
} from "@/lib/upload";
import { maxUploadBytesForTier } from "@/lib/upload-limits";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { rateLimit } from "@/lib/rateLimit";
import dbConnect from "@/lib/db/mongodb";

// Absurdly long URLs are rejected before any parsing/network work.
const MAX_URL_LENGTH = 2048;

export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user) {
    return NextResponse.json(
      {
        error:
          "Sign in and upgrade to Premium to import images from a URL. Direct file uploads stay free.",
        code: "AUTH_REQUIRED",
      },
      { status: 401 },
    );
  }

  // URL imports are a Premium feature (same tier that already governs the
  // upload limits). Staff keeps access. Checked before any network work.
  await dbConnect();
  const tier = await getUploaderTier(session.user.id);
  const role = (session.user as { role?: string | null }).role ?? null;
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

  const rateLimitResult = await rateLimit({
    request,
    limit: 10,
    window: 60 * 1000,
    message: "Too many image URL requests. Please try again later.",
  });
  if (!rateLimitResult.success) {
    return NextResponse.json(
      { error: rateLimitResult.message },
      { status: 429 },
    );
  }

  const url = request.nextUrl.searchParams.get("url");

  if (!url) {
    return NextResponse.json(
      { error: "URL parameter is required" },
      { status: 400 },
    );
  }

  if (url.length > MAX_URL_LENGTH) {
    return NextResponse.json({ error: "URL is too long" }, { status: 400 });
  }

  try {
    console.log("Downloading image from URL:", url);

    // SSRF-Schutz: Validierung der URL (protocol + host/IP). The download
    // itself re-validates every redirect hop and pins the connection to the
    // validated address.
    try {
      const urlObj = new URL(url);
      if (!["http:", "https:"].includes(urlObj.protocol)) {
        return NextResponse.json(
          { error: "Only http and https URLs are allowed" },
          { status: 400 },
        );
      }
      if (await isInternalOrPrivateIP(urlObj.hostname)) {
        return NextResponse.json(
          { error: "Internal URLs are not allowed" },
          { status: 403 },
        );
      }
    } catch (error) {
      console.warn("Invalid URL format:", error);
      return NextResponse.json(
        { error: "Invalid URL format" },
        { status: 400 },
      );
    }

    // The tier (resolved above) decides the real limit: GIF 10/50 MB, else 100 MB.

    const imageData = await downloadImageFromUrl(url, session.user.id, {
      isPremium: tier.isPremium,
    });

    console.log("Successfully downloaded image and created temp file");

    return NextResponse.json({
      success: true,
      tempFilePath: imageData.tempFilePath,
      previewUrl: imageData.previewUrl,
      contentType: imageData.contentType,
      size: imageData.size,
      maxSize: maxUploadBytesForTier(tier.isPremium, imageData.contentType),
      dimensions: imageData.dimensions,
    });
  } catch (error) {
    console.error("Error downloading and processing image:", error);
    // Carry the precise status (413 too large / 504 timeout / 403 internal)
    // instead of collapsing everything into a 500.
    if (error instanceof UrlFetchError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Failed to download and process image" },
      { status: 500 },
    );
  }
}
