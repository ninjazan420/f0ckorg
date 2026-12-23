import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Tag from "@/models/Tag";
import mongoose from "mongoose";
import { guardRestrictedContentFor, resolveContentAccess } from "@/lib/content-access";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { isVideoMedia, resolveVideoMimeType } from "@/lib/og-image";
import { getCanonicalPostId } from "@/lib/post-id";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getAbsoluteUrl(relativeUrl: string): string {
  if (relativeUrl.startsWith("http")) return relativeUrl;
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://f0ck.org";
  return `${baseUrl}${relativeUrl.startsWith("/") ? relativeUrl : `/${relativeUrl}`}`;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const throttle = rateLimitLegacy(
      `fetch_post_embed_${
        getClientIp(request)
      }`,
      120,
      60,
    );
    if (throttle) return throttle;

    await dbConnect();

    const rawId = (await params).id;
    const numericId = parseInt(rawId, 10);
    const isObjectId = mongoose.Types.ObjectId.isValid(rawId);

    let post = null;
    if (isObjectId) {
      post = await Post.findOne({ _id: rawId })
        .populate("author", "username")
        .select("id numericId title description imageUrl thumbnailUrl contentRating isAnimated meta tags mediaType");
    } else if (!isNaN(numericId)) {
      post = await Post.findOne({ id: numericId })
        .populate("author", "username")
        .select("id numericId title description imageUrl thumbnailUrl contentRating isAnimated meta tags mediaType");
      if (!post) {
        post = await Post.findOne({ numericId })
          .populate("author", "username")
          .select("id numericId title description imageUrl thumbnailUrl contentRating isAnimated meta tags mediaType");
      }
    }

    if (!post) {
      return new NextResponse("Post not found", { status: 404 });
    }

    // Embeds are public by design, but not for restricted content: an
    // unauthenticated embed request for a sketchy/unsafe post is a 401.
    const access = await resolveContentAccess(request);
    const denied = guardRestrictedContentFor(access, post.contentRating);
    if (denied) {
      // Embeds render HTML — answer in kind, but with an explicit 401 status.
      return new NextResponse(
        `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">` +
          `<meta name="viewport" content="width=device-width, initial-scale=1.0">` +
          `<title>Sign in required - f0ck.org</title></head>` +
          `<body style="margin:0;display:flex;align-items:center;justify-content:center;` +
          `min-height:100vh;background:#030712;color:#e5e7eb;` +
          `font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px">` +
          `<div><h1 style="font-size:18px;margin:0 0 8px">Sign in required</h1>` +
          `<p style="font-size:13px;color:#9ca3af;margin:0">` +
          `This embed contains sketchy or unsafe content and requires a signed-in account.` +
          `</p></div></body></html>`,
        {
          status: 401,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }

    const postId = getCanonicalPostId(post) ?? post._id.toString();
    const siteUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://f0ck.org";
    const postPageUrl = `${siteUrl}/post/${postId}`;
    const mediaUrl = getAbsoluteUrl(post.imageUrl || "");
    const isVideo = isVideoMedia({
      declared: post.meta?.isVideo,
      mediaType: post.mediaType,
      format: post.meta?.format,
      url: post.imageUrl,
    });
    // For videos `imageUrl` is the video file: the preview image must be the
    // generated poster, never the MP4 (fallback: the neutral default card).
    const posterSource = isVideo
      ? post.thumbnailUrl && post.thumbnailUrl !== post.imageUrl
        ? post.thumbnailUrl
        : ""
      : post.imageUrl || "";
    const imageUrl = posterSource
      ? getAbsoluteUrl(posterSource)
      : `${siteUrl}/default-og.png`;
    const videoType = isVideo
      ? resolveVideoMimeType({ url: post.imageUrl, format: post.meta?.format })
      : undefined;
    const videoWidth = Number(post.meta?.width) || 0;
    const videoHeight = Number(post.meta?.height) || 0;
    const isAnimated = post.isAnimated || /\.gif$/i.test(post.imageUrl || "");
    const title = escapeHtml(post.title || "Untitled");
    const author = post.author ? escapeHtml(post.author.username) : "Anonymous";
    const description = escapeHtml(post.description || `View "${post.title}" on f0ck.org`);

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - f0ck.org</title>
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:type" content="${isVideo ? "video.other" : "website"}">
  <meta property="og:url" content="${postPageUrl}">
  <meta property="og:image" content="${imageUrl}">
  <meta property="og:image:alt" content="${title}">
  <meta property="og:site_name" content="f0ck.org">${
    isVideo
      ? `
  <meta property="og:video" content="${mediaUrl}">
  <meta property="og:video:secure_url" content="${mediaUrl}">
  <meta property="og:video:type" content="${videoType}">${
    videoWidth > 0 ? `\n  <meta property="og:video:width" content="${videoWidth}">` : ""
  }${
    videoHeight > 0 ? `\n  <meta property="og:video:height" content="${videoHeight}">` : ""
  }`
      : ""
  }
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${title}">
  <meta name="twitter:description" content="${description}">
  <meta name="twitter:image" content="${imageUrl}">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      background: #030712;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      font-family: system-ui, -apple-system, sans-serif;
      overflow: hidden;
    }
    .embed-container {
      width: 100%;
      height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      position: relative;
    }
    .embed-container a {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      height: 100%;
    }
    img, video {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
    .embed-bar {
      position: absolute;
      bottom: 0;
      left: 0;
      right: 0;
      background: rgba(17, 24, 39, 0.9);
      backdrop-filter: blur(8px);
      border-top: 1px solid rgba(75, 85, 99, 0.3);
      padding: 10px 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .embed-bar .info {
      min-width: 0;
    }
    .embed-bar .title {
      color: #fff;
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .embed-bar .meta {
      color: #9ca3af;
      font-size: 11px;
      margin-top: 2px;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .embed-bar .rating {
      padding: 1px 5px;
      border-radius: 3px;
      font-size: 9px;
      font-weight: 600;
    }
    .rating-safe { background: rgba(34,197,94,0.2); color: #4ade80; }
    .rating-sketchy { background: rgba(234,179,8,0.2); color: #facc15; }
    .rating-unsafe { background: rgba(239,68,68,0.2); color: #f87171; }
    .embed-bar .brand {
      color: #6b7280;
      font-size: 10px;
      flex-shrink: 0;
    }
  </style>
</head>
<body>
  <div class="embed-container">
    <a href="${postPageUrl}" target="_blank" rel="noopener noreferrer">
      ${
        isVideo
          ? `<video src="${mediaUrl}" poster="${imageUrl}" controls playsinline preload="metadata"></video>`
          : `<img src="${imageUrl}" alt="${title}" loading="eager">`
      }
    </a>
    <div class="embed-bar">
      <div class="info">
        <div class="title">${title}</div>
        <div class="meta">
          <span>${author}</span>
          <span class="rating rating-${post.contentRating || "safe"}">${(post.contentRating || "safe").toUpperCase()}</span>
        </div>
      </div>
      <span class="brand">f0ck.org</span>
    </div>
  </div>
</body>
</html>`;

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "ALLOWALL",
      },
    });
  } catch (error) {
    console.error("Error generating embed:", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
