"use client";

import { ReactElement } from "react";
import Link from "next/link";
import Image from "next/image";
import { Loader2 } from "lucide-react";
import { getImageUrlWithCacheBuster, isGiphyUrl } from "@/lib/utils";
import { useSettings } from "@/hooks/useSettings";
import { useSession } from "next-auth/react";

export interface ActivityItem {
  id: string;
  type: "comment" | "like" | "favorite" | "upload" | "post" | "tag";
  text: string;
  date: string;
  emoji: string;
  content?: string;
  post: {
    id: string | null;
    title: string;
    imageUrl: string;
    type: "image" | "video" | "gif";
    nsfw?: boolean;
    numericId?: string | number | null;
    contentRating?: string;
  };
}

interface RecentActivityProps {
  activities: ActivityItem[];
  activityLoading: boolean;
}

interface RecentActivityItemsProps {
  activities: ActivityItem[];
  /** When true, renders skeleton rows instead of the activities. */
  activityLoading?: boolean;
}

/**
 * Kanonischer Post-Pfad einer Activity (`id` first, `numericId` nur als
 * Legacy-Fallback). `null`, wenn ein Post partout keine Route-ID hat →
 * KEIN Link (nie ein `/post/null`).
 */
function postHref(activity: ActivityItem): string | null {
  const routeId = activity.post.id ?? activity.post.numericId;
  return routeId ? `/post/${routeId}` : null;
}

export function RecentActivityItems({
  activities,
  activityLoading = false,
}: RecentActivityItemsProps) {
  // Anonymous visitors always see restricted thumbnails blurred until
  // sign-in; signed-in viewers follow the "Blur NSFW content" setting.
  const { settings } = useSettings();
  const { data: session } = useSession();
  const blurNsfw = !session?.user || settings.blurNsfw !== false;
  // Rendering function for comment content with GIF support
  const renderCommentContent = (text: string) => {
    if (!text) return null;

    // Simple GIF placeholder: [GIF:url]
    const gifRegex = /\[GIF:(https?:\/\/[^\]]+)\]/gi;

    // Improved regex for URL recognition - captures more image formats and URLs
    const urlRegex =
      /(https?:\/\/[^\s]+\.(gif|png|jpg|jpeg|webp|bmp))(?:\?[^\s]*)?/gi;

    // Search for GIF placeholders and standard URLs
    const gifMatches = Array.from(text.matchAll(gifRegex) || []);
    const urlMatches = text.match(urlRegex) || [];

    // If neither GIFs nor images were found, return the text
    if (gifMatches.length === 0 && urlMatches.length === 0) {
      return <span className="whitespace-pre-wrap">{text}</span>;
    }

    // Replace GIF placeholders and URLs with markers and split the text
    let processedText = text;

    // Replace GIF placeholders first
    processedText = processedText.replace(gifRegex, "\n[gif-media]\n");

    // Then replace URL media, but not those already marked as GIFs
    const tempProcessedText = processedText;
    urlMatches.forEach((url) => {
      // Check if URL has already been processed as GIF
      if (
        !gifMatches.some((match) => match[1] === url) &&
        tempProcessedText.includes(url)
      ) {
        processedText = processedText.replace(url, "\n[url-media]\n");
      }
    });

    const textParts = processedText.split("\n");
    const result: ReactElement[] = [];
    let gifIndex = 0;
    let urlIndex = 0;

    textParts.forEach((part, index) => {
      if (part === "[gif-media]") {
        if (gifIndex < gifMatches.length) {
          const match = gifMatches[gifIndex];
          const url = match[1];
          const isGiphy = isGiphyUrl(url);

          result.push(
            <div key={`gif-${index}`} className="my-2">
              <Image
                src={url}
                alt="GIF"
                width={400}
                height={300}
                className=""
                unoptimized
              />
              {isGiphy && (
                <div className="text-[10px] text-gray-400 dark:text-gray-400 opacity-50 mt-0.5 pl-1">
                  <Image
                    src="/powered_by_giphy.png"
                    alt="Powered by GIPHY"
                    width={150}
                    height={22}
                    unoptimized
                  />
                </div>
              )}
            </div>,
          );
          gifIndex++;
        }
      } else if (part === "[url-media]") {
        if (urlIndex < urlMatches.length) {
          // Skip URLs already processed as GIFs
          while (
            urlIndex < urlMatches.length &&
            gifMatches.some((match) => match[1] === urlMatches[urlIndex])
          ) {
            urlIndex++;
          }

          if (urlIndex < urlMatches.length) {
            const url = urlMatches[urlIndex];
            result.push(
              <div key={`url-${index}`} className="my-2">
                <Image
                  src={url}
                  alt="Media"
                  width={400}
                  height={300}
                  className=""
                  unoptimized
                />
              </div>,
            );
            urlIndex++;
          }
        }
      } else if (part.trim() !== "") {
        result.push(
          <span key={`text-${index}`} className="whitespace-pre-wrap">
            {part}
          </span>,
        );
      }
    });

    return <>{result}</>;
  };

  // Thumbnail-Inhalte (Bild + Media/NSFW-Badges) — in Link ODER Plain-Div.
  const thumbnail = (activity: ActivityItem) => {
    // Same rule as the grid/lightbox: restricted ratings are always blurred for
    // anonymous visitors and NSFW media while the viewer keeps "Blur NSFW
    // content" enabled.
    const restrictedRating =
      activity.post.contentRating === "sketchy" ||
      activity.post.contentRating === "unsafe";
    const blurThumb =
      blurNsfw && (activity.post.nsfw === true || restrictedRating);
    const previewId = activity.post.id ?? activity.post.numericId ?? null;
    const thumbImageSrc =
      !session?.user && restrictedRating && previewId
        ? `/api/preview/${encodeURIComponent(String(previewId))}`
        : activity.post.imageUrl
          ? getImageUrlWithCacheBuster(activity.post.imageUrl)
          : "";
    return (
      <>
        {thumbImageSrc && (
          <div
            className={`absolute inset-0 bg-cover bg-center ${
              blurThumb ? "blur-md scale-105" : ""
            }`}
            style={{
              backgroundImage: `url(${thumbImageSrc})`,
            }}
          ></div>
        )}
        {activity.post.type === "video" && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/30">
            <span className="text-white text-xl">▶</span>
          </div>
        )}
        {activity.post.type === "gif" && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/30">
            <span className="text-white text-xs px-1.5 py-0.5 bg-black/50 rounded">
              GIF
            </span>
          </div>
        )}
        {activity.post.nsfw && (
          <div className="absolute inset-0 flex items-center justify-center bg-red-500/50 group-hover:bg-red-500/30 transition-all">
            <span className="text-white text-xs font-bold px-1 py-0.5 bg-red-600/90 rounded">
              NSFW
            </span>
          </div>
        )}
      </>
    );
  };

  return (
    <div className="space-y-3">
      {activityLoading ? (
          // Placeholder loading state
          Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="flex gap-3 p-3 rounded-lg bg-gray-100 dark:bg-gray-800/50 animate-pulse"
            >
              <div className="flex-grow">
                <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4 mb-2"></div>
                <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-1/2"></div>
              </div>
              <div className="flex-shrink-0 w-16 h-16 bg-gray-200 dark:bg-gray-700 rounded-lg"></div>
            </div>
          ))
        ) : activities.length > 0 ? (
          // Actual activity items
          activities.map((activity) => {
            // Kanonischer Link; null → Titel/Thumbnail ohne Link, nie
            // ein `/post/null`.
            const href = postHref(activity);
            return (
              <div
                key={activity.id}
                className="flex gap-3 p-3 rounded-lg bg-gray-100 dark:bg-gray-800/50"
              >
                {/* Activity Content */}
                <div className="flex-grow space-y-2">
                  <div className="flex items-start justify-between gap-4">
                    <p className="text-gray-700 dark:text-gray-300 text-sm">
                      <span className="mr-1">{activity.emoji}</span>
                      {activity.text}
                    </p>
                    <span className="text-xs text-gray-500 whitespace-nowrap">
                      {new Date(activity.date).toLocaleDateString()}
                    </span>
                  </div>
                  {activity.content && activity.type === "comment" && (
                    <div className="text-sm text-gray-700 dark:text-gray-300 bg-white/50 dark:bg-gray-900/30 p-2 rounded border border-gray-200 dark:border-gray-700">
                      {activity.content.length > 100 &&
                      !activity.content.includes("[GIF:")
                        ? `${activity.content.substring(0, 100)}...`
                        : renderCommentContent(activity.content)}
                    </div>
                  )}
                  <div className="text-xs text-gray-500">
                    on{" "}
                    {href ? (
                      <Link
                        href={href}
                        className="text-purple-600 dark:text-purple-400 hover:underline"
                      >
                        {activity.post.title}
                      </Link>
                    ) : (
                      <span className="text-gray-600 dark:text-gray-300">
                        {activity.post.title}
                      </span>
                    )}
                  </div>
                </div>
                {/* Thumbnail - always shown, regardless of comment content */}
                {href ? (
                  <Link
                    href={href}
                    className="relative flex-shrink-0 w-16 h-16 rounded-lg overflow-hidden group"
                  >
                    {thumbnail(activity)}
                  </Link>
                ) : (
                  <div className="relative flex-shrink-0 w-16 h-16 rounded-lg overflow-hidden">
                    {thumbnail(activity)}
                  </div>
                )}
              </div>
            );
          })
        ) : (
          // No activities state
          <div className="text-center py-8 text-gray-500 dark:text-gray-400">
            <p>No recent activity to display</p>
          </div>
        )}
    </div>
  );
}

export function RecentActivity({
  activities,
  activityLoading,
}: RecentActivityProps) {
  return (
    <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800">
      <h3 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400 mb-4 flex items-center justify-between">
        Recent Activity
        {activityLoading && (
          <div className="text-sm text-gray-500 flex items-center gap-1">
            <Loader2 className="w-3 h-3 animate-spin" /> Loading...
          </div>
        )}
      </h3>
      <RecentActivityItems
        activities={activities}
        activityLoading={activityLoading}
      />
    </div>
  );
}
