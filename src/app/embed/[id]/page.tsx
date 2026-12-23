import { Metadata } from "next";
import { siteConfig, cleanPostTitle } from "@/app/metadata";
import { resolveVideoMimeType } from "@/lib/og-image";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Tag from "@/models/Tag";
import mongoose from "mongoose";
import { EmbedContent } from "./EmbedContent";
import { notFound } from "next/navigation";
import {
  normalizeContentRating,
  resolveContentAccess,
} from "@/lib/content-access";

interface PostData {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  thumbnailUrl: string;
  contentRating: string;
  isVideo: boolean;
  isAnimated: boolean;
  meta: {
    width: number;
    height: number;
    format: string;
  };
  tags: Array<{ name: string; type: string }>;
  author: {
    username: string;
  } | null;
}

async function getPostData(id: string): Promise<PostData | null> {
  try {
    await dbConnect();

    const numericId = parseInt(id, 10);
    const isObjectId = mongoose.Types.ObjectId.isValid(id);

    let post = null;
    if (isObjectId) {
      post = await Post.findOne({ _id: id })
        .populate("author", "username");
    } else if (!isNaN(numericId)) {
      post = await Post.findOne({ id: numericId })
        .populate("author", "username");
      if (!post) {
        post = await Post.findOne({ numericId })
          .populate("author", "username");
      }
    }

    if (!post) return null;

    let tagData: Array<{ name: string; type: string }> = [];
    if (post.tags?.length) {
      if (typeof post.tags[0] === "string") {
        const tags = await Tag.find({ name: { $in: post.tags } });
        tagData = tags.map((t) => ({ name: t.name, type: t.type || "general" }));
      } else {
        tagData = post.tags.map((t: any) => ({
          name: t.name,
          type: t.type || "general",
        }));
      }
    }

    const canonicalId = post.id ?? post.numericId;
    if (canonicalId === null || canonicalId === undefined || canonicalId === "") {
      return null;
    }
    return {
      id: String(canonicalId),
      title: post.title || "Untitled",
      description: post.description || "",
      imageUrl: post.imageUrl || "",
      thumbnailUrl: post.thumbnailUrl || post.imageUrl || "",
      contentRating: post.contentRating || "safe",
      isVideo: post.mediaType === "video" || /\.(mp4|webm|mov)$/i.test(post.imageUrl),
      isAnimated: post.isAnimated || /\.(gif)$/i.test(post.imageUrl),
      meta: {
        width: post.meta?.width || 0,
        height: post.meta?.height || 0,
        format: post.meta?.format || "unknown",
      },
      tags: tagData,
      author: post.author
        ? { username: post.author.username }
        : null,
    };
  } catch (error) {
    console.error("Error fetching post for embed:", error);
    return null;
  }
}

function getAbsoluteUrl(relativeUrl: string): string {
  if (relativeUrl.startsWith("http")) return relativeUrl;
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || siteConfig.url;
  return `${baseUrl}${relativeUrl.startsWith("/") ? relativeUrl : `/${relativeUrl}`}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const post = await getPostData(id);

  if (!post) {
    return {
      title: { absolute: `Post not found | ${siteConfig.name}` },
      robots: { index: false, follow: false },
    };
  }

  const postId = post.id;
  const postUrl = `${siteConfig.url}/post/${postId}`;
  const isVideo = post.isVideo;
  const rating = normalizeContentRating(post.contentRating);
  // Sketchy/unsafe posts never leak their media into OG/Twitter previews (the
  // embed is anonymous - restricted media is blurred until sign-in).
  const isSafe = rating === "safe";
  // `imageUrl` is the video file for video posts — previews must use the
  // poster (`thumbnailUrl`), otherwise `og:image` points at an MP4. When no
  // real poster exists, the neutral default is used instead.
  const hasPoster =
    isVideo && !!post.thumbnailUrl && post.thumbnailUrl !== post.imageUrl;
  const posterSource = !isSafe
    ? ""
    : isVideo
      ? hasPoster
        ? post.thumbnailUrl
        : ""
      : post.imageUrl;
  const imageUrl = posterSource
    ? getAbsoluteUrl(posterSource)
    : `${siteConfig.url}${siteConfig.ogImage}`;
  const videoUrl =
    isSafe && isVideo && post.imageUrl ? getAbsoluteUrl(post.imageUrl) : undefined;
  const cleanTitle = cleanPostTitle({
    title: post.title,
    tags: post.tags?.map((t: { name: string }) => t.name),
    authorName: post.author?.username,
    postId,
    isVideo,
  });
  const description = post.description || `View "${cleanTitle}" on ${siteConfig.name}`;

  return {
    title: { absolute: `${cleanTitle} | ${siteConfig.name}` },
    description,
    openGraph: {
      title: cleanTitle,
      description,
      type: isVideo ? "video.other" : "website",
      siteName: siteConfig.name,
      url: postUrl,
      images: [
        {
          url: imageUrl,
          // Real pixel size only for images; a video poster's size is unknown
          // (declaring the video dimensions here would be a lie).
          ...(isVideo
            ? {}
            : { width: post.meta.width || 1200, height: post.meta.height || 800 }),
          alt: cleanTitle,
        },
      ],
      ...(videoUrl
        ? {
            videos: [
              {
                url: videoUrl,
                secureUrl: videoUrl,
                type: resolveVideoMimeType({
                  url: post.imageUrl,
                  format: post.meta.format,
                }),
                ...(post.meta.width > 0 ? { width: post.meta.width } : {}),
                ...(post.meta.height > 0 ? { height: post.meta.height } : {}),
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: cleanTitle,
      description,
      images: [imageUrl],
    },
    alternates: {
      // Embed is a duplicate of the canonical post URL - point crawlers at /post/
      canonical: postUrl,
    },
    robots: isSafe
      ? { index: false, follow: true }
      : { index: false, follow: false },
  };
}

export default async function EmbedPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const post = await getPostData(id);

  if (!post) {
    notFound();
  }

  // Anonymous visitors only see safe embeds; restricted media stays blurred
  // behind a sign-in gate (never the raw media element/URL).
  const access = await resolveContentAccess();
  if (!access.authenticated && normalizeContentRating(post.contentRating) !== "safe") {
    return (
      <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gray-950 p-4 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/api/preview/${encodeURIComponent(String(post.id))}`}
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl"
        />
        <div className="relative z-10 flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/70 px-6 py-5 text-white">
          <span className="rounded-full border border-white/15 bg-black/60 px-3 py-1 text-xs font-medium uppercase">
            {normalizeContentRating(post.contentRating)} - blurred
          </span>
          <p className="text-sm text-white/80">
            Sketchy and unsafe embeds are blurred for anonymous visitors. Sign
            in to view this post.
          </p>
          <a
            href={`/login?callbackUrl=${encodeURIComponent(`/post/${post.id}`)}`}
            className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-zinc-200"
          >
            Sign in to view
          </a>
        </div>
      </div>
    );
  }

  return <EmbedContent post={post} />;
}
