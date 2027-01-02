"use client";
import { useState, useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { PostMetadata } from "./PostMetadata";
import { ReverseSearch } from "./ReverseSearch";
import { CommentList } from "@/app/comments/components/CommentList";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { useSession } from "next-auth/react";
import { PostModerator } from "./PostModerator";
import { PostTags } from "./PostTags";
import { useRouter } from "next/navigation";
import { toast } from "react-hot-toast";
import { VideoPlayer } from "@/components/VideoPlayer";
import { StatusBanner } from "@/components/StatusBanner";
import { useSettings, DEFAULT_SETTINGS } from "@/hooks/useSettings";
import { usePremiumSettings } from "@/hooks/usePremiumSettings";
import { viewerHidesAds } from "@/lib/premium-limits";
import { AddToPoolModal } from "@/app/pool/components/AddToPoolModal";
import { PremiumAvatar } from "@/components/PremiumAvatar";
import { PremiumUsername } from "@/components/PremiumUsername";
import { RoleBadge } from "@/components/RoleBadge";
import { ReportModal } from "@/components/ReportModal";
import { PostLightbox } from "@/components/PostLightbox";
import { GifImage } from "@/components/GifImage";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { shouldCoverPostMedia } from "@/lib/content-filter";
import {
  effectivePremium,
  type PremiumLike,
  type PublicAuthor,
  type PublicProfileHeader,
} from "@/lib/public-post";
import {
  getHeaderTextClasses,
  normalizeProfileTheme,
  type ProfileTheme,
} from "@/lib/premiumStyles";
import { ProfileHeaderBackdrop } from "@/app/account/components/ProfileHeaderBackdrop";
import { cleanPostTitle } from "@/lib/post-title";

export interface PostData {
  /** Optional: server-rendered props carry the canonical public id only. */
  _id?: string;
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  thumbnailUrl: string;
  uploadDate: string;
  uploader: {
    id: string;
    name: string;
    avatar: string | null;
    bio: string;
    role: string;
    /** Real boolean — never the raw premium subdocument. */
    isPremium: boolean;
    nicknameStyle?:
      | {
          type: "solid" | "gradient" | "animated";
          value: string | string[];
        }
      | string
      | null;
    avatarFrame?: "glow" | "fire" | "ice" | "emerald" | "neon" | "gold" | "rainbow" | null;
    font?: string | null;
    /** Profile banner (already normalised server-side); null = no banner. */
    header?: PublicProfileHeader | null;
    admin: boolean;
    moderator: boolean;
    member: boolean;
    joinDate: string;
    stats: {
      uploads: number;
      comments: number;
      likes: number;
      favorites: number;
      tags: number;
      level: number;
      xp: number;
      xpNeeded: number;
    };
  };
  stats: {
    views: number;
    likes: number;
    dislikes: number;
    comments: number;
    favorites: number;
  };
  meta: {
    width: number;
    height: number;
    size: number;
    format: string;
    source: string | null;
    duration?: number;
    isVideo?: boolean;
  };
  tags: Array<{
    id: string;
    name: string;
    type: "character" | "copyright" | "artist" | "meta" | null;
    count: number;
  }>;
  contentRating: "safe" | "sketchy" | "unsafe";
  isAnimated: boolean;
  isAd?: boolean;
  hasCommentsDisabled?: boolean;
  /** Original source of the media (http(s) URL), when the payload carries one. */
  source?: string;
}

const MOCK_POST: PostData = {
  _id: "mock-post-1",
  id: "post-1",
  title: "Amazing Artwork #1",
  description: "This is a beautiful piece of art that I found.",
  imageUrl: "https://picsum.photos/1200/800", // Geändert zu picsum
  thumbnailUrl: "https://picsum.photos/1200/800", // Geändert zu picsum
  uploadDate: "2023-12-24T12:00:00Z",
  uploader: {
    id: "user1",
    name: "User1",
    avatar: null,
    bio: "",
    role: "premium",
    isPremium: true,
    admin: false,
    moderator: false,
    member: true,
    joinDate: "2023-01-15T08:30:00Z",
    stats: {
      uploads: 342,
      comments: 89,
      likes: 15678,
      favorites: 123,
      tags: 456,
      level: 42,
      xp: 8234,
      xpNeeded: 10000,
    },
  },
  stats: {
    views: 1234,
    likes: 567,
    dislikes: 12,
    comments: 89,
    favorites: 123,
  },
  meta: {
    width: 1200,
    height: 800,
    size: 1024576, // in bytes
    format: "PNG",
    source: "https://original-source.com/image.png",
  },
  tags: [
    { id: "1", name: "artwork", type: null, count: 5432 },
    { id: "2", name: "digital art", type: "meta", count: 3211 },
    { id: "3", name: "character name", type: "character", count: 789 },
    { id: "4", name: "artist name", type: "artist", count: 456 },
  ],
  contentRating: "safe",
  isAnimated: false,
};

type UploaderSource = {
  id?: unknown;
  name?: unknown;
  username?: unknown;
  avatar?: unknown;
  bio?: unknown;
  role?: unknown;
  isPremium?: unknown;
  premium?: unknown;
  nicknameStyle?: unknown;
  avatarFrame?: unknown;
  font?: unknown;
  header?: unknown;
  profileTheme?: unknown;
  admin?: unknown;
  moderator?: unknown;
  member?: unknown;
  joinDate?: unknown;
  stats?: unknown;
};

/**
 * Reduce whatever the API returned for the uploader to the display model.
 *
 * The premium subdocument is never carried into component state: it is
 * collapsed into a real `isPremium` boolean (role grant OR active,
 * non-expired subscription) while nicknameStyle / avatarFrame / font are
 * lifted to the top level so the premium styling keeps working.
 */
function normalizeUploader(
  raw: unknown,
  fallback: PublicAuthor | null = null,
): PostData["uploader"] {
  const source = (raw && typeof raw === "object" ? raw : {}) as UploaderSource;
  const premiumInfo =
    source.premium && typeof source.premium === "object"
      ? (source.premium as {
          nicknameStyle?: unknown;
          avatarFrame?: unknown;
          font?: unknown;
        })
      : null;

  const name =
    typeof source.name === "string" && source.name.trim()
      ? source.name
      : typeof source.username === "string" && source.username.trim()
        ? source.username
        : fallback?.username || "Anonymous";

  const role =
    typeof source.role === "string" && source.role
      ? source.role
      : source.admin === true
        ? "admin"
        : source.moderator === true
          ? "moderator"
          : fallback?.role || "user";

  // Prefer an already-computed boolean from the API, then a raw premium
  // subdocument (legacy payloads), then the server-rendered fallback.
  const premiumSource =
    typeof source.isPremium === "boolean"
      ? source.isPremium
      : (source.premium ?? fallback?.isPremium ?? null);
  const isPremium = effectivePremium(role, premiumSource as PremiumLike);

  const fontSource = premiumInfo?.font ?? source.font ?? fallback?.font;
  const frameSource =
    premiumInfo?.avatarFrame ?? source.avatarFrame ?? fallback?.avatarFrame;

  // Banner: the API sends the normalised header; the SSR fallback author
  // carries the same shape, so prefer the payload and fall back to it.
  const header = normalizeUploaderHeader(
    source.header ?? fallback?.header ?? null,
    isPremium,
  );

  return {
    id: typeof source.id === "string" ? source.id : "",
    name,
    avatar:
      typeof source.avatar === "string" && source.avatar ? source.avatar : null,
    bio: typeof source.bio === "string" ? source.bio : "",
    role,
    isPremium,
    nicknameStyle: (premiumInfo?.nicknameStyle ??
      source.nicknameStyle ??
      fallback?.nicknameStyle ??
      null) as PostData["uploader"]["nicknameStyle"],
    avatarFrame:
      (frameSource as PostData["uploader"]["avatarFrame"]) ?? null,
    font: typeof fontSource === "string" && fontSource ? fontSource : null,
    header,
    admin: source.admin === true || role === "admin",
    moderator: source.moderator === true || role === "moderator",
    member: source.member === true || role === "member",
    joinDate: typeof source.joinDate === "string" ? source.joinDate : "",
    stats: (source.stats as PostData["uploader"]["stats"]) || {
      uploads: 0,
      comments: 0,
      likes: 0,
      favorites: 0,
      tags: 0,
      level: 1,
      xp: 0,
      xpNeeded: 100,
    },
  };
}

/**
 * Banner for the compact uploader card. Accepts either the public header
 * shape (`{url, overlay, ...}`) or a raw profile theme (`{headerUrl, ...}`) and
 * returns a `ProfileTheme` the shared backdrop component understands.
 */
function normalizeUploaderHeader(
  raw: unknown,
  isPremium: boolean,
): PublicProfileHeader | null {
  if (!isPremium || !raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const theme = normalizeProfileTheme({
    headerUrl: source.url ?? source.headerUrl,
    headerOverlay: source.overlay ?? source.headerOverlay,
    headerOpacity: source.opacity ?? source.headerOpacity,
    headerPosition: source.position ?? source.headerPosition,
    headerBlur: source.blur ?? source.headerBlur,
  });
  if (!theme.headerUrl) return null;
  return {
    url: theme.headerUrl,
    overlay: theme.headerOverlay,
    opacity: theme.headerOpacity,
    position: theme.headerPosition,
    blur: theme.headerBlur,
  };
}

/** Same gradient map as the tag panel, so the visual design is unchanged. */
const getTagTypeColor = (type?: string | null) => {
  switch (type) {
    case "character":
      return "from-pink-400 to-rose-600";
    case "copyright":
      return "from-blue-400 to-cyan-600";
    case "artist":
      return "from-purple-400 to-violet-600";
    case "meta":
      return "from-amber-400 to-orange-600";
    default:
      return "from-gray-400 to-gray-600";
  }
};

/** Shorten a URL for display; the full URL stays available in `title`. */
function truncateUrl(url: string, maxLength = 60): string {
  if (url.length <= maxLength) return url;
  return `${url.slice(0, maxLength - 1)}…`;
}

/**
 * Route ids that are neither a numeric post id nor a 24-char ObjectId are
 * opaque ad tokens (the `/post/<token>` shape, and the older `ad-<token>`).
 */
function isOpaquePostRouteId(value: string): boolean {
  return !/^\d+$/.test(value) && !/^[a-f\d]{24}$/i.test(value);
}

export function PostDetails({
  postId,
  initialUploader = null,
  initialPost = null,
  prevPostId = null,
  nextPostId = null,
  relatedSlot = null,
}: {
  postId: string;
  /** Server-rendered public author (display fields only). */
  initialUploader?: PublicAuthor | null;
  /**
   * Server-rendered post. When present the real post markup (title, media,
   * tags, uploader) is part of the SSR HTML instead of a loading skeleton.
   */
  initialPost?: PostData | null;
  /**
   * Optional neighbouring post ids. When passed, the lightbox gains
   * previous/next navigation; without them the controls stay hidden.
   */
  prevPostId?: string | null;
  nextPostId?: string | null;
  /**
   * Optional server-rendered slot for the right column (e.g. the related
   * posts box). Passed as a ReactNode so a Server Component can be rendered
   * inside this Client Component from the page.
   */
  relatedSlot?: ReactNode;
}) {
  const { settings } = useSettings();
  const { data: session } = useSession();
  const premiumSettings = usePremiumSettings();
  // Rating gate for the inline media — exactly the lightbox rule: the rating is
  // hidden by the visitor's filter, or it is `sketchy`/`unsafe` while "Blur NSFW
  // content" is enabled. Stored settings used to be ignored here, so restricted
  // inline media rendered sharp.
  const {
    ready: ratingsReady,
    isHidden: isRatingFilteredOut,
    isBlurred: isRatingBlurredBySetting,
    blurRestricted,
  } = useContentRatingFilter();
  // Explicit reveal for THIS post only — keyed instead of reset in an effect,
  // so a post change or filter/blur change can never show a revealed state.
  const [mediaRevealKey, setMediaRevealKey] = useState<string | null>(null);
  const [post, setPost] = useState<PostData | null>(initialPost ?? null);
  const [loading, setLoading] = useState(!initialPost);
  // Hydration guard: `useSettings` reads localStorage in its state initializer,
  // so anything rendered from it must use server-safe defaults until mounted.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const autoplayVideos = mounted
    ? settings.autoplayVideos
    : DEFAULT_SETTINGS.autoplayVideos;
  const muteAutoplay = mounted
    ? settings.muteAutoplay
    : DEFAULT_SETTINGS.muteAutoplay;
  // The animated renderer (`GifImage`) reads `autoplayGifs` itself; the old
  // `gif-paused` class here did not exist in any stylesheet, so the setting was
  // saved and silently ignored on this page.
  const [userVote, setUserVote] = useState<"like" | "dislike" | null>(null);
  const [isFavorited, setIsFavorited] = useState(false);

  // Comments state
  const [commentsDisabled, setCommentsDisabled] = useState(
    initialPost?.hasCommentsDisabled ?? false,
  );
  // AD state — the Sponsored notice + CTA panel always renders for regular
  // viewers, independent of commentsDisabled (a comment lock never hides
  // post/ad content). Viewers with the hide-ads perk (premium-like roles
  // unless opted out) never see the panel — see hideAdsForViewer below.
  const [isAd, setIsAd] = useState(initialPost?.isAd ?? false);
  const isStaff =
    session?.user?.role === "admin" || session?.user?.role === "moderator";
  // Staff and hide-ads viewers (premium with the perk, opt-out) see no
  // sponsored panel. Everyone else sees it; the AD post content itself
  // always stays visible (no over-blocking of direct links).
  const viewerPremium =
    premiumSettings.isPremium ??
    ["premium", "admin", "moderator"].includes(session?.user?.role || "");
  const hideAdsForViewer = viewerHidesAds(
    viewerPremium,
    mounted ? premiumSettings.hideAds : undefined,
  );
  const [showStatusBanner, setShowStatusBanner] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [showAddToPool, setShowAddToPool] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [showLightbox, setShowLightbox] = useState(false);

  // Voting Handler
  const handleVote = async (voteType: "like" | "dislike") => {
    if (!session) {
      router.push(
        "/login?callbackUrl=" + encodeURIComponent(window.location.pathname),
      );
      return;
    }

    try {
      // Save current state to restore if API call fails
      const previousVote = userVote;
      const previousLikes = post?.stats.likes || 0;
      const previousDislikes = post?.stats.dislikes || 0;

      // Determine the new vote state
      const newVoteState = userVote === voteType ? null : voteType;

      // Update UI optimistically
      setUserVote(newVoteState);

      // Update stats based on what changed
      if (previousVote === "like" && newVoteState === null) {
        // Removing a like
        setPost((prev) =>
          prev
            ? {
                ...prev,
                stats: {
                  ...prev.stats,
                  likes: prev.stats.likes - 1,
                },
              }
            : null,
        );
      } else if (previousVote === "dislike" && newVoteState === null) {
        // Removing a dislike
        setPost((prev) =>
          prev
            ? {
                ...prev,
                stats: {
                  ...prev.stats,
                  dislikes: prev.stats.dislikes - 1,
                },
              }
            : null,
        );
      } else if (previousVote === null && newVoteState === "like") {
        // Adding a like
        setPost((prev) =>
          prev
            ? {
                ...prev,
                stats: {
                  ...prev.stats,
                  likes: prev.stats.likes + 1,
                },
              }
            : null,
        );
      } else if (previousVote === null && newVoteState === "dislike") {
        // Adding a dislike
        setPost((prev) =>
          prev
            ? {
                ...prev,
                stats: {
                  ...prev.stats,
                  dislikes: prev.stats.dislikes + 1,
                },
              }
            : null,
        );
      } else if (previousVote === "like" && newVoteState === "dislike") {
        // Changing from like to dislike
        setPost((prev) =>
          prev
            ? {
                ...prev,
                stats: {
                  ...prev.stats,
                  likes: prev.stats.likes - 1,
                  dislikes: prev.stats.dislikes + 1,
                },
              }
            : null,
        );
      } else if (previousVote === "dislike" && newVoteState === "like") {
        // Changing from dislike to like
        setPost((prev) =>
          prev
            ? {
                ...prev,
                stats: {
                  ...prev.stats,
                  dislikes: prev.stats.dislikes - 1,
                  likes: prev.stats.likes + 1,
                },
              }
            : null,
        );
      }

      // Send the vote to the server
      const response = await fetch(`/api/posts/${postId}/vote`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          vote: newVoteState,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to submit vote");
      }

      const data = await response.json();

      // Update with server data
      setPost((prev) =>
        prev
          ? {
              ...prev,
              stats: {
                ...prev.stats,
                likes: data.stats.likes,
                dislikes: data.stats.dislikes,
              },
            }
          : null,
      );
      setUserVote(data.userVote);
    } catch (error) {
      console.error("Error submitting vote:", error);
      toast.error("Error updating vote");

      // Restore previous state on error
      setUserVote(userVote);
      setPost(post);
    }
  };

  // Favorite Handler
  const toggleFavorite = async () => {
    if (!session) {
      router.push(
        "/login?callbackUrl=" + encodeURIComponent(window.location.pathname),
      );
      return;
    }

    // Optimistic update
    const wasFavorited = isFavorited;
    setIsFavorited(!wasFavorited);

    // Update statistics accordingly
    setPost((prev) =>
      prev
        ? {
            ...prev,
            stats: {
              ...prev.stats,
              favorites: prev.stats.favorites + (wasFavorited ? -1 : 1),
            },
          }
        : null,
    );

    // Send change to server
    try {
      const response = await fetch(`/api/posts/${postId}/favorite`, {
        method: wasFavorited ? "DELETE" : "POST",
        headers: {
          "Content-Type": "application/json",
        },
      });

      if (!response.ok) {
        throw new Error("Failed to update favorite status");
      }

      const data = await response.json();
      // Use server statistics
      setPost((prev) =>
        prev
          ? {
              ...prev,
              stats: {
                ...prev.stats,
                favorites: data.favoriteCount,
              },
            }
          : null,
      );
      setIsFavorited(data.favorited);
    } catch (error) {
      console.error("Error updating favorite status:", error);
      toast.error("Error updating favorites");

      // Restore original state on error
      setIsFavorited(wasFavorited);
      setPost((prev) =>
        prev
          ? {
              ...prev,
              stats: {
                ...prev.stats,
                favorites: prev.stats.favorites + (wasFavorited ? 1 : -1),
              },
            }
          : null,
      );
    }
  };

  // Role badge via the centralized helper (banned > admin > moderator > premium).
  const getRoleBadge = (
    isAdmin: boolean,
    isModerator: boolean,
    isPremium: boolean,
  ) => {
    const role = isAdmin
      ? "admin"
      : isModerator
        ? "moderator"
        : isPremium
          ? "premium"
          : "user";
    return <RoleBadge role={role} />;
  };

  const router = useRouter();

  // Tracks whether the refresh effect already ran. The first run renders the
  // server-provided post, so it must never flip back to the skeleton; later
  // runs (postId/prop changes) are genuine refetches.
  const hasFetchedRef = useRef(false);

  useEffect(() => {
    async function fetchPostDetails() {
      const isRefetch = hasFetchedRef.current;
      hasFetchedRef.current = true;
      if (isRefetch) setLoading(true);

      try {
        // Rotating ad links: `ad-<token>` (already issued) and the newer bare
        // `/post/<token>` shape both resolve through the ad-resolve endpoint.
        const adToken = postId.startsWith("ad-")
          ? postId.slice(3)
          : isOpaquePostRouteId(postId)
            ? postId
            : null;
        const fetchUrl = adToken
          ? `/api/posts/ad-resolve?token=${encodeURIComponent(adToken)}`
          : `/api/feed/${postId}`;
        const response = await fetch(fetchUrl);
        if (!response.ok) {
          // 401/403 for restricted ratings (anonymous caller) or any other
          // API failure: keep the server-rendered post. Replacing it with
          // `null` would turn a valid SSR page into "Post not found".
          return;
        }

        const data = await response.json();
        setPost({
          ...data,
          uploader: normalizeUploader(
            data.uploader ?? data.author,
            initialUploader,
          ),
        });
        // Payload als zweite Quelle synchronisieren (Status-Endpoint kann bei
        // rotierenden AD-URLs verzögert/fehlerhaft antworten — der AD- und
        // Kommentar-Status darf dadurch nie verloren gehen).
        setIsAd(!!data.isAd);
        if (typeof data.hasCommentsDisabled === "boolean") {
          setCommentsDisabled(data.hasCommentsDisabled);
        }
      } catch (err) {
        // Network error / aborted request: keep whatever is already rendered.
        console.error("Error fetching post details:", err);
      } finally {
        // Without an initialPost the skeleton is the only state, so it must
        // be cleared even on the first (failed) run.
        if (isRefetch || !initialPost) setLoading(false);
      }
    }

    fetchPostDetails();
  }, [postId, initialUploader, initialPost]);

  useEffect(() => {
    async function fetchPostStatus() {
      try {
        const response = await fetch(`/api/posts/${postId}/status`);
        if (response.ok) {
          const data = await response.json();
          setCommentsDisabled(
            !!data.commentsDisabled || !!data.hasCommentsDisabled,
          );
          setIsAd(!!data.isAd);
        }
      } catch (error) {
        console.error("Error fetching post status:", error);
      }
    }

    fetchPostStatus();
  }, [postId]);

  useEffect(() => {
    if (session?.user && post) {
      async function loadUserInteractions() {
        try {
          const response = await fetch(
            `/api/posts/${postId}/user-interactions`,
          );
          if (response.ok) {
            const data = await response.json();
            setUserVote(data.liked ? "like" : data.disliked ? "dislike" : null);
            setIsFavorited(data.favorited);
          }
        } catch (error) {
          console.error("Error loading user interactions:", error);
        }
      }

      loadUserInteractions();
    }
  }, [session, postId, post]);

  // Add a share function
  const handleShare = () => {
    navigator.clipboard.writeText(window.location.href);
    setStatusMessage("Link copied");
    setShowStatusBanner(true);
    // The StatusBanner hides automatically after 2 seconds
  };

  const handleReportPost = () => {
    if (!session) {
      router.push(
        "/login?callbackUrl=" + encodeURIComponent(window.location.pathname),
      );
      return;
    }
    setShowReportModal(true);
  };

  if (loading) {
    return (
      <div className="animate-pulse space-y-4">
        <div className="h-[400px] bg-gray-200 dark:bg-gray-800 rounded-xl"></div>
        <div className="h-8 bg-gray-200 dark:bg-gray-800 rounded w-1/3"></div>
        <div className="h-4 bg-gray-200 dark:bg-gray-800 rounded w-1/4"></div>
      </div>
    );
  }

  if (!post) {
    return (
      <div className="p-6 rounded-xl bg-red-50/50 dark:bg-red-900/20 border border-red-100 dark:border-red-800/30 text-center">
        <h2 className="text-2xl font-[family-name:var(--font-space-grotesk)] text-red-800 dark:text-red-200 mb-2">
          Post not found
        </h2>
        <p className="text-red-600 dark:text-red-300">
          The post with ID &quot;{postId}&quot; does not exist.
        </p>
      </div>
    );
  }

  // Only render "Member since" when the payload carried a parseable date
  // (the public author projection deliberately drops unrelated timestamps).
  const uploaderJoinDate = post.uploader.joinDate
    ? new Date(post.uploader.joinDate)
    : null;
  const hasUploaderJoinDate =
    !!uploaderJoinDate && !Number.isNaN(uploaderJoinDate.getTime());

  // Profile banner behind the uploader's identity block. The stats row below
  // the divider deliberately stays on the plain card background.
  const uploaderHeaderTheme: ProfileTheme | null = post.uploader.header
    ? {
        headerUrl: post.uploader.header.url,
        headerOverlay: post.uploader.header.overlay,
        headerOpacity: post.uploader.header.opacity,
        headerPosition: post.uploader.header.position,
        headerBlur: post.uploader.header.blur,
      }
    : null;
  const uploaderHeaderText = getHeaderTextClasses(Boolean(uploaderHeaderTheme));

  // `next/image` rejects 0 dimensions; posts imported without metadata still
  // need a crawlable <img> instead of throwing during SSR.
  const mediaWidth =
    post.meta?.width && post.meta.width > 0 ? post.meta.width : 1200;
  const mediaHeight =
    post.meta?.height && post.meta.height > 0 ? post.meta.height : 800;

  // Same cover rule as the lightbox: hidden-by-filter OR blurred-by-setting.
  // Anonymous visitors can never reveal restricted media before signing in.
  // Safe posts are never covered - also not during SSR before hydration.
  const mediaRevealId = `${post.id}:${post.contentRating}:${
    blurRestricted ? "blur" : "plain"
  }`;
  const mediaCovered = shouldCoverPostMedia({
    rating: post.contentRating,
    authenticated: !!session?.user,
    ratingsReady,
    hiddenByFilter: isRatingFilteredOut(post.contentRating),
    blurredBySetting: isRatingBlurredBySetting(post.contentRating),
    revealed: mediaRevealKey === mediaRevealId,
  });

  // Only http(s) sources are rendered as links (never javascript: etc.).
  const sourceCandidate =
    typeof post.source === "string" && post.source
      ? post.source
      : typeof post.meta?.source === "string" && post.meta.source
        ? post.meta.source
        : null;
  const sourceUrl =
    sourceCandidate && /^https?:\/\//i.test(sourceCandidate)
      ? sourceCandidate
      : null;

  const displayTitle = cleanPostTitle({
    title: post.title,
    tags: Array.isArray(post.tags)
      ? post.tags.map((tag) => (typeof tag === "string" ? tag : tag.name))
      : [],
    authorName:
      post.uploader.name && post.uploader.name !== "Anonymous"
        ? post.uploader.name
        : undefined,
    postId: post.id,
    isVideo: post.meta?.isVideo === true,
  });

  return (
    <div className="space-y-6">
      {/* Include StatusBanner */}
      <StatusBanner
        show={showStatusBanner}
        message={statusMessage}
        type="success"
      />

      {/* Visible post heading: gives search engines and screen readers the
          actual page topic instead of a media-only body with no <h1>. The
          title cleaner never composes tags/uploader into the heading. */}
      <header className="border-b border-gray-200 pb-3 dark:border-gray-800">
        <h1 className="break-words font-[family-name:var(--font-space-grotesk)] text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
          {displayTitle}
        </h1>
      </header>

      {/* Sponsored/AD notice + CTA panel - renders for regular viewers on
          AD posts, even when comments are disabled/closed. Hidden for
          staff and hide-ads (premium perk) viewers; the post content
          itself always stays visible. */}
      {isAd && !hideAdsForViewer && (
        <div
          data-testid="ad-sponsored-panel"
          className="p-4 rounded-xl border border-purple-500/40 bg-gradient-to-r from-purple-500/10 via-blue-500/10 to-purple-500/10 dark:from-purple-500/15 dark:via-blue-500/15 dark:to-purple-500/15"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-1 rounded text-xs font-semibold bg-blue-400 text-white border border-purple-500/50">
              💎 Sponsored • AD
            </span>
            <span className="text-sm text-gray-600 dark:text-gray-300">
              This is advertising. Comments may be read-only, but this
              sponsored content always stays visible.
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {typeof post.meta?.source === "string" &&
              /^https?:\/\//i.test(post.meta.source) && (
                <a
                  href={post.meta.source}
                  target="_blank"
                  rel="sponsored noopener noreferrer"
                  className="px-4 py-2 rounded-lg text-sm font-medium bg-purple-600 text-white hover:bg-purple-500 transition-colors"
                >
                  Visit sponsor ↗
                </a>
              )}
            <Link
              href={`/post/${post.id}`}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-white/80 dark:bg-gray-800/60 hover:bg-purple-50 dark:hover:bg-purple-900/20 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 transition-colors"
            >
              Open stable link
            </Link>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-col lg:flex-row gap-6">
        {/* Left Column - Image and Comments */}
        <div className="flex-1 space-y-6">
          {/* Image Container */}
          <div
            className={`relative rounded-xl overflow-hidden bg-gray-50 dark:bg-gray-900/50 border border-gray-100 dark:border-gray-800 ${
              mediaCovered ? "" : "cursor-zoom-in"
            }`}
            onClick={(event) => {
              // Controls inside the media (GIF play button, video controls,
              // the cover) keep their own click behaviour.
              if ((event.target as HTMLElement).closest("button, a, video")) {
                return;
              }
              setShowLightbox(true);
            }}
          >
            {mediaCovered ? (
              // Restricted inline media: the media element is not rendered at
              // all until the visitor reveals it (a CSS blur alone was a
              // bypass - the URL was in the DOM and the request was made).
              // The backdrop is the server-generated pixel-blurred preview;
              // anonymous visitors only get a sign-in prompt, never "Show post".
              <div className="relative flex h-[320px] w-full flex-col items-center justify-center gap-3 overflow-hidden bg-black/60 px-6 text-center sm:h-[420px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/preview/${encodeURIComponent(String(post.id))}`}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-70 blur-xl"
                />
                <div className="relative z-10 flex flex-col items-center gap-3">
                  <span className="rounded-full border border-white/15 bg-black/70 px-4 py-1.5 text-sm font-medium text-white">
                    {post.contentRating.toUpperCase()}{" "}
                    {!session?.user
                      ? "is blurred until you sign in"
                      : !ratingsReady || isRatingFilteredOut(post.contentRating)
                        ? "is hidden by your content filter"
                        : "is blurred by your blur-NSFW setting"}
                  </span>
                  <p className="max-w-sm text-xs leading-relaxed text-white/70">
                    {!session?.user
                      ? "Sketchy and unsafe content is blurred for anonymous visitors. Sign in to view this post."
                      : !ratingsReady || isRatingFilteredOut(post.contentRating)
                        ? "This rating is switched off in your content settings."
                        : "“Blur NSFW content” is on. You can reveal this one post, or change the setting."}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {session?.user && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setMediaRevealKey(mediaRevealId);
                        }}
                        className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                        aria-label={`Show ${displayTitle} despite the content rating filter`}
                      >
                        Show post
                      </button>
                    )}
                    <Link
                      href={
                        session
                          ? "/settings#section-content-filters"
                          : `/login?callbackUrl=${encodeURIComponent(`/post/${post.id}`)}`
                      }
                      onClick={(event) => event.stopPropagation()}
                      className="rounded-lg border border-white/25 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/10"
                    >
                      {session ? "Content settings" : "Sign in to view"}
                    </Link>
                  </div>
                  {!session?.user && (
                    <p className="text-[11px] text-white/60">
                      New to f0ck?{" "}
                      <Link
                        href="/register"
                        onClick={(event) => event.stopPropagation()}
                        className="underline hover:text-white"
                      >
                        Create an account
                      </Link>
                    </p>
                  )}
                </div>
              </div>
            ) : post.meta?.isVideo ? (
              <div
                className="video-wrapper"
                style={{ width: "100%", height: "auto", maxHeight: "70vh" }}
              >
                <VideoPlayer
                  src={post.imageUrl}
                  thumbnailSrc={post.thumbnailUrl}
                  width="100%"
                  height="auto"
                  controls={true}
                  autoPlay={autoplayVideos || false}
                  muted={muteAutoplay || false}
                  className="w-full"
                />
              </div>
            ) : (
              <div
                className="image-wrapper flex justify-center"
                style={{
                  width: "100%",
                  maxHeight: "900px",
                  overflow: "hidden",
                }}
              >
                {post.isAnimated ? (
                  // One renderer for animated images: it honours
                  // `autoplayGifs` + prefers-reduced-motion and falls back to a
                  // still frame with click-to-play.
                  <GifImage
                    src={getImageUrlWithCacheBuster(post.imageUrl)}
                    staticSrc={
                      post.thumbnailUrl
                        ? getImageUrlWithCacheBuster(post.thumbnailUrl)
                        : undefined
                    }
                    width={mediaWidth}
                    height={mediaHeight}
                    alt={displayTitle}
                    eager
                    imgClassName="object-contain w-auto h-auto max-h-[900px]"
                    className="max-w-full"
                  />
                ) : post.imageUrl ? (
                  <Image
                    src={getImageUrlWithCacheBuster(post.imageUrl)}
                    width={mediaWidth}
                    height={mediaHeight}
                    quality={95}
                    priority
                    alt={displayTitle}
                    className="object-contain w-auto h-auto max-h-[900px]"
                    style={{ maxWidth: "100%", maxHeight: "900px" }}
                  />
                ) : null}
              </div>
            )}

            {/* Badges - Ad or Content Rating */}
            <div className="absolute top-4 right-4 z-10 flex flex-col gap-2 items-end">
              {/* Ad Badge - only show if it's an ad */}
              {post.isAd ? (
                <span className="px-2 py-1 rounded text-xs font-medium bg-blue-400 text-white border border-purple-500/50">
                  💎 AD
                </span>
              ) : (
                /* Content Rating Badge - only show if not an ad */
                <span
                  className={`px-2 py-1 rounded text-xs font-medium ${
                    post.contentRating === "safe"
                      ? "bg-green-500/40 text-white border border-green-500/50"
                      : post.contentRating === "sketchy"
                        ? "bg-yellow-500/40 text-white border border-yellow-500/50"
                        : "bg-red-500/40 text-white border border-red-500/50"
                  }`}
                >
                  {post.contentRating.toUpperCase()}
                </span>
              )}
            </div>
          </div>

          {/* Comments Section */}
          <div className="mt-8">
            <h2 className="text-xl font-semibold mb-4">Comments</h2>

            {commentsDisabled && (
              <div className="p-4 bg-red-50/50 dark:bg-red-900/20 rounded-lg border border-red-200 dark:border-red-800/30 my-4">
                <div className="flex items-center gap-3">
                  <div className="flex-shrink-0 text-red-500 dark:text-red-400">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="24"
                      height="24"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      <path d="M12 8v4" />
                      <path d="M12 16h.01" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-medium text-red-700 dark:text-red-300">
                      Comments have been disabled by a moderator
                    </h3>
                    <p className="text-sm text-red-600/80 dark:text-red-400/80 mt-1">
                      Existing comments remain visible, but new comments cannot
                      be added.
                    </p>
                  </div>
                </div>
              </div>
            )}

            <CommentList
              postId={postId}
              status="approved"
              limit={20}
              showPostPreview={false}
              commentsDisabled={commentsDisabled}
              showCommentForm={!commentsDisabled || isStaff}
            />
          </div>
        </div>

        {/* Right Column - Metadata and Tags */}
        <div className="w-full lg:w-80 space-y-6">
          {/* Uploader Info — the profile banner sits behind the identity
              block only; the stats row stays free-standing below the divider. */}
          <div className="overflow-hidden rounded-xl bg-gray-50/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800">
            <div className="relative p-4">
              {uploaderHeaderTheme ? (
                <ProfileHeaderBackdrop theme={uploaderHeaderTheme} />
              ) : null}
              <div
                className="relative z-10 flex gap-3"
                style={
                  uploaderHeaderTheme
                    ? { textShadow: "0 1px 3px rgba(0,0,0,0.55)" }
                    : undefined
                }
              >
                {/* Avatar column - only link if not anonymous upload */}
                {post.uploader.name !== "Anonymous" ? (
                  <Link
                    href={`/user/${post.uploader.name}`}
                    className="flex-shrink-0"
                  >
                    <PremiumAvatar
                      src={
                        post.uploader.avatar
                          ? getImageUrlWithCacheBuster(post.uploader.avatar)
                          : null
                      }
                      alt={post.uploader.name}
                      size={64}
                      isPremium={post.uploader.isPremium}
                      frame={post.uploader.avatarFrame || null}
                    />
                  </Link>
                ) : (
                  <div className="flex-shrink-0">
                    <div className="w-16 h-16 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 flex items-center justify-center">
                      <div className="text-2xl text-gray-400">?</div>
                    </div>
                  </div>
                )}

                {/* User info column */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    {post.uploader.name !== "Anonymous" ? (
                      <Link
                        href={`/user/${post.uploader.name}`}
                        className={`text-lg font-medium hover:underline ${uploaderHeaderText.heading}`.trim()}
                      >
                        <PremiumUsername
                          username={post.uploader.name}
                          isPremium={post.uploader.isPremium}
                          nicknameStyle={post.uploader.nicknameStyle || null}
                          font={post.uploader.font || null}
                          className="font-semibold"
                        />
                      </Link>
                    ) : (
                      <span className="text-lg font-medium">
                        {post.uploader.name}
                      </span>
                    )}
                    {post.uploader.name !== "Anonymous" &&
                      getRoleBadge(
                        post.uploader.admin,
                        post.uploader.moderator,
                        post.uploader.isPremium,
                      )}
                  </div>

                  {/* Bio line if exists and not anonymous */}
                  {post.uploader.name !== "Anonymous" && post.uploader.bio && (
                    <p
                      className={`text-sm mt-1 line-clamp-2 ${uploaderHeaderText.body}`.trim()}
                    >
                      {post.uploader.bio}
                    </p>
                  )}

                  {/* Member since line - only show if not anonymous */}
                  {post.uploader.name !== "Anonymous" && hasUploaderJoinDate && (
                    <div
                      className={`text-xs mt-1 ${uploaderHeaderText.meta}`.trim()}
                    >
                      Member since{" "}
                      {uploaderJoinDate?.toLocaleDateString("en-US", {
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                        // Deterministic on server + client (no TZ hydration drift).
                        timeZone: "UTC",
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* User Stats - same colors as /account, never under the banner */}
            {post.uploader.name !== "Anonymous" && (
              <div className="flex items-center px-4 py-2 text-xs space-x-3 border-t border-gray-200 dark:border-gray-700">
                <Link
                  href={`/posts?uploader=${post.uploader.name}`}
                  className="hover:text-purple-600 dark:hover:text-purple-400"
                >
                  <span className="font-bold text-purple-600 dark:text-purple-400">
                    {post.uploader.stats?.uploads || 0}
                  </span>{" "}
                  <span className="text-gray-500 dark:text-gray-400">
                    uploads
                  </span>
                </Link>
                <Link
                  href={`/comments?author=${post.uploader.name}`}
                  className="hover:text-blue-600 dark:hover:text-blue-400"
                >
                  <span className="font-bold text-blue-600 dark:text-blue-400">
                    {post.uploader.stats?.comments || 0}
                  </span>{" "}
                  <span className="text-gray-500 dark:text-gray-400">
                    comments
                  </span>
                </Link>
                <Link
                  href={`/posts?liked_by=${post.uploader.name}`}
                  className="hover:text-green-600 dark:hover:text-green-400"
                >
                  <span className="font-bold text-green-600 dark:text-green-400">
                    {post.uploader.stats?.likes || 0}
                  </span>{" "}
                  <span className="text-gray-500 dark:text-gray-400">
                    likes
                  </span>
                </Link>
                <Link
                  href={`/posts?favorited_by=${post.uploader.name}`}
                  className="hover:text-pink-600 dark:hover:text-pink-400"
                >
                  <span className="font-bold text-pink-600 dark:text-pink-400">
                    {post.uploader.stats?.favorites || 0}
                  </span>{" "}
                  <span className="text-gray-500 dark:text-gray-400">favs</span>
                </Link>
                <Link
                  href={`/tags?creator=${post.uploader.name}`}
                  className="hover:text-orange-600 dark:hover:text-orange-400"
                >
                  <span className="font-bold text-orange-600 dark:text-orange-400">
                    {post.uploader.stats?.tags || 0}
                  </span>{" "}
                  <span className="text-gray-500 dark:text-gray-400">tags</span>
                </Link>
              </div>
            )}
          </div>

          {/* Description */}
          {post.description && (
            <div className="p-4 rounded-xl bg-gray-50/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800 mt-4">
              <p className="text-gray-600 dark:text-gray-400 text-sm">
                {post.description}
              </p>
            </div>
          )}

          {/* Tags - PostTags renders the chips as links to the canonical
              /tag/ pages plus the edit affordance, and is SSR-safe. */}
          <PostTags tags={post.tags} postId={postId} />

          {/* Post-Actions (Voting & Favorites) */}
          <div className="p-4 rounded-xl bg-gray-50/80 dark:bg-gray-900/50 backdrop-blur-xs border border-gray-100 dark:border-gray-800">
            <h3 className="text-sm font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400 mb-3">
              Post Actions
            </h3>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                {/* Like Button */}
                <button
                  onClick={() => handleVote("like")}
                  className={`flex-1 px-4 py-2 rounded-lg flex items-center justify-center gap-2 transition-colors ${
                    userVote === "like"
                      ? "bg-green-100 dark:bg-green-800/30 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-700/50"
                      : "bg-white/80 dark:bg-gray-800/50 hover:bg-green-50 dark:hover:bg-green-900/20 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700"
                  }`}
                >
                  <span className="text-base">👍</span>
                  <span>{post.stats.likes}</span>
                </button>

                {/* Dislike Button */}
                <button
                  onClick={() => handleVote("dislike")}
                  className={`flex-1 px-4 py-2 rounded-lg flex items-center justify-center gap-2 transition-colors ${
                    userVote === "dislike"
                      ? "bg-red-100 dark:bg-red-800/30 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-700/50"
                      : "bg-white/80 dark:bg-gray-800/50 hover:bg-red-50 dark:hover:bg-red-900/20 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700"
                  }`}
                >
                  <span className="text-base">👎</span>
                  <span>{post.stats.dislikes}</span>
                </button>
              </div>

              {/* Favorite Button */}
              <button
                onClick={toggleFavorite}
                className={`w-full px-4 py-2 rounded-lg flex items-center justify-center gap-2 transition-colors ${
                  isFavorited
                    ? "bg-purple-100 dark:bg-purple-800/30 text-purple-700 dark:text-purple-400 border border-purple-200 dark:border-purple-700/50"
                    : "bg-white/80 dark:bg-gray-800/50 hover:bg-purple-50 dark:hover:bg-purple-900/20 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700"
                }`}
                title={
                  isFavorited ? "Remove from favorites" : "Add to favorites"
                }
              >
                <span className="text-base">{isFavorited ? "❤️" : "🤍"}</span>
                <span>Favorite ({post.stats.favorites})</span>
              </button>

              {/* Share Button */}
              <button
                onClick={handleShare}
                className="w-full px-4 py-2 rounded-lg flex items-center justify-center gap-2 transition-colors bg-white/80 dark:bg-gray-800/50 hover:bg-blue-50 dark:hover:bg-blue-900/20 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700"
              >
                <span className="text-base">🔗</span>
                <span>Share</span>
              </button>

              {/* Report Button */}
              <button
                onClick={handleReportPost}
                className="w-full px-4 py-2 rounded-lg flex items-center justify-center gap-2 transition-colors bg-white/80 dark:bg-gray-800/50 hover:bg-red-50 dark:hover:bg-red-900/20 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700"
              >
                <span className="text-base">🚩</span>
                <span>Report</span>
              </button>

              {/* Add to Pool Button */}
              {session?.user && (
                <button
                  onClick={() => setShowAddToPool(true)}
                  className="w-full px-4 py-2 rounded-lg flex items-center justify-center gap-2 transition-colors bg-white/80 dark:bg-gray-800/50 hover:bg-purple-50 dark:hover:bg-purple-900/20 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700"
                >
                  <span className="text-base">📁</span>
                  <span>Add to Pool</span>
                </button>
              )}

            </div>
          </div>

          {showAddToPool && post && (
            <AddToPoolModal
              postId={post._id || post.id}
              onClose={() => setShowAddToPool(false)}
            />
          )}

          {showReportModal && post && (
            <ReportModal
              isOpen={showReportModal}
              onClose={() => setShowReportModal(false)}
              targetId={post._id || post.id}
              targetType="post"
              targetTitle={post.title}
            />
          )}

          {/* Moderator Actions */}
          <PostModerator postId={post.id} />

          {/* Related posts box (server-rendered slot supplied by the page). */}
          {relatedSlot}

          {/* Reverse Image Search */}
          <ReverseSearch imageUrl={post.imageUrl} />

          {(session?.user?.role === "moderator" || session?.user?.role === "admin") && (
            <Link
              href={`/moderation/public?postId=${encodeURIComponent(post.id)}`}
              className="block text-center w-full px-4 py-2 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700"
            >
              Open Mod Log
            </Link>
          )}

          {/* Metadata — rendered after mount only: its localized dates would
              otherwise differ between server (UTC/Node locale) and client. */}
          {mounted && (
            <PostMetadata meta={{ ...post.meta, uploadDate: post.uploadDate }} />
          )}

          {/* Original source of the media, when the payload carries one. */}
          {sourceUrl && (
            <a
              href={sourceUrl}
              target="_blank"
              rel="nofollow noopener noreferrer"
              title={sourceUrl}
              className="block px-1 text-xs text-purple-600 hover:text-purple-700 dark:text-purple-400 dark:hover:text-purple-300"
            >
              Source: {truncateUrl(sourceUrl)}
            </a>
          )}
        </div>
      </div>

      {/* Lightbox */}
      {showLightbox && (
        <PostLightbox
          posts={[
            {
              id: post.id,
              title: post.title,
              imageUrl: post.imageUrl,
              thumbnailUrl: post.thumbnailUrl,
              isVideo: post.meta?.isVideo,
              isAnimated: post.isAnimated,
              contentRating: post.contentRating,
              author: { username: post.uploader.name },
              tags: post.tags,
            },
          ]}
          initialIndex={0}
          prevPostId={prevPostId}
          nextPostId={nextPostId}
          onClose={() => setShowLightbox(false)}
        />
      )}
    </div>
  );
}
