import { ImageResponse } from "next/og";
import fs from "fs/promises";
import path from "path";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import { findPostByAnyId, getCanonicalPostId } from "@/lib/post-id";
import { resolvePostRouteId } from "@/lib/ad-token";
import {
  canReadRating,
  normalizeContentRating,
  resolveContentAccess,
} from "@/lib/content-access";
import { cleanPostTitle, getBaseUrl } from "@/app/metadata";
import { OG_CARD_HEIGHT, OG_CARD_WIDTH, isVideoMedia } from "@/lib/og-image";

/**
 * Per-post OpenGraph card (1200x630).
 *
 * Rendered on demand with `ImageResponse` (node runtime, no external font —
 * the default font is enough and keeps the route dependency-free). The post is
 * resolved with the same rules as `/post/[id]` (numeric id → numericId →
 * ObjectId, plus ad tokens) and the content-rating read policy is enforced
 * *before* any media is touched: a gated/unknown post gets a neutral card
 * without the thumbnail, so an unsafe post can never leak into a preview.
 */

export const runtime = "nodejs";

const CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
const NO_CACHE_CONTROL = "public, max-age=60, s-maxage=300";

/** Hard cap for the embedded thumbnail (base64 inlines grow ~33%). */
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const IMAGE_FETCH_TIMEOUT_MS = 4000;

const RATING_COLORS: Record<string, { bg: string; fg: string }> = {
  safe: { bg: "rgba(34,197,94,0.18)", fg: "#4ade80" },
  sketchy: { bg: "rgba(234,179,8,0.18)", fg: "#facc15" },
  unsafe: { bg: "rgba(239,68,68,0.18)", fg: "#f87171" },
};

interface OgPost {
  id: string;
  title: string;
  tags: string[];
  contentRating: string;
  isVideo: boolean;
  /** Poster/thumbnail path (never the video file itself). */
  thumbnailUrl: string;
}

async function loadPost(rawId: string): Promise<OgPost | null> {
  try {
    await dbConnect();

    const lookupId = resolvePostRouteId(rawId);
    if (!lookupId) return null;

    const post = await findPostByAnyId(
      Post,
      lookupId,
      (q: unknown) =>
        (q as { select: (...a: unknown[]) => unknown }).select(
          "id numericId title tags contentRating imageUrl thumbnailUrl mediaType isAnimated meta",
        ),
    );
    if (!post) return null;

    const canonicalId = getCanonicalPostId(post);
    if (!canonicalId) return null;

    type PostTag = string | { name?: string };
    const rawTags: PostTag[] = Array.isArray(post.tags) ? post.tags : [];
    const tags = rawTags
      .map((tag) =>
        typeof tag === "string" ? tag : (tag?.name ?? ""),
      )
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);

    const isVideo = isVideoMedia({
      declared: post.meta?.isVideo,
      mediaType: post.mediaType,
      format: post.meta?.format,
      url: post.imageUrl,
    });

    // The poster of a video post is `thumbnailUrl`; `imageUrl` is the video.
    // A missing poster must not fall back to the video file (an MP4 is not an
    // image and would break the embed `poster`/data-URL loader).
    const thumbnailUrl = isVideo
      ? post.thumbnailUrl && post.thumbnailUrl !== post.imageUrl
        ? post.thumbnailUrl
        : ""
      : post.thumbnailUrl || post.imageUrl || "";

    return {
      id: canonicalId,
      title: post.title || "",
      tags,
      contentRating: normalizeContentRating(post.contentRating),
      isVideo,
      thumbnailUrl,
    };
  } catch (error) {
    console.warn(
      "OG card: could not load post:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
};

function imageMimeForPath(value: string): string | null {
  const ext = value.split(/[?#]/, 1)[0].split(".").pop()?.toLowerCase() || "";
  return IMAGE_MIME_BY_EXTENSION[ext] ?? null;
}

/**
 * Reads an `/uploads/...` asset straight from disk.
 *
 * Preferred over a loopback HTTP fetch: no origin/hairpin dependency, no
 * subrequest, no timeout. The path is restricted to the upload trees and
 * re-checked after resolution, so a tampered DB value cannot escape
 * `public/uploads`.
 */
async function readLocalUpload(relativePath: string): Promise<string | null> {
  if (!/^\/uploads\/(?:original|thumbnails)\/[\w.-]+$/.test(relativePath)) {
    return null;
  }
  const contentType = imageMimeForPath(relativePath);
  if (!contentType) return null;

  const uploadsRoot = path.join(process.cwd(), "public", "uploads");
  const resolved = path.resolve(path.join(process.cwd(), "public", relativePath));
  if (!resolved.startsWith(uploadsRoot + path.sep)) return null;

  try {
    const buffer = await fs.readFile(resolved);
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) {
      return null;
    }
    return `data:${contentType};base64,${buffer.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Fallback for absolute media URLs: same-host fetch, size-capped. */
async function fetchRemoteImage(
  url: string,
  requestUrl: string,
): Promise<string | null> {
  let target: URL;
  try {
    target = new URL(url, requestUrl);
  } catch {
    return null;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return null;

  const allowedHosts = new Set<string>();
  try {
    allowedHosts.add(new URL(requestUrl).host);
  } catch {
    /* request URL is always absolute; ignore */
  }
  try {
    allowedHosts.add(new URL(getBaseUrl()).host);
  } catch {
    /* configured base URL may be relative — ignore */
  }
  if (!allowedHosts.has(target.host)) return null;

  try {
    const response = await fetch(target, {
      headers: { accept: "image/*" },
      signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) return null;

    const contentType = (response.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (!contentType.startsWith("image/")) return null;

    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_IMAGE_BYTES) {
      return null;
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_IMAGE_BYTES) return null;
    return `data:${contentType};base64,${buffer.toString("base64")}`;
  } catch (error) {
    console.warn(
      "OG card: could not fetch post media:",
      error instanceof Error ? error.message : error,
    );
    return null;
  }
}

/** Server-side thumbnail as a data URL; `null` renders the card without it. */
async function loadThumbnailDataUrl(
  thumbnailUrl: string,
  requestUrl: string,
): Promise<string | null> {
  if (!thumbnailUrl) return null;
  if (thumbnailUrl.startsWith("/uploads/")) {
    const local = await readLocalUpload(thumbnailUrl);
    if (local) return local;
  }
  return fetchRemoteImage(thumbnailUrl, requestUrl);
}

function clampText(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function RatingBadge({ rating }: { rating: string }) {
  const colors = RATING_COLORS[rating] ?? RATING_COLORS.safe;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        padding: "8px 18px",
        borderRadius: 999,
        backgroundColor: colors.bg,
        color: colors.fg,
        fontSize: 24,
        fontWeight: 700,
        letterSpacing: 1,
      }}
    >
      {rating.toUpperCase()}
    </div>
  );
}

interface CardOptions {
  title: string;
  tags: string[];
  rating: string;
  postId: string;
  isVideo: boolean;
  imageDataUrl: string | null;
}

function PostCard({
  title,
  tags,
  rating,
  postId,
  isVideo,
  imageDataUrl,
}: CardOptions) {
  const tagLine = tags.length > 0 ? clampText(tags.slice(0, 4).join(" · "), 64) : "";
  const mediaLabel = isVideo ? "Video" : "Image";

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "row",
        backgroundColor: "#07070d",
        color: "#f8fafc",
        fontFamily: "sans-serif",
      }}
    >
      <div
        style={{
          width: imageDataUrl ? 720 : 0,
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#0f1020",
          overflow: "hidden",
        }}
      >
        {imageDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageDataUrl}
            alt=""
            width={720}
            height={OG_CARD_HEIGHT}
            style={{
              width: 720,
              height: OG_CARD_HEIGHT,
              objectFit: "cover",
            }}
          />
        ) : null}
      </div>

      <div
        style={{
          flex: 1,
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: imageDataUrl ? "48px 48px 44px 44px" : "64px",
          background:
            "linear-gradient(135deg, #12101f 0%, #07070d 55%, #100a16 100%)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: 30,
              fontWeight: 700,
              letterSpacing: -0.5,
              color: "#f8fafc",
            }}
          >
            f0ck.org
          </div>
          <RatingBadge rating={rating} />
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              fontSize: title.length > 60 ? 40 : 46,
              fontWeight: 700,
              lineHeight: 1.16,
              color: "#f8fafc",
            }}
          >
            {title}
          </div>
          {tagLine ? (
            <div
              style={{
                display: "flex",
                marginTop: 22,
                fontSize: 22,
                color: "#8b93a7",
              }}
            >
              {tagLine}
            </div>
          ) : null}
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 24,
            color: "#6b7280",
          }}
        >
          <div style={{ display: "flex" }}>{`${mediaLabel} #${postId}`}</div>
          <div style={{ display: "flex" }}>f0ck.org</div>
        </div>
      </div>
    </div>
  );
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const rawId = (await params).id;

  const post = await loadPost(rawId);

  // Unknown post: neutral card. No thumbnail, no title, nothing to leak.
  if (!post) {
    return new ImageResponse(
      (
        <PostCard
          title="Post not found"
          tags={[]}
          rating="safe"
          postId=""
          isVideo={false}
          imageDataUrl={null}
        />
      ),
      {
        width: OG_CARD_WIDTH,
        height: OG_CARD_HEIGHT,
        headers: { "Cache-Control": NO_CACHE_CONTROL },
      },
    );
  }

  // Content-rating read policy: same helper the post page uses. Gated posts
  // fall back to the neutral card (no media, no title).
  const access = await resolveContentAccess(request);
  const normalizedRating = normalizeContentRating(post.contentRating);
  // Sketchy/unsafe posts never get their media in an OG card (they are
  // noindex/blurred for anonymous visitors); only safe posts do.
  const readable =
    normalizedRating === "safe" && canReadRating(access, normalizedRating);

  if (!readable) {
    return new ImageResponse(
      (
        <PostCard
          title="Sign in to view this post"
          tags={[]}
          rating={post.contentRating}
          postId={post.id}
          isVideo={post.isVideo}
          imageDataUrl={null}
        />
      ),
      {
        width: OG_CARD_WIDTH,
        height: OG_CARD_HEIGHT,
        headers: { "Cache-Control": NO_CACHE_CONTROL },
      },
    );
  }

  const title = clampText(
    cleanPostTitle({
      title: post.title,
      tags: post.tags,
      postId: post.id,
      isVideo: post.isVideo,
    }),
    96,
  );
  const imageDataUrl = await loadThumbnailDataUrl(
    post.thumbnailUrl,
    request.url,
  );

  return new ImageResponse(
    (
      <PostCard
        title={title}
        tags={post.tags}
        rating={post.contentRating}
        postId={post.id}
        isVideo={post.isVideo}
        imageDataUrl={imageDataUrl}
      />
    ),
    {
      width: OG_CARD_WIDTH,
      height: OG_CARD_HEIGHT,
      headers: { "Cache-Control": CACHE_CONTROL },
    },
  );
}
