import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs/promises";
import sharp from "sharp";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import { getClientIp } from "@/lib/client-ip";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { isRestrictedRating } from "@/lib/content-access";

/**
 * Blurred preview for restricted (sketchy/unsafe) posts.
 *
 * Anonymous visitors see restricted media blurred until they sign in; serving
 * a pixel-blurred thumbnail through this endpoint (instead of CSS-blurring the
 * original URL in public HTML) keeps the raw, unblurred media URL out of
 * anonymous server-rendered markup and image search results. The response is
 * explicitly noindex and only ever contains a heavily downscaled/blurred
 * derivative of the post thumbnail.
 */

export const runtime = "nodejs";

const PREVIEW_SIZE = 56;
const PREVIEW_QUALITY = 55;
const MAX_CACHE_ENTRIES = 400;
const UPLOADS_ROOT = path.resolve(process.cwd(), "public", "uploads");

type CacheEntry = { key: string; buffer: Buffer; contentType: string };
const previewCache = new Map<string, CacheEntry>();

function rememberPreview(key: string, buffer: Buffer, contentType: string) {
  if (previewCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = previewCache.keys().next();
    if (!oldest.done) previewCache.delete(oldest.value);
  }
  previewCache.set(key, { key, buffer, contentType });
}

function placeholderSvg(): Buffer {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PREVIEW_SIZE}" height="${PREVIEW_SIZE}" viewBox="0 0 ${PREVIEW_SIZE} ${PREVIEW_SIZE}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#27272a"/><stop offset="0.5" stop-color="#3f3f46"/><stop offset="1" stop-color="#18181b"/></linearGradient></defs><rect width="${PREVIEW_SIZE}" height="${PREVIEW_SIZE}" fill="url(#g)"/></svg>`;
  return Buffer.from(svg);
}

function safeLocalUploadPath(rawUrl: string): string | null {
  if (!rawUrl || !rawUrl.startsWith("/uploads/")) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawUrl.split("?")[0]);
  } catch {
    return null;
  }
  const absolute = path.resolve(process.cwd(), "public", decoded.replace(/^\/+/, ""));
  const relative = path.relative(UPLOADS_ROOT, absolute);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  return absolute;
}

async function renderBlurred(sourcePath: string | null): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  if (!sourcePath) {
    return { buffer: placeholderSvg(), contentType: "image/svg+xml" };
  }
  try {
    const input = await fs.readFile(sourcePath);
    const buffer = await sharp(input)
      .rotate()
      .resize({
        width: PREVIEW_SIZE,
        height: PREVIEW_SIZE,
        fit: "cover",
        position: "centre",
      })
      .blur(10)
      .jpeg({ quality: PREVIEW_QUALITY, mozjpeg: true })
      .toBuffer();
    return { buffer, contentType: "image/jpeg" };
  } catch {
    return { buffer: placeholderSvg(), contentType: "image/svg+xml" };
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const throttled = rateLimitLegacy(
      `preview_image_${getClientIp(request)}`,
      300,
      60,
    );
    if (throttled) {
      return new NextResponse("Too many requests", {
        status: 429,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const rawId = (await params).id;
    const numericId = Number.parseInt(rawId, 10);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return new NextResponse("Not found", { status: 404 });
    }

    await dbConnect();
    const post = (await Post.findOne({
      $or: [{ id: numericId }, { numericId }],
    })
      .select("thumbnailUrl imageUrl contentRating")
      .lean()) as
      | {
          thumbnailUrl?: string | null;
          imageUrl?: string | null;
          contentRating?: string | null;
        }
      | null;

    if (!post || !isRestrictedRating(post.contentRating)) {
      return new NextResponse("Not found", { status: 404 });
    }

    const sourceUrl = post.thumbnailUrl || post.imageUrl || "";
    const sourcePath = safeLocalUploadPath(sourceUrl);
    const cacheKey = `${numericId}:${sourceUrl}`;
    let entry = previewCache.get(cacheKey);
    if (!entry) {
      const rendered = await renderBlurred(sourcePath);
      entry = { key: cacheKey, ...rendered };
      rememberPreview(cacheKey, entry.buffer, entry.contentType);
    }

    return new NextResponse(new Uint8Array(entry.buffer), {
      status: 200,
      headers: {
        "Content-Type": entry.contentType,
        "Cache-Control":
          "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800",
        "X-Robots-Tag": "noindex, nofollow, noimageindex, noarchive",
        "Content-Security-Policy": "default-src 'none'",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Preview image error:", error);
    return new NextResponse("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
