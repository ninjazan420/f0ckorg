"use client";

import Image from "next/image";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { VideoPlayer } from "@/components/VideoPlayer";

interface EmbedPost {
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

export function EmbedContent({ post }: { post: EmbedPost }) {
  const displayUrl = getImageUrlWithCacheBuster(post.imageUrl);
  const postUrl = `/post/${post.id}`;

  return (
    <div className="min-h-screen bg-gray-950 flex flex-col">
      <a
        href={postUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="flex-1 flex items-center justify-center p-2"
      >
        {post.isVideo ? (
          <div className="w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <VideoPlayer
              src={post.imageUrl}
              thumbnailSrc={post.thumbnailUrl}
              width="100%"
              height="auto"
              controls
              className="max-h-[85vh]"
            />
          </div>
        ) : post.isAnimated ? (
          <img
            src={displayUrl}
            alt={post.title}
            className="max-h-[85vh] max-w-full object-contain rounded"
          />
        ) : (
          <Image
            src={displayUrl}
            alt={post.title}
            width={post.meta.width || 1200}
            height={post.meta.height || 800}
            className="max-h-[85vh] max-w-full object-contain rounded"
            unoptimized
            priority
          />
        )}
      </a>

      {/* Bottom bar */}
      <div className="shrink-0 px-4 py-3 bg-gray-900/80 border-t border-gray-800">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-white text-sm font-medium truncate">
              {post.title}
            </h1>
            <div className="flex items-center gap-2 mt-0.5 text-gray-400 text-xs">
              {post.author && <span>{post.author.username}</span>}
              {post.contentRating && (
                <span
                  className={`px-1 py-0.5 rounded text-[9px] font-medium ${
                    post.contentRating === "safe"
                      ? "bg-green-500/20 text-green-400"
                      : post.contentRating === "sketchy"
                        ? "bg-yellow-500/20 text-yellow-400"
                        : "bg-red-500/20 text-red-400"
                  }`}
                >
                  {post.contentRating.toUpperCase()}
                </span>
              )}
            </div>
          </div>
          <span className="text-[10px] text-gray-600 shrink-0">f0ck.org</span>
        </div>
      </div>
    </div>
  );
}
