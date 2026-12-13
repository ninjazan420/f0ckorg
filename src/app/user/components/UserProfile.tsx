"use client";
import { useState, useEffect, useMemo, createContext, useContext, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import clsx from "clsx";
import {
  Bookmark,
  Clock,
  Heart,
  Loader2,
  MessageSquare,
  Play,
  Tag,
  Upload,
} from "lucide-react";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { postCommentPath } from "@/lib/comment-permalink";
import { PremiumAvatar } from "@/components/PremiumAvatar";
import { PremiumUsername } from "@/components/PremiumUsername";
import { ProfileHeaderBackdrop } from "@/app/account/components/ProfileHeaderBackdrop";
import {
  DEFAULT_PROFILE_THEME,
  getHeaderTextClasses,
  normalizeProfileTheme,
  type ProfileTheme,
} from "@/lib/premiumStyles";
import { UserModerationPanel } from "@/components/UserModerationPanel";
import { UserModerationTools } from "@/app/user/components/UserModerationTools";
import { FollowButton } from "@/components/FollowButton";
import { MessageButton } from "@/components/MessageButton";
import { RoleBadge } from "@/components/RoleBadge";
import {
  InitialPostsGrid,
  type InitialPost,
} from "@/app/posts/components/PostsPage";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { isRatingVisible } from "@/lib/content-filter";
import {
  SectionHead,
  StatGrid,
  StatTile,
  STATS_CARD_CLASS,
  TopPostCards,
  TopTagBars,
  UploadBarChart,
  PerformanceBlock,
  RatingBreakdownBars,
  formatDay,
  type UserStatsPayload,
} from "@/components/StatsView";
import { useSession } from "next-auth/react";

/* ────────────────────────────────────────────────────────────────────────
 * Server-seeded profile theme
 *
 * `UserDetails` (client) renders `UserProfile` without props, so the theme is
 * handed down through a context provider that the server page mounts around
 * the profile. That puts the stored header URL into the initial HTML/RSC
 * payload — no second round trip, no flash of an unstyled card.
 * ──────────────────────────────────────────────────────────────────────── */

interface ProfileThemeSeed {
  /** Lower-cased username the seed belongs to (guards against stale leaks). */
  username: string;
  theme: ProfileTheme;
}

const ProfileThemeSeedContext = createContext<ProfileThemeSeed | null>(null);

export function ProfileThemeSeedProvider({
  username,
  theme,
  children,
}: {
  username: string;
  theme: unknown;
  children: React.ReactNode;
}) {
  const value = useMemo<ProfileThemeSeed>(
    () => ({
      username: (username || "").toLowerCase(),
      theme: normalizeProfileTheme(theme),
    }),
    [username, theme],
  );
  return (
    <ProfileThemeSeedContext.Provider value={value}>
      {children}
    </ProfileThemeSeedContext.Provider>
  );
}

/** Seed for this profile, or null when the page did not provide one. */
function useSeededProfileTheme(username: string): ProfileTheme | null {
  const seed = useContext(ProfileThemeSeedContext);
  if (!seed) return null;
  return seed.username === (username || "").toLowerCase() ? seed.theme : null;
}

/* ────────────────────────────────────────────────────────────────────────
 * Server-seeded recent uploads
 *
 * `UserDetails` (client) renders `UserProfile` without props, so the upload
 * grid — fetched and mapped on the server — is handed down through a context
 * provider the server page mounts around the profile. Same trick as the theme
 * seed above: the tiles (real `/post/…` links + `<img>` thumbnails) are part
 * of the initial HTML instead of appearing only after the client fetch.
 * ──────────────────────────────────────────────────────────────────────── */

interface ProfileUploadsSeed {
  /** Lower-cased username the seed belongs to (guards against stale leaks). */
  username: string;
  uploads: InitialPost[];
}

const ProfileUploadsSeedContext = createContext<ProfileUploadsSeed | null>(null);

export function ProfileUploadsSeedProvider({
  username,
  uploads,
  children,
}: {
  username: string;
  uploads: InitialPost[];
  children: React.ReactNode;
}) {
  const value = useMemo<ProfileUploadsSeed>(
    () => ({
      username: (username || "").toLowerCase(),
      uploads: Array.isArray(uploads) ? uploads : [],
    }),
    [username, uploads],
  );
  return (
    <ProfileUploadsSeedContext.Provider value={value}>
      {children}
    </ProfileUploadsSeedContext.Provider>
  );
}

/** Seeded uploads for this profile, or [] when the page did not provide any. */
function useSeededUploads(username: string): InitialPost[] {
  const seed = useContext(ProfileUploadsSeedContext);
  if (!seed) return [];
  return seed.username === (username || "").toLowerCase() ? seed.uploads : [];
}

interface ActivityItem {
  id: string;
  type: "comment" | "like" | "favorite" | "upload" | "post" | "tag";
  text: string;
  date: string;
  emoji: string;
  post: {
    id: string;
    title: string;
    imageUrl: string;
    type: "image" | "video" | "gif";
    nsfw?: boolean;
    numericId?: string | number;
    contentRating?: string;
  };
  content?: string;
}

/* ────────────────────────────────────────────────────────────────────────
 * Recent activity presentation
 *
 * The activity API returns `comment`, `post` (uploads) and `like` entries;
 * `favorite` and `tag` are mapped too so older/newer payloads never render
 * an unlabelled row. Everything here is plain presentation: no fetching.
 * ──────────────────────────────────────────────────────────────────────── */

const ACTIVITY_KIND: Record<
  ActivityItem["type"],
  { label: string; Icon: typeof Heart }
> = {
  comment: { label: "Commented", Icon: MessageSquare },
  like: { label: "Liked", Icon: Heart },
  favorite: { label: "Favourited", Icon: Bookmark },
  upload: { label: "Uploaded", Icon: Upload },
  post: { label: "Uploaded", Icon: Upload },
  tag: { label: "Tagged", Icon: Tag },
};

/** Same emerald/amber/rose vocabulary the pools use for content ratings. */
const ACTIVITY_RATING_ACCENT = {
  safe: { dot: "bg-emerald-500", ring: "ring-emerald-500/30" },
  sketchy: { dot: "bg-amber-500", ring: "ring-amber-500/40" },
  unsafe: { dot: "bg-rose-500", ring: "ring-rose-500/40" },
} as const;

function activityRatingAccent(rating?: string) {
  if (rating === "sketchy") return ACTIVITY_RATING_ACCENT.sketchy;
  if (rating === "unsafe") return ACTIVITY_RATING_ACCENT.unsafe;
  return ACTIVITY_RATING_ACCENT.safe;
}

const ACTIVITY_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** Stable day bucket in the viewer's local timezone. */
function activityDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** "Today" / "Yesterday" / "5 Dec 2026" for the day separators. */
function activityDayLabel(date: Date): string {
  const now = new Date();
  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const dayStart = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
  const diffDays = Math.round((todayStart - dayStart) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return `${date.getDate()} ${ACTIVITY_MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

interface ActivityDayGroup {
  key: string;
  label: string;
  items: ActivityItem[];
}

/** Buckets the already date-sorted feed into local calendar days. */
function groupActivitiesByDay(items: ActivityItem[]): ActivityDayGroup[] {
  const groups: ActivityDayGroup[] = [];
  for (const item of items) {
    const date = new Date(item.date);
    const valid = !Number.isNaN(date.getTime());
    const key = valid ? activityDayKey(date) : "unknown";
    let group = groups.find((entry) => entry.key === key);
    if (!group) {
      group = {
        key,
        label: valid ? activityDayLabel(date) : "Earlier",
        items: [],
      };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

function pluralizeAgo(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

/** "just now" / "12 minutes ago" / "2 days ago" / "3 weeks ago" … */
function formatActivityRelativeTime(
  iso: string,
  now: number = Date.now(),
): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "";
  const seconds = Math.max(0, Math.floor((now - time) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return pluralizeAgo(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return pluralizeAgo(hours, "hour");
  const days = Math.floor(hours / 24);
  if (days < 7) return pluralizeAgo(days, "day");
  const weeks = Math.floor(days / 7);
  if (days < 30) return pluralizeAgo(weeks, "week");
  const months = Math.floor(days / 30);
  if (days < 365) return pluralizeAgo(months, "month");
  return pluralizeAgo(Math.floor(days / 365), "year");
}

/** Absolute date for the `title` tooltip; "" when the date is unusable. */
function formatActivityAbsoluteTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

/**
 * Comment excerpt as plain text: GIF markers and HTML are stripped, never
 * rendered. React escapes the result, so no markup can leak through.
 *
 * Entities are decoded in a single pass. Chaining `.replace("&amp;", "&")`
 * into `.replace("&lt;", "<")` would re-interpret an escaped entity and turn
 * `&amp;lt;` into a real `<`.
 */
const ACTIVITY_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  nbsp: " ",
  "#39": "'",
  "#039": "'",
};

function plainActivityExcerpt(text?: string): string {
  if (!text) return "";
  return text
    .replace(/\[GIF:[^\]]*\]/gi, "[GIF]")
    .replace(/<[^>]*>/g, " ")
    .replace(
      /&(amp|lt|gt|quot|nbsp|#0?39);/gi,
      (entity: string, name: string) =>
        ACTIVITY_ENTITIES[name.toLowerCase()] ?? entity,
    )
    .replace(/\s+/g, " ")
    .trim();
}

interface UserData {
  username: string;
  joinDate: string;
  lastLogin: string;
  premium: boolean;
  style?: {
    type: string;
    gradient: string[];
    animate: boolean;
  };
  nicknameStyle?: {
    type: string;
    value: string | string[];
  } | null;
  avatarFrame?: string | null;
  font?: string | null;
  /** Premium profile header (only present when the API/seed provides it). */
  profileTheme?: unknown;
  stats: {
    uploads: number;
    comments: number;
    favorites: number;
    likes: number;
    dislikes: number;
    tags: number;
    pools: number;
  };
  bio: string;
  avatar: string | null;
  recentActivity: ActivityItem[];
  role: "user" | "premium" | "moderator" | "admin" | "banned";
  privacy?: {
    isProfilePrivate: boolean;
    visibilityRestricted: boolean;
    allowSearchIndexing?: boolean;
  };
}

/* ────────────────────────────────────────────────────────────────────────
 * Server-seeded profile header
 *
 * Same bridge as the theme and uploads seeds above: the server page already
 * resolves the user document, so the header (h1 username, bio, member-since,
 * last-seen, stat tiles) is part of the initial HTML instead of appearing only
 * after `/api/users/[username]` returns. That is what turns the profile from a
 * 200-with-a-skeleton (Google: soft 404) into a readable page.
 *
 * The seed carries the *anonymous* view — a private profile arrives masked the
 * way the API masks it for a logged-out request. The client fetch still runs,
 * so counters stay live and owners/moderators get their unmasked numbers.
 * ──────────────────────────────────────────────────────────────────────── */

/** Header payload for the first render; activity is always fetched client-side. */
export type SeededProfile = Omit<UserData, "recentActivity">;

interface ProfileSeed {
  /** Lower-cased username the seed belongs to (guards against stale leaks). */
  username: string;
  profile: SeededProfile;
}

const ProfileSeedContext = createContext<ProfileSeed | null>(null);

export function ProfileSeedProvider({
  username,
  profile,
  children,
}: {
  username: string;
  /** Null keeps today's skeleton-first behaviour (e.g. client-side navigation). */
  profile: SeededProfile | null;
  children: React.ReactNode;
}) {
  const value = useMemo<ProfileSeed | null>(
    () => (profile ? { username: (username || "").toLowerCase(), profile } : null),
    [username, profile],
  );
  return (
    <ProfileSeedContext.Provider value={value}>
      {children}
    </ProfileSeedContext.Provider>
  );
}

/** Seeded header for this profile, or null when the page did not provide one. */
function useSeededProfile(username: string): SeededProfile | null {
  const seed = useContext(ProfileSeedContext);
  if (!seed) return null;
  return seed.username === (username || "").toLowerCase() ? seed.profile : null;
}

/** Seed → state shape: the activity feed starts empty on both paths. */
function seededUserData(seed: SeededProfile): UserData {
  return { ...seed, recentActivity: [] };
}

/**
 * Hydration gate for locale/timezone dependent text.
 *
 * "Member since" / "Last seen" are formatted with the browser's locale and
 * timezone, so the server cannot produce the same string. Now that the header
 * is part of the initial HTML (server seed), these two values would break
 * hydration if rendered on the server — `useSyncExternalStore` gives the
 * server snapshot a `false` during hydration and `true` right after, so they
 * join on the first client paint, exactly like they appeared before seeding.
 */
const subscribeNoop = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export function UserProfile({
  username,
  initialUploads,
}: {
  username: string;
  /** Recent uploads fetched server-side; falls back to the page's seed. */
  initialUploads?: InitialPost[];
}) {
  const { data: session } = useSession();
  // Seeded by the server page: the first server AND client render already show
  // the real header. Without a seed (client navigation) this stays null and the
  // existing skeleton shows until the fetch lands.
  const seededProfile = useSeededProfile(username);
  const [userData, setUserData] = useState<UserData | null>(() =>
    seededProfile ? seededUserData(seededProfile) : null,
  );
  const [notFound, setNotFound] = useState(false);
  const [activityRestricted, setActivityRestricted] = useState(false);
  // Site-wide content-rating filter (device-local). The stored value is only
  // known on the client, so it is applied after mount (`ready`) and the server
  // HTML - including the seeded "Recent posts" grid - stays what it always was.
  const {
    ratings: contentRatings,
    ready: ratingsReady,
    isBlurred: isRatingBlurredFor,
  } = useContentRatingFilter();
  // The activity endpoint historically takes a single level ("show up to
  // this"), so the most permissive selected rating is sent. The authoritative
  // filtering happens client-side below.
  const activityRatingParam = useMemo(() => {
    if (contentRatings.includes("unsafe")) return "unsafe";
    if (contentRatings.includes("sketchy")) return "sketchy";
    return "safe";
  }, [contentRatings]);
  const [allowSearchIndexing, setAllowSearchIndexing] = useState(
    () => seededProfile?.privacy?.allowSearchIndexing !== false,
  );
  const [extendedStats, setExtendedStats] = useState<UserStatsPayload | null>(null);
  const [statsState, setStatsState] = useState<"loading" | "ready" | "unavailable">("loading");

  // "Member since" / "Last seen" are formatted with the browser's locale and
  // timezone — server rendering them would emit different text than the client
  // (German date order, local time) and break hydration. This flips to true on
  // the first client paint, so they join one render later, like before.
  const datesReady = useSyncExternalStore(
    subscribeNoop,
    clientSnapshot,
    serverSnapshot,
  );

  const isOwnProfile = session?.user?.username === username || session?.user?.name === username;

  // Header theme comes from the server page (initial HTML); a broken image URL
  // is remembered so the card can fall back to its plain look.
  const seededTheme = useSeededProfileTheme(username);
  const [brokenHeaderUrl, setBrokenHeaderUrl] = useState<string | null>(null);

  // Recent uploads from the server page. Rendered below (and already while the
  // header is still loading) so crawlers get real `/post/…` links on first paint.
  // The visitor's rating filter is applied on top of that server seed: nothing
  // is removed on the server, so the HTML never depends on device state.
  const seededUploads = useSeededUploads(username);
  const uploadPosts = initialUploads ?? seededUploads;
  const visibleUploads = useMemo(
    () =>
      ratingsReady
        ? uploadPosts.filter((post) =>
            isRatingVisible(post.contentRating, contentRatings),
          )
        : uploadPosts,
    [uploadPosts, contentRatings, ratingsReady],
  );
  const uploadsGrid =
    visibleUploads.length > 0 ? (
      <InitialPostsGrid posts={visibleUploads} />
    ) : null;

  useEffect(() => {
    const fetchUserData = async () => {
      // A failed refresh must never destroy the server-rendered profile: the
      // page already shipped this user's header, stats and uploads. Before,
      // ANY error (a 5xx during a deploy, a 429, a network blip) called
      // setNotFound(true) and the page showed "User not found" - sticky until a
      // reload, and Googlebot would index that. Only a real 404 means "gone".
      const attemptLoad = async (attempt: number): Promise<void> => {
        let response: Response;
        try {
          response = await fetch(`/api/users/${username}`, {
            cache: "no-store",
          });
        } catch (error) {
          console.warn("Error fetching user:", error);
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
            return attemptLoad(attempt + 1);
          }
          return;
        }

        if (response.status === 404) {
          setNotFound(true);
          return;
        }

        if (!response.ok) {
          // Transient server-side problem: keep what we have and try once more.
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
            return attemptLoad(attempt + 1);
          }
          console.warn("User refresh failed:", response.status);
          return;
        }

        const data = await response.json().catch(() => null);
        if (!data) return;

        setUserData({
          username: data.username,
          joinDate: data.createdAt,
          lastLogin: data.lastSeen,
          bio: data.bio || "",
          premium: data.premium || false,
          nicknameStyle: data.nicknameStyle || null,
          avatarFrame: data.avatarFrame || null,
          font: data.font || null,
          profileTheme: data.profileTheme ?? undefined,
          avatar: data.avatar || null,
          stats: {
            uploads: data.stats?.uploads || 0,
            comments: data.stats?.comments || 0,
            favorites: data.stats?.favorites || 0,
            likes: data.stats?.likes || 0,
            dislikes: data.stats?.dislikes || 0,
            tags: data.stats?.tags || 0,
            pools: data.stats?.pools || 0,
          },
          recentActivity: [],
          role: data.role || "user",
          privacy: data.privacy,
        });
        setAllowSearchIndexing(data.privacy?.allowSearchIndexing !== false);
        setNotFound(false);

        // Load activities immediately after loading user data
        fetchActivity();
        // Load extended stats (top tags, weekly uploads)
        fetchStats();
      };

      await attemptLoad(0);
    };

    // Function to load the extended dashboard stats (works anonymously on
    // public profiles, privacy flags are applied server-side).
    const fetchStats = async () => {
      setStatsState("loading");
      try {
        const url = isOwnProfile
          ? "/api/user/stats"
          : `/api/user/stats?username=${encodeURIComponent(username)}`;
        const response = await fetch(url);
        if (!response.ok) {
          // 403 = private profile, 404 = gone; either way the profile keeps
          // working without the extended dashboard instead of faking data.
          setStatsState("unavailable");
          return;
        }
        const data: UserStatsPayload = await response.json();
        setExtendedStats(data);
        setStatsState("ready");
      } catch (error) {
        console.error("Error fetching extended stats:", error);
        setStatsState("unavailable");
      }
    };

    // Function to load activities
    const fetchActivity = async () => {
      try {
        console.log("Fetching activities for user:", username);
        const response = await fetch(
          `/api/users/${username}/activity?rating=${activityRatingParam}`,
        );
        if (!response.ok) {
          console.error("Activity response not OK. Status:", response.status);
          throw new Error("Failed to fetch activity");
        }

        const data = await response.json();
        console.log("Received activities data:", data);
        setActivityRestricted(!!data.visibilityRestricted);
        setUserData((prev) =>
          prev
            ? {
                ...prev,
                recentActivity: data.activities || [],
              }
            : null,
        );
      } catch (error) {
        console.error("Error fetching activity:", error);
      }
    };

    // Wait for the stored rating filter (client-only) so the profile is fetched
    // once, with the visitor's real selection instead of the default.
    if (ratingsReady && username) {
      fetchUserData();
    }
  }, [username, ratingsReady, activityRatingParam]);

  // Recent visitors: record this visit (signed-in only, server-side deduped)
  // and load the public last-8 strip. Failures are silent by design.
  const [recentVisitors, setRecentVisitors] = useState<
    Array<{
      username: string;
      avatar: string | null;
      role: string;
      isPremium: boolean;
      nicknameStyle: UserData["nicknameStyle"];
      avatarFrame: string | null;
      visitedAt: string | null;
    }>
  >([]);
  useEffect(() => {
    if (!username) return;
    // Never show the previous profile's visitors under a new username.
    setRecentVisitors([]);
    let cancelled = false;

    const loadVisitors = async () => {
      try {
        if (session?.user && !isOwnProfile) {
          await fetch(`/api/users/${encodeURIComponent(username)}/visits`, {
            method: "POST",
          }).catch(() => undefined);
        }
        const response = await fetch(
          `/api/users/${encodeURIComponent(username)}/visits`,
        ).catch(() => null);
        if (!response?.ok || cancelled) return;
        const data = await response.json().catch(() => null);
        if (!cancelled && data && Array.isArray(data.visitors)) {
          setRecentVisitors(data.visitors);
        }
      } catch {
        // The visitors strip is decoration; never break the profile.
      }
    };

    void loadVisitors();
    return () => {
      cancelled = true;
    };
  }, [username, session?.user, isOwnProfile]);

  const getRoleBadge = (role: string, premium?: boolean) => (
    <RoleBadge role={role} premium={premium} />
  );

  const filteredActivities = useMemo(() => {
    if (!userData?.recentActivity) return [];
    if (!ratingsReady) return userData.recentActivity;
    return userData.recentActivity.filter((activity) =>
      isRatingVisible(activity.post?.contentRating, contentRatings),
    );
  }, [userData?.recentActivity, contentRatings, ratingsReady]);

  if (notFound) {
    return (
      <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 text-center">
        <h2 className="text-2xl font-[family-name:var(--font-space-grotesk)] text-red-800 dark:text-red-200 mb-2">
          User not found
        </h2>
        <p className="text-red-600 dark:text-red-300">
          The user &quot;{username}&quot; does not exist.
        </p>
      </div>
    );
  }

  if (!userData) {
    return (
      <div className="space-y-6">
        <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800">
          <div className="animate-pulse flex space-x-4">
            <div className="w-24 h-24 bg-gray-200 dark:bg-gray-800 rounded-lg"></div>
            <div className="flex-1 space-y-4">
              <div className="h-4 bg-gray-200 dark:bg-gray-800 rounded w-1/4"></div>
              <div className="space-y-2">
                <div className="h-4 bg-gray-200 dark:bg-gray-800 rounded w-5/6"></div>
                <div className="h-4 bg-gray-200 dark:bg-gray-800 rounded w-3/4"></div>
              </div>
            </div>
          </div>
        </div>
        {/* Server-seeded uploads render even before the client fetch lands. */}
        {uploadsGrid}
      </div>
    );
  }

  const handleSearchIndexingToggle = async (checked: boolean) => {
    setAllowSearchIndexing(checked);
    try {
      await fetch("/api/user", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          privacySettings: { allowSearchIndexing: checked },
        }),
      });
    } catch (error) {
      console.error("Failed to update search indexing setting:", error);
      setAllowSearchIndexing(!checked);
    }
  };

  // Public scope can zero out categories the owner hides; the dashboard has
  // to say "hidden" instead of pretending the user has zero uploads.
  const ext = extendedStats;
  const statsLink = `/user/${encodeURIComponent(userData.username)}/stats`;
  // A private profile filters every counter to 0 in /api/users/[username];
  // the dashboard must say "hidden" instead of pretending it is real zeroes.
  const restricted = userData.privacy?.visibilityRestricted === true;
  const uploadsHidden =
    restricted ||
    (ext?.scope === "public" && ext?.visibility?.showUploads === false);
  const likesHidden =
    restricted ||
    (ext?.scope === "public" && ext?.visibility?.showLikes === false);
  const commentsHidden =
    restricted ||
    (ext?.scope === "public" && ext?.visibility?.showComments === false);

  // Basic tiles come from /api/users/[username] (real, already privacy
  // filtered) so they render even when the extended stats call is pending.
  const glanceTiles = (
    <StatGrid>
      <StatTile
        tone="purple"
        value={userData.stats.uploads.toLocaleString("en-US")}
        label="Uploads"
        hint={uploadsHidden ? "hidden by user" : undefined}
        href={`/posts?uploader=${encodeURIComponent(userData.username)}`}
      />
      <StatTile
        tone="blue"
        value={userData.stats.comments.toLocaleString("en-US")}
        label="Comments"
        hint={commentsHidden ? "hidden by user" : undefined}
        href={`/comments?author=${encodeURIComponent(userData.username)}`}
      />
      <StatTile
        tone="green"
        value={userData.stats.likes.toLocaleString("en-US")}
        label="Likes received"
        hint={likesHidden ? "hidden by user" : undefined}
        href={`/posts?liked_by=${encodeURIComponent(userData.username)}`}
      />
      <StatTile
        tone="red"
        value={userData.stats.dislikes.toLocaleString("en-US")}
        label="Dislikes"
      />
      <StatTile
        tone="pink"
        value={userData.stats.favorites.toLocaleString("en-US")}
        label="Favorites"
        href={`/posts?favorited_by=${encodeURIComponent(userData.username)}`}
      />
      <StatTile
        tone="orange"
        value={userData.stats.tags.toLocaleString("en-US")}
        label="Tags created"
        href={`/tags?creator=${encodeURIComponent(userData.username)}`}
      />
      <StatTile
        tone="cyan"
        value={userData.stats.pools.toLocaleString("en-US")}
        label="Pools"
        href={`/pools?creator=${encodeURIComponent(userData.username)}`}
      />
    </StatGrid>
  );

  // Premium profile header. Only rendered when a stored image exists and
  // actually loads; anything else keeps today's plain card untouched.
  const profileTheme: ProfileTheme = normalizeProfileTheme(
    userData.profileTheme ?? seededTheme ?? DEFAULT_PROFILE_THEME,
  );
  const hasHeaderImage =
    Boolean(profileTheme.headerUrl) && brokenHeaderUrl !== profileTheme.headerUrl;
  const headerText = getHeaderTextClasses(hasHeaderImage);

  return (
    <div className="space-y-6">
      {/* Profile Header */}
      <div
        className={clsx(
          "p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800",
          headerText.card,
        )}
      >
        {/* Decorative image layer, clipped to this card only (never the page). */}
        <ProfileHeaderBackdrop
          theme={profileTheme}
          eager
          onError={() => setBrokenHeaderUrl(profileTheme.headerUrl)}
        />
        <div
          className="relative z-10 flex flex-col sm:flex-row gap-6"
          style={
            hasHeaderImage ? { textShadow: "0 1px 3px rgba(0,0,0,0.55)" } : undefined
          }
        >
          {/* Avatar Section — exact fit for the 128px avatar + 2x3px frame
              (PremiumAvatar renders a fixed 134px box); a smaller container
              lets the avatar + glow bleed into the username. */}
          <div className="w-[134px] flex-shrink-0">
            <PremiumAvatar
              src={userData?.avatar ? getImageUrlWithCacheBuster(userData.avatar) : null}
              alt={`${userData?.username}'s avatar`}
              size={128}
              isPremium={userData?.premium === true || ["premium", "admin", "moderator"].includes(userData?.role || "")}
              frame={userData?.avatarFrame as any}
              className="rounded-lg"
            />
          </div>

          {/* User Info */}
          <div className="flex-grow min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className={clsx("text-2xl font-medium break-words", headerText.heading)}>
                <PremiumUsername
                  username={userData.username}
                  isPremium={userData?.premium === true || ["premium", "admin", "moderator"].includes(userData?.role || "")}
                  nicknameStyle={userData.nicknameStyle as { type: "solid" | "gradient" | "animated"; value: string | string[] } | null}
                  font={(userData as any).font || null}
                />
              </h1>
              {getRoleBadge(userData.role, userData.premium)}
            </div>

            <p className={headerText.body}>
              {userData.bio ||
                (userData.privacy?.visibilityRestricted
                  ? "This profile is private."
                  : "This user hasn't written a bio yet.")}
            </p>

            {/* Member Info */}
            <div className={clsx("flex flex-wrap items-center gap-x-2 gap-y-1 text-sm", headerText.meta)}>
              <span>
                Member since {datesReady ? new Date(userData.joinDate).toLocaleDateString() : ""}
              </span>
              <span aria-hidden="true" className={headerText.metaSeparator}>·</span>
              <span>
                Last seen {datesReady ? new Date(userData.lastLogin).toLocaleString() : ""}
              </span>
            </div>

            {/* Action row — own profile gets account actions,
                foreign profiles get follow controls with real counts.
                Kept in its own row below bio/meta, above the stats. */}
            <div className="pt-1">
              {isOwnProfile ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    href="/account"
                    className="inline-flex items-center justify-center min-w-[120px] px-4 py-1.5 rounded-full text-sm font-medium bg-purple-600 text-white hover:bg-purple-700 transition-colors"
                  >
                    Edit Profile
                  </Link>
                  <Link href="/account/stats" className={clsx("text-sm", headerText.link)}>
                    View detailed stats →
                  </Link>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <FollowButton username={userData.username} />
                  <MessageButton username={userData.username} />
                  {/* Public aggregate stats — anonymous visitors get the same
                      public scope, so the link is not session-gated. */}
                  <Link
                    href={`/user/${encodeURIComponent(userData.username)}/stats`}
                    className={clsx(
                      "inline-flex items-center justify-center gap-1.5 min-w-[120px] px-4 py-1.5 rounded-full text-sm font-medium transition-colors",
                      headerText.outlineButton,
                    )}
                    aria-label={`View statistics of ${userData.username}`}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 3v18h18" />
                      <path d="M18 17V9" />
                      <path d="M13 17V5" />
                      <path d="M8 17v-3" />
                    </svg>
                    Statistics
                  </Link>
                </div>
              )}
            </div>

            {/* Statistics now live in their own dashboard sections below
                (see the numbered sections after the header card). */}
          </div>
        </div>
      </div>

      {/* Recent visitors — compact public strip (last 8, signed-in visits only). */}
      {recentVisitors.length > 0 && (
        <section
          aria-label="Recent visitors"
          className="rounded-2xl border border-zinc-200 bg-white/50 p-4 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
              Recent visitors
            </h3>
            <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Last {recentVisitors.length}
            </span>
          </div>
          <ul className="mt-2.5 flex flex-wrap gap-1.5">
            {recentVisitors.map((visitor) => (
              <li key={visitor.username}>
                <Link
                  href={`/user/${encodeURIComponent(visitor.username)}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white/60 py-0.5 pl-0.5 pr-2 transition-colors hover:border-purple-300 dark:border-zinc-700 dark:bg-zinc-800/60 dark:hover:border-purple-500/40"
                  title={`${visitor.username} — visited ${visitor.visitedAt ? new Date(visitor.visitedAt).toLocaleDateString("en-US") : "recently"}`}
                >
                  <PremiumAvatar
                    src={
                      visitor.avatar
                        ? getImageUrlWithCacheBuster(visitor.avatar)
                        : null
                    }
                    alt=""
                    size={20}
                    isPremium={visitor.isPremium}
                    frame={(visitor.avatarFrame as any) || null}
                  />
                  <PremiumUsername
                    username={visitor.username}
                    isPremium={visitor.isPremium}
                    nicknameStyle={visitor.nicknameStyle as any}
                    className="text-[11px] font-medium"
                  />
                  {visitor.isPremium && (
                    <span className="rounded-full bg-purple-500/15 px-1 py-px text-[8px] font-bold tracking-wide text-purple-700 dark:text-purple-300">
                      PRO
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Statistics dashboard — numbered sections, real aggregates from
          /api/user/stats (public scope + privacy flags for foreign profiles,
          full own scope on your own profile). */}
      {statsState === "loading" && (
        <div className={STATS_CARD_CLASS}>
          <SectionHead
            index={1}
            title="At a glance"
            subtitle="All-time totals for this profile."
          />
          {glanceTiles}
        </div>
      )}

      {statsState === "unavailable" && (
        <div className={STATS_CARD_CLASS}>
          <SectionHead
            index={1}
            title="At a glance"
            subtitle="All-time totals for this profile."
          />
          {glanceTiles}
          <p className="mt-4 text-center text-xs text-gray-500 dark:text-gray-400">
            Extended activity statistics are not available for this profile.
          </p>
        </div>
      )}

      {statsState === "ready" && ext && (
        <div className="space-y-4">
          {/* 01 — At a glance */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={1}
              title="At a glance"
              subtitle="All-time totals for this profile."
              right={
                <Link
                  href={statsLink}
                  className="shrink-0 text-xs text-purple-600 hover:underline dark:text-purple-400"
                >
                  Details →
                </Link>
              }
            />
            {glanceTiles}
          </section>

          {/* 02 — Momentum */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={2}
              title="Momentum"
              subtitle="This week (from Monday) and the current month."
            />
            <StatGrid>
              <StatTile
                tone="purple"
                value={uploadsHidden ? "Hidden" : (ext.postsThisWeek ?? 0).toLocaleString("en-US")}
                label="Uploads this week"
              />
              <StatTile
                tone="purple"
                value={uploadsHidden ? "Hidden" : (ext.postsThisMonth ?? 0).toLocaleString("en-US")}
                label="Uploads this month"
              />
              <StatTile
                tone="orange"
                value={
                  uploadsHidden
                    ? "—"
                    : (ext.avgPostsPerWeek ?? 0).toFixed(1)
                }
                label="Avg uploads / week"
                hint="last 12 weeks"
              />
              <StatTile
                tone="green"
                value={likesHidden ? "Hidden" : (ext.likesThisWeek ?? 0).toLocaleString("en-US")}
                label="Likes this week"
                hint="on this week's uploads"
              />
              <StatTile
                tone="blue"
                value={commentsHidden ? "Hidden" : (ext.commentsThisWeek ?? 0).toLocaleString("en-US")}
                label="Comments this week"
              />
              <StatTile
                tone="orange"
                value={
                  uploadsHidden
                    ? "—"
                    : ext.bestDay
                      ? ext.bestDay.count.toLocaleString("en-US")
                      : "0"
                }
                label="Best day"
                hint={
                  uploadsHidden
                    ? "hidden by user"
                    : ext.bestDay
                      ? formatDay(ext.bestDay.date)
                      : "no uploads yet"
                }
              />
              <StatTile
                tone="zinc"
                value={
                  uploadsHidden ? "—" : (ext.mostActiveWeekday?.name ?? "—")
                }
                label="Most active day"
              />
            </StatGrid>
          </section>

          {/* 03 — Upload activity */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={3}
              title="Upload activity"
              subtitle="Uploads per week, last 12 weeks."
            />
            {uploadsHidden ? (
              <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/60 px-4 py-6 text-center text-sm text-gray-500 dark:border-zinc-700 dark:bg-zinc-900/40 dark:text-gray-400">
                This user keeps their upload activity private.
              </div>
            ) : (
              <UploadBarChart
                series={ext.weeklyUploads ?? []}
                emptyMessage={
                  ext.totalUploads === 0
                    ? "No uploads yet — nothing to chart."
                    : ext.lastUpload
                      ? `No uploads in the last 12 weeks. Last upload ${formatDay(ext.lastUpload)}.`
                      : "No uploads in the last 12 weeks."
                }
              />
            )}
          </section>

          {/* 04 — Top tags */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={4}
              title="Top tags"
              subtitle="Most used tags across all uploads."
            />
            {uploadsHidden ? (
              <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/60 px-4 py-6 text-center text-sm text-gray-500 dark:border-zinc-700 dark:bg-zinc-900/40 dark:text-gray-400">
                Tags are hidden with the uploads.
              </div>
            ) : (
              <TopTagBars tags={ext.topTags ?? []} />
            )}
          </section>

          {/* 05 — Performance + rating mix */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={5}
              title="Performance"
              subtitle="Engagement per upload, upload streak and the rating mix."
            />
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,240px)]">
              <PerformanceBlock
                engagementRate={ext.engagementRate}
                avgInteractionsPerUpload={ext.avgInteractionsPerUpload}
                longestStreak={ext.longestStreak}
                bestWeekday={ext.mostActiveWeekday}
                uploadsHidden={uploadsHidden}
                likesHidden={likesHidden}
                commentsHidden={commentsHidden}
              />
              <div>
                <div className="mb-2 text-[10px] font-medium tracking-wider text-gray-500 uppercase dark:text-gray-400">
                  Rating mix
                </div>
                {uploadsHidden ? (
                  <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/60 px-4 py-6 text-center text-sm text-gray-500 dark:border-zinc-700 dark:bg-zinc-900/40 dark:text-gray-400">
                    Rating mix is hidden with the uploads.
                  </div>
                ) : (
                  <RatingBreakdownBars items={ext.ratingBreakdown ?? []} />
                )}
              </div>
            </div>
          </section>

          {/* 06 — Best postings */}
          <section className={STATS_CARD_CLASS}>
            <SectionHead
              index={6}
              title="Best postings"
              subtitle="Top 6 by engagement score (likes×3 + favorites×2 + comments)."
            />
            {uploadsHidden ? (
              <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50/60 px-4 py-6 text-center text-sm text-gray-500 dark:border-zinc-700 dark:bg-zinc-900/40 dark:text-gray-400">
                Best postings are hidden by this user.
              </div>
            ) : (
              <TopPostCards
                posts={ext.topPosts ?? []}
                likesHidden={likesHidden}
                commentsHidden={commentsHidden}
              />
            )}
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-gray-500 dark:text-gray-400">
            <span>
              {!uploadsHidden && ext.firstUpload
                ? `First upload ${formatDay(ext.firstUpload)} · Last upload ${formatDay(ext.lastUpload)}`
                : "Upload timeline hidden"}
            </span>
            <Link
              href={statsLink}
              className="text-purple-600 hover:underline dark:text-purple-400"
            >
              View full statistics →
            </Link>
          </div>
        </div>
      )}

      {/* Moderation Panel */}
      <UserModerationPanel
        targetUsername={userData.username}
        targetRole={userData.role}
        onUserUpdate={() => {
          // Refresh user data after moderation action
          window.location.reload();
        }}
      />

      {/* Time-boxed pipelines (upload suspension, comment ban, staff rename,
          banner/avatar removal). Renders nothing for non-staff visitors. */}
      <UserModerationTools
        targetUsername={userData.username}
        targetRole={userData.role}
        onChanged={() => {
          // A removed banner/avatar only shows up after the profile re-renders.
          window.location.reload();
        }}
      />

      {/* Recent posts — same card treatment as the other profile sections so
          the grid no longer floats between cards. Server-rendered, so the
          links exist in the first HTML paint; the grid is filtered by the
          visitor's rating selection on the client and can end up empty. */}
      {uploadPosts.length > 0 ? (
        <section
          aria-labelledby="recent-posts-heading"
          className="rounded-2xl border border-zinc-200 bg-white/50 p-4 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50 sm:p-6"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3
              id="recent-posts-heading"
              className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400"
            >
              Recent posts
            </h3>
            <span className="shrink-0 rounded-full border border-zinc-200 bg-white/60 px-2 py-0.5 text-[10px] font-medium tracking-wider text-gray-500 uppercase dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-gray-400">
              {uploadPosts.length}
            </span>
          </div>
          {uploadsGrid ?? (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Nothing matches the current content rating filter. Switch the
              rating to see more.
            </p>
          )}
        </section>
      ) : null}

      {/* Recent Activity — day-grouped timeline of uploads, comments and likes */}
      <section
        aria-labelledby="recent-activity-heading"
        className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3
            id="recent-activity-heading"
            className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400"
          >
            Recent Activity
          </h3>
          {!activityRestricted && filteredActivities.length > 0 && (
            <span className="shrink-0 rounded-full border border-zinc-200 bg-white/60 px-2 py-0.5 text-[10px] font-medium tracking-wider text-gray-500 uppercase dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-gray-400">
              {filteredActivities.length}{" "}
              {filteredActivities.length === 1 ? "event" : "events"}
            </span>
          )}
        </div>

        {activityRestricted ? (
          <div className="mb-3 rounded-lg border border-yellow-300/40 bg-yellow-50/60 dark:bg-yellow-900/10 p-3 text-sm text-yellow-700 dark:text-yellow-300">
            This user&apos;s activity is private.
          </div>
        ) : filteredActivities.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <Clock
              className="h-5 w-5 text-gray-400 dark:text-gray-500"
              aria-hidden="true"
            />
            <p className="max-w-sm text-sm text-gray-500 dark:text-gray-400">
              {userData.recentActivity.length > 0
                ? "Nothing matches the current content rating filter. Switch the rating to see more."
                : "No recent activity yet. Uploads, comments and likes will show up here once there is something to see."}
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {groupActivitiesByDay(filteredActivities).map((group) => (
              <div key={group.key}>
                {/* Day separator */}
                <div className="mb-3 flex items-center gap-3">
                  <span className="text-[10px] font-semibold tracking-wider text-gray-500 uppercase dark:text-gray-400">
                    {group.label}
                  </span>
                  <span
                    className="h-px flex-1 bg-zinc-200 dark:bg-zinc-800"
                    aria-hidden="true"
                  />
                </div>

                {/* Timeline: thin rail with one dot per entry */}
                <div className="relative">
                  <span
                    className="absolute top-2 bottom-2 left-[11px] w-px bg-zinc-200 dark:bg-zinc-800"
                    aria-hidden="true"
                  />
                  <ol className="space-y-3">
                    {group.items.map((activity) => {
                      const kind =
                        ACTIVITY_KIND[activity.type] ?? ACTIVITY_KIND.post;
                      const accent = activityRatingAccent(
                        activity.post?.contentRating,
                      );
                      const postHref =
                        // Comment entries deep-link to the anchor, so the
                        // profile timeline lands on the exact comment instead
                        // of the top of the post page.
                        postCommentPath({
                          postId: activity.post.id || activity.post.numericId,
                          commentId:
                            activity.type === "comment" ? activity.id : null,
                        }) ??
                        `/post/${activity.post.id || activity.post.numericId}`;
                      const postTitle =
                        activity.post.title || "Untitled post";
                      const excerpt =
                        activity.type === "comment"
                          ? plainActivityExcerpt(activity.content)
                          : "";
                      const KindIcon = kind.Icon;
                      // Media whose rating is not (or no longer) part of the
                      // filter stays blurred and is never revealed by hover.
                      const ratingBlurred = isRatingBlurredFor(
                        activity.post?.contentRating,
                      );

                      return (
                        <li key={activity.id} className="relative pl-8">
                          <span
                            className={clsx(
                              "absolute top-5 left-2 h-1.5 w-1.5 rounded-full ring-4 ring-white/80 dark:ring-zinc-950",
                              accent.dot,
                            )}
                            aria-hidden="true"
                          />
                          <article className="rounded-xl border border-zinc-200/80 bg-white/60 p-3 backdrop-blur-sm transition-colors hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-950/30 dark:hover:border-zinc-700">
                            <div className="flex gap-3">
                              {/* Thumbnail with the rating colour accent */}
                              <Link
                                href={postHref}
                                aria-label={`Open ${postTitle}`}
                                className={clsx(
                                  "group relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-zinc-100 ring-2 sm:h-20 sm:w-20 dark:bg-zinc-800",
                                  accent.ring,
                                )}
                              >
                                {activity.post.imageUrl ? (
                                  <Image
                                    src={getImageUrlWithCacheBuster(
                                      activity.post.imageUrl,
                                    )}
                                    alt=""
                                    width={80}
                                    height={80}
                                    sizes="80px"
                                    className={clsx(
                                      "h-full w-full object-cover transition-all duration-200",
                                      activity.post.nsfw &&
                                        !ratingBlurred &&
                                        "blur-md group-hover:blur-none",
                                      ratingBlurred && "blur-md",
                                    )}
                                  />
                                ) : (
                                  <span className="flex h-full w-full items-center justify-center">
                                    <KindIcon
                                      className="h-5 w-5 text-gray-400"
                                      aria-hidden="true"
                                    />
                                  </span>
                                )}
                                {activity.post.type === "video" && (
                                  <span className="absolute right-1 bottom-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/60">
                                    <Play
                                      className="h-2.5 w-2.5 fill-white text-white"
                                      aria-hidden="true"
                                    />
                                  </span>
                                )}
                                {activity.post.type === "gif" && (
                                  <span className="absolute right-1 bottom-1 rounded bg-black/60 px-1 text-[8px] font-bold text-white">
                                    GIF
                                  </span>
                                )}
                                {activity.post.nsfw && (
                                  <span className="absolute inset-0 flex items-center justify-center bg-black/40 transition-opacity group-hover:opacity-0">
                                    <span className="rounded bg-red-500/80 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                      NSFW
                                    </span>
                                  </span>
                                )}
                              </Link>

                              {/* What happened, on which post, when */}
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-semibold tracking-wider text-gray-500 uppercase dark:text-gray-400">
                                  <span className="flex items-center gap-1.5">
                                    <KindIcon
                                      className="h-3 w-3"
                                      aria-hidden="true"
                                    />
                                    {kind.label}
                                  </span>
                                  <span
                                    className="text-gray-300 dark:text-gray-600"
                                    aria-hidden="true"
                                  >
                                    ·
                                  </span>
                                  <time
                                    dateTime={activity.date}
                                    title={formatActivityAbsoluteTime(
                                      activity.date,
                                    )}
                                    className="font-medium tracking-normal text-gray-500 normal-case dark:text-gray-400"
                                  >
                                    {formatActivityRelativeTime(activity.date)}
                                  </time>
                                </div>
                                <Link
                                  href={postHref}
                                  className="mt-1 block truncate text-sm font-medium text-gray-800 transition-colors hover:text-purple-600 dark:text-gray-200 dark:hover:text-purple-400"
                                >
                                  {postTitle}
                                </Link>
                                {excerpt && (
                                  <p className="mt-1 line-clamp-2 text-xs break-words text-gray-600 dark:text-gray-400">
                                    {excerpt}
                                  </p>
                                )}
                              </div>
                            </div>
                          </article>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
