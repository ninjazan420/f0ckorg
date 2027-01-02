import { cache } from "react";
import { UserDetails } from "./components/UserDetails";
import {
  ProfileSeedProvider,
  ProfileThemeSeedProvider,
  ProfileUploadsSeedProvider,
  type SeededProfile,
} from "../components/UserProfile";
import { Metadata } from "next";
import { Types } from "mongoose";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import Tag from "@/models/Tag";
import Pool from "@/models/Pool";
import type { InitialPost } from "@/app/posts/components/PostsPage";
import { getCanonicalPostId } from "@/lib/post-id";
import {
  normalizeContentRating,
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
  type ContentRating,
} from "@/lib/content-access";
import { toObjectIdList, userPostScopeMatch } from "@/lib/user-uploads";
import { getBaseUrl, generateProfilePageJsonLd } from "../../metadata";
import { JsonLdScript } from "@/components/JsonLdScript";
import { notFound } from "next/navigation";
import { isEffectivePremium, type PremiumAccessUser } from "@/lib/premium-access";
import { normalizeProfileTheme, type ProfileTheme } from "@/lib/premiumStyles";

type UserRole = "user" | "premium" | "moderator" | "admin" | "banned";

/** Recent uploads seeded into the profile HTML (same grid as `/posts`). */
const INITIAL_UPLOADS_LIMIT = 18;

/**
 * Header counters, computed the same way `/api/users/[username]` computes them
 * (author-OR-uploads scope, approved comments, denormalised arrays) so the
 * seeded HTML shows the numbers the client fetch is about to confirm — no
 * jump from placeholder zeroes to real values.
 */
interface ProfileCounters {
  uploads: number;
  /** Safe posts only - the content that may make a profile indexable. */
  safeUploads: number;
  comments: number;
  favorites: number;
  likes: number;
  dislikes: number;
  tags: number;
  pools: number;
}

const ZERO_COUNTERS: ProfileCounters = {
  uploads: 0,
  safeUploads: 0,
  comments: 0,
  favorites: 0,
  likes: 0,
  dislikes: 0,
  tags: 0,
  pools: 0,
};

interface ProfileUser {
  id: string;
  username: string;
  bio: string;
  avatar: string | null;
  premium: boolean;
  role: UserRole;
  allowSearchIndexing: boolean;
  isProfilePrivate: boolean;
  showBio: boolean;
  showComments: boolean;
  showUploads: boolean;
  showLikes: boolean;
  showDislikes: boolean;
  showFavorites: boolean;
  showPools: boolean;
  /** Header timestamps as ISO strings (serialisable into the RSC payload). */
  createdAt: string;
  lastSeen: string;
  /** Premium decorations; the API exposes these to every viewer. */
  nicknameStyle: { type: string; value: string | string[] } | null;
  avatarFrame: string | null;
  font: string | null;
  /** Upload refs of this user (author-OR-refs scope, see lib/user-uploads). */
  uploadIds: Types.ObjectId[];
  /** Server-side premium entitlement (billing aware), used for the header. */
  premiumAccess: boolean;
  /** Profile banner decoration (free for every account). */
  profileTheme: ProfileTheme | null;
}

async function getUser(username: string): Promise<ProfileUser | null> {
  try {
    await dbConnect();
    const safeUsername = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const user = await User.findOne({
      username: { $regex: new RegExp(`^${safeUsername}$`, "i") },
    }).select(
      "username bio avatar role isPremium premium privacySettings profileTheme uploads createdAt lastSeen",
    );

    if (!user) {
      return null;
    }

    // Same predicate the API routes use, so a lapsed subscription also stops
    // the header from rendering (not just the editor).
    const premiumAccess = isEffectivePremium(user as unknown as PremiumAccessUser);

    // Mongoose hands back a subdocument (own `toJSON`) for stored styles; the
    // seed crosses into a Client Component, so only plain values may pass — and
    // an unset style must be `null`, not `{type: undefined, value: undefined}`.
    const rawNicknameStyle = user.premium?.nicknameStyle as
      | { type?: unknown; value?: unknown }
      | null
      | undefined;
    const nicknameStyle =
      rawNicknameStyle && typeof rawNicknameStyle.type === "string"
        ? {
            type: rawNicknameStyle.type,
            value: rawNicknameStyle.value as string | string[],
          }
        : null;

    return {
      id: String(user._id),
      username: user.username,
      bio: user.bio || "",
      avatar: user.avatar || null,
      premium: premiumAccess,
      role: (!premiumAccess && user.role === "premium"
        ? "user"
        : user.role || "user") as UserRole,
      allowSearchIndexing: user.privacySettings?.allowSearchIndexing !== false,
      isProfilePrivate: user.privacySettings?.isProfilePrivate === true,
      showBio: user.privacySettings?.showBio !== false,
      showComments: user.privacySettings?.showComments !== false,
      showUploads: user.privacySettings?.showUploads !== false,
      showLikes: user.privacySettings?.showLikes !== false,
      showDislikes: user.privacySettings?.showDislikes !== false,
      showFavorites: user.privacySettings?.showFavorites !== false,
      showPools: user.privacySettings?.showPools !== false,
      createdAt: new Date(user.createdAt ?? Date.now()).toISOString(),
      lastSeen: new Date(user.lastSeen ?? user.createdAt ?? Date.now()).toISOString(),
      nicknameStyle: premiumAccess ? nicknameStyle : null,
      avatarFrame: premiumAccess ? user.premium?.avatarFrame || null : null,
      font: premiumAccess ? user.premium?.font || null : null,
      uploadIds: toObjectIdList(user.uploads),
      premiumAccess,
      // Profile banners are free for every account; privacy only gates the
      // compact surfaces (toPublicHeader).
      profileTheme: normalizeProfileTheme(user.profileTheme),
    };
  } catch (error) {
    // A database/network hiccup is NOT "user not found": rethrowing lets Next
    // render a real error page (5xx, retried by crawlers) instead of a 404 that
    // would drop the profile from the index. The genuine "no such user" path
    // returns null above.
    console.error("Error fetching user:", error);
    throw error;
  }
}

/**
 * Real header counters for a public profile. Private profiles are masked to
 * zeroes for everyone but their owner, so their HTML never needs the numbers.
 *
 * Hidden categories are not queried at all (showX false → the API returns 0
 * anyway), which keeps the query cost of a profile proportional to what the
 * page is allowed to publish.
 */
async function getProfileCounters(
  user: ProfileUser,
): Promise<ProfileCounters> {
  if (user.isProfilePrivate) {
    return ZERO_COUNTERS;
  }

  try {
    await dbConnect();
    const userId = new Types.ObjectId(user.id);
    const postScope = userPostScopeMatch(user.id, user.uploadIds);

    const [uploads, safeUploads, comments, tags, pools, listSizes] =
      await Promise.all([
        // Canonical upload scope: author OR uploads-array refs (deduplicated by
        // the $or itself), exactly what the API counts.
        user.showUploads ? Post.countDocuments(postScope) : Promise.resolve(0),
        // Safe posts are the only uploads that may make a profile indexable:
        // sketchy/unsafe media is blurred for anonymous crawlers and kept out
        // of search on the post/tag sitemaps as well.
        user.showUploads
          ? Post.countDocuments({ ...postScope, contentRating: "safe" })
          : Promise.resolve(0),
        user.showComments
          ? Comment.countDocuments({ author: userId, status: "approved" })
          : Promise.resolve(0),
        Tag.countDocuments({ creator: userId }),
        user.showPools
          ? Pool.countDocuments({
              $or: [{ creator: userId }, { contributors: userId }],
            })
          : Promise.resolve(0),
        // Array-backed counters without shipping the arrays themselves.
        User.aggregate<{
          likes: number;
          dislikes: number;
          favorites: number;
          storedUploads: number;
        }>([
          { $match: { _id: userId } },
          {
            $project: {
              _id: 0,
              likes: { $size: { $ifNull: ["$likes", []] } },
              dislikes: { $size: { $ifNull: ["$dislikes", []] } },
              favorites: { $size: { $ifNull: ["$favorites", []] } },
              // Legacy denormalised counter: the same fallback the API uses when
              // neither the author path nor the uploads array resolves a post.
              storedUploads: { $ifNull: ["$stats.uploads", 0] },
            },
          },
        ]),
      ]);

    const sizes = listSizes[0];

    return {
      uploads: uploads || Number(sizes?.storedUploads) || 0,
      safeUploads,
      comments,
      favorites: sizes?.favorites ?? 0,
      likes: sizes?.likes ?? 0,
      dislikes: sizes?.dislikes ?? 0,
      tags,
      pools,
    };
  } catch (error) {
    console.warn(
      `Profile counters failed for "${user.username}":`,
      error,
    );
    return ZERO_COUNTERS;
  }
}

/**
 * Header payload for the initial HTML.
 *
 * Masking mirrors `/api/users/[username]` for a logged-out request: a private
 * profile publishes no bio and no counters, hidden categories stay at zero. The
 * seed ends up in the HTML handed to everyone (crawlers included), so it must
 * never contain anything the anonymous API response would withhold.
 */
function buildProfileSeed(
  user: ProfileUser,
  counters: ProfileCounters,
): SeededProfile {
  const restricted = user.isProfilePrivate;

  return {
    username: user.username,
    joinDate: user.createdAt,
    lastLogin: user.lastSeen,
    bio: restricted || !user.showBio ? "" : user.bio,
    premium: user.premium,
    nicknameStyle: user.nicknameStyle,
    avatarFrame: user.avatarFrame,
    font: user.font,
    avatar: user.avatar,
    stats: {
      uploads: restricted || !user.showUploads ? 0 : counters.uploads,
      comments: restricted || !user.showComments ? 0 : counters.comments,
      favorites: restricted || !user.showFavorites ? 0 : counters.favorites,
      likes: restricted || !user.showLikes ? 0 : counters.likes,
      dislikes: restricted || !user.showDislikes ? 0 : counters.dislikes,
      tags: restricted ? 0 : counters.tags,
      pools: restricted || !user.showPools ? 0 : counters.pools,
    },
    role: user.role,
    privacy: {
      isProfilePrivate: user.isProfilePrivate,
      visibilityRestricted: restricted,
      allowSearchIndexing: user.allowSearchIndexing,
    },
  };
}

/**
 * Is there anything here a crawler can actually read?
 *
 * Google reports "200 but nothing on it" profiles as soft 404s, so a profile is
 * only indexable when it publishes at least one of:
 *   - an upload the crawler may open (rating policy + `showUploads`),
 *   - a non-empty bio (`showBio`),
 *   - an approved comment (`showComments`).
 * Empty shells like `/user/Yolomic` fall through to `index: false, follow: true`.
 */
function hasIndexableContent(
  user: ProfileUser,
  counters: ProfileCounters,
): boolean {
  if (user.isProfilePrivate || !user.allowSearchIndexing) {
    return false;
  }
  if (user.showUploads && counters.safeUploads > 0) {
    return true;
  }
  if (user.showBio && user.bio.trim().length > 0) {
    return true;
  }
  if (user.showComments && counters.comments > 0) {
    return true;
  }
  return false;
}

/**
 * Most recent public uploads of a profile, mapped to the same `InitialPost`
 * shape the server-rendered `/posts` grid uses.
 *
 * Scope is the canonical one from `src/lib/user-uploads.ts` (`author` OR
 * `user.uploads` refs), so the grid shows exactly the posts the stats/activity
 * endpoints count as uploads. Rating policy comes from the caller's
 * `readable` list — the viewer's session/age-cookie entitlement resolved once
 * per request — so restricted posts never leak into the HTML of an anonymous
 * crawler.
 *
 * Failures are swallowed (build-time prerender without Mongo, transient DB
 * errors) and simply yield no server-rendered uploads.
 */
async function getInitialUploads(
  user: ProfileUser,
  readable: readonly ContentRating[],
  viewerAuthenticated: boolean,
): Promise<InitialPost[]> {
  // Private profiles and profiles that hide their uploads stay untouched.
  if (user.isProfilePrivate || !user.showUploads) {
    return [];
  }

  try {
    await dbConnect();

    const postScope = userPostScopeMatch(user.id, user.uploadIds);

    const docs = await Post.find({
      ...postScope,
      contentRating: ratingsQueryFilter(readable),
      isAd: { $ne: true },
    })
      .select({
        id: 1,
        numericId: 1,
        title: 1,
        thumbnailUrl: 1,
        imageUrl: 1,
        contentRating: 1,
        "stats.likes": 1,
        "stats.comments": 1,
        "stats.favorites": 1,
        "meta.isVideo": 1,
        tags: 1,
        _id: 0,
      })
      .sort({ createdAt: -1 })
      .limit(INITIAL_UPLOADS_LIMIT)
      .lean()
      .exec();

    return docs
      .map((post) => {
        const postId = getCanonicalPostId(post);
        if (!postId) return null;

        const rating = normalizeContentRating(post.contentRating);
        const redactMedia = !viewerAuthenticated && rating !== "safe";
        const previewUrl = `/api/preview/${encodeURIComponent(postId)}`;
        const initialPost: InitialPost = {
          id: postId,
          title: post.title?.trim() || `Post #${postId}`,
          thumbnail: redactMedia
            ? previewUrl
            : post.thumbnailUrl || post.imageUrl || "",
          imageUrl: redactMedia ? previewUrl : post.imageUrl || "",
          contentRating: rating,
          likes: post.stats?.likes ?? 0,
          comments: post.stats?.comments ?? 0,
          favorites: post.stats?.favorites ?? 0,
          mediaType: post.meta?.isVideo ? "video" : "image",
          tags: Array.isArray(post.tags) ? post.tags.filter(Boolean) : [],
        };
        return initialPost;
      })
      .filter((post): post is InitialPost => post !== null);
  } catch (error) {
    console.warn(
      `Server-side upload prefetch failed for profile "${user.username}":`,
      error,
    );
    return [];
  }
}

interface ProfileView {
  user: ProfileUser;
  /** Header payload mounted into the initial HTML. */
  seed: SeededProfile;
  /** Recent uploads for the SSR grid. */
  uploads: InitialPost[];
  /** Single indexability decision shared by metadata, JSON-LD and the page. */
  indexable: boolean;
}

/**
 * Everything one profile request needs, resolved once: `generateMetadata` and
 * the page render share this result, so the robots decision, the JSON-LD and
 * the HTML always agree (see the same pattern in `tag/[name]/page.tsx`).
 */
const getProfileView = cache(
  async (username: string): Promise<ProfileView | null> => {
    const user = await getUser(username);

    if (!user) {
      return null;
    }

    // One rating-policy resolution for the whole request: the SSR grid and the
    // indexability decision must never disagree.
    const access = await resolveContentAccess();
    const readable = readableRatings(access);

    const [uploads, counters] = await Promise.all([
      getInitialUploads(user, readable, access.authenticated),
      getProfileCounters(user),
    ]);

    return {
      user,
      seed: buildProfileSeed(user, counters),
      uploads,
      indexable: hasIndexableContent(user, counters),
    };
  },
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const view = await getProfileView(username);

  if (!view) {
    return {
      title: { absolute: `User not found | f0ck.org` },
      description: `This user profile does not exist on f0ck.org`,
      robots: { index: false, follow: false },
    };
  }

  const user = view.user;

  const formattedUsername =
    user.username.charAt(0).toUpperCase() + user.username.slice(1);

  // Definiere den Role-Text basierend auf der Rolle des Benutzers
  let roleText = "";

  switch (user.role) {
    case "admin":
      roleText = "Admin of f0ck.org";
      break;
    case "moderator":
      roleText = "Moderator of f0ck.org";
      break;
    case "premium":
      roleText = "Premium user of f0ck.org";
      break;
    case "banned":
      roleText = "Banned user of f0ck.org";
      break;
    default:
      roleText = "User of f0ck.org";
  }

  // Format: "Username - Role of f0ck.org | f0ck.org"
  const title = `${formattedUsername} - ${roleText}`;

  // Bio only enters metadata when the profile actually publishes it — a hidden
  // or private bio must not leak through <meta description> / OpenGraph.
  const visibleBio =
    user.isProfilePrivate || !user.showBio ? "" : user.bio.trim();

  // Verwende die Bio als Beschreibung, wenn vorhanden, sonst eine Standard-Beschreibung
  const description = visibleBio
    ? `${formattedUsername}'s profile: ${visibleBio}`
    : `Check out ${formattedUsername}'s profile on f0ck.org`;

  // Default Avatar, falls der Benutzer keinen hat
  const defaultAvatarUrl = `${process.env.NEXT_PUBLIC_BASE_URL || "https://f0ck.org"}/api/user/default-avatar?username=${encodeURIComponent(user.username)}`;

  // Verwende das tatsächliche Avatarbild oder die Fallback-URL
  const avatarUrl = user.avatar || defaultAvatarUrl;
  const canonicalUrl = `${process.env.NEXT_PUBLIC_BASE_URL || "https://f0ck.org"}/user/${encodeURIComponent(user.username)}`;

  return {
    title,
    description,
    // Unverändert: private Profile und "nicht indexieren" bleiben draußen.
    // Alles andere ist nur indexierbar, wenn die Seite wirklich Inhalt hat
    // (Upload, sichtbare Bio oder sichtbarer freigegebener Kommentar). Leere
    // Hüllen wie /user/Yolomic sind damit "noindex, follow" statt des
    // Soft-404, den Google für eine 200-Seite ohne Inhalt meldet.
    robots:
      !user.isProfilePrivate && user.allowSearchIndexing
        ? view.indexable
          ? { index: true, follow: true }
          : { index: false, follow: true }
        : { index: false, follow: false },
    alternates: {
      canonical: canonicalUrl,
      types: {
        "application/rss+xml": `${canonicalUrl}/rss.xml`,
      },
    },
    openGraph: {
      title,
      description,
      type: "profile",
      url: canonicalUrl,
      images: [
        {
          url: avatarUrl,
          width: 500,
          height: 500,
          alt: `${formattedUsername}'s profile picture`,
        },
      ],
      siteName: "f0ck.org",
      firstName: user.username,
      lastName: "",
      username: user.username,
    },
    twitter: {
      card: "summary",
      title,
      description,
      images: [avatarUrl],
      creator: "@f0ck_org",
    },
  };
}

export default async function UserPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  const view = await getProfileView(username);

  if (!view) {
    notFound();
  }

  const user = view.user;

  // ProfilePage/Person nur wenn das Profil indexierbar ist: eine noindex-Seite
  // darf keine Person-/Profil-Entität behaupten.
  let jsonLd: Record<string, unknown> | null = null;
  if (view.indexable) {
    jsonLd = generateProfilePageJsonLd({
      username: user.username,
      url: `${getBaseUrl()}/user/${encodeURIComponent(user.username)}`,
      image: user.avatar,
      description: user.showBio && user.bio ? user.bio : undefined,
    });
  }

  return (
    <>
      <JsonLdScript id="json-ld-profile" data={jsonLd} />
      {/* Preload the header image referenced in the initial payload so the card
          paints with its background instead of flashing a plain card. */}
      {user.profileTheme?.headerUrl ? (
        <link rel="preload" as="image" href={user.profileTheme.headerUrl} />
      ) : null}
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <ProfileSeedProvider username={user.username} profile={view.seed}>
        <ProfileThemeSeedProvider
          username={user.username}
          theme={user.profileTheme ?? normalizeProfileTheme(null)}
        >
          <ProfileUploadsSeedProvider
            username={user.username}
            uploads={view.uploads}
          >
            <UserDetails username={username} />
          </ProfileUploadsSeedProvider>
        </ProfileThemeSeedProvider>
      </ProfileSeedProvider>
    </>
  );
}
