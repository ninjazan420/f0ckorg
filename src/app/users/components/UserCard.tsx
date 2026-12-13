import Link from "next/link";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { PremiumAvatar } from "@/components/PremiumAvatar";
import { PremiumUsername } from "@/components/PremiumUsername";
import { RoleBadge } from "@/components/RoleBadge";
import { ProfileHeaderBackdrop } from "@/app/account/components/ProfileHeaderBackdrop";
import { getHeaderTextClasses } from "@/lib/premiumStyles";
import type { PublicProfileHeader } from "@/lib/public-post";

/**
 * Ein einzelner Benutzer-Eintrag der /users-Liste.
 *
 * Bewusst rein präsentational (keine Hooks, kein State, kein Fetch): dieselbe
 * Komponente rendert sowohl die erste Seite serverseitig (page.tsx) als auch
 * die Client-Liste (UserList.tsx). Dadurch ist das Markup der SSR-Antwort und
 * der hydrierten Liste per Konstruktion identisch — kein visueller Unterschied.
 */
export interface UserListItem {
  username: string;
  bio: string;
  createdAt: string;
  lastSeen: string;
  premium?: boolean;
  role: "user" | "premium" | "moderator" | "admin" | "banned";
  nicknameStyle?: {
    type: string;
    value: string | string[];
  } | null;
  avatarFrame?: string | null;
  stats: {
    uploads?: number;
    comments?: number;
    favorites?: number;
    likes?: number;
    dislikes?: number;
    tags?: number;
  };
  /** Live follow counts (masked to 0 for restricted profiles). */
  followers?: number;
  following?: number;
  avatar?: string | null;
  privacy?: {
    isProfilePrivate: boolean;
    visibilityRestricted: boolean;
  };
  /** Premium banner; already privacy- and premium-checked server-side. */
  header?: PublicProfileHeader | null;
  id?: string;
  _id?: string;
  /**
   * Serverseitig vorformatierte Datums-Angaben (nur erste SSR-Seite).
   * Verhindert einen Hydration-Mismatch, weil `toLocaleDateString()` auf
   * Server und Browser unterschiedliche Locales/Zeitzonen nutzen kann.
   */
  createdAtLabel?: string;
  lastSeenLabel?: string;
}

export interface UserCardProps {
  user: UserListItem;
  isAdmin?: boolean;
  selected?: boolean;
  onToggleSelect?: (username: string) => void;
}

export function UserCard({
  user,
  isAdmin = false,
  selected = false,
  onToggleSelect,
}: UserCardProps) {
  // Banner + text treatment come from the same helpers as the real profile, so
  // the card can never drift from `/user/<name>`.
  const header = user.header ?? null;
  const headerTheme = header
    ? {
        headerUrl: header.url,
        headerOverlay: header.overlay,
        headerOpacity: header.opacity,
        headerPosition: header.position,
        headerBlur: header.blur,
      }
    : null;
  const headerText = getHeaderTextClasses(Boolean(headerTheme));

  return (
    <div className="overflow-hidden rounded-2xl bg-white dark:bg-gray-800 shadow-xs hover:shadow-sm transition-shadow">
      {/* Identity block — the only place the banner sits. */}
      <div className={`relative p-3.5 ${headerTheme ? "min-h-[92px]" : ""}`.trim()}>
        {headerTheme ? <ProfileHeaderBackdrop theme={headerTheme} /> : null}
        <div
          className="relative z-10 flex items-start gap-3"
          style={headerTheme ? { textShadow: "0 1px 3px rgba(0,0,0,0.55)" } : undefined}
        >
          {isAdmin && (
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect?.(user.username)}
              className="mt-2 h-4 w-4 shrink-0 rounded border-gray-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
            />
          )}
          {/* Avatar - Mit Link auf Benutzerprofil */}
          <Link href={`/user/${user.username}`} className="flex-shrink-0">
            <PremiumAvatar
              src={user.avatar ? getImageUrlWithCacheBuster(user.avatar) : null}
              alt={`${user.username}'s avatar`}
              size={64}
              isPremium={user.premium}
              frame={user.avatarFrame as any}
            />
          </Link>
          <div className="flex-grow min-w-0">
            <div className="flex items-center gap-2">
              {/* Benutzername - Mit Link auf Benutzerprofil */}
              <Link href={`/user/${user.username}`}>
                <h3 className={`font-medium hover:underline ${headerText.heading}`.trim()}>
                  <PremiumUsername
                    username={user.username}
                    isPremium={user.premium}
                    nicknameStyle={
                      user.nicknameStyle as {
                        type: "solid" | "gradient" | "animated";
                        value: string | string[];
                      } | null
                    }
                  />
                </h3>
              </Link>
              <RoleBadge role={user.role} premium={user.premium} />
              {isAdmin && (
                <Link
                  href={`/user/${user.username}#moderation`}
                  title={`Manage ${user.username}'s role`}
                  className="text-[10px] font-medium text-purple-600 dark:text-purple-400 hover:underline"
                >
                  Manage
                </Link>
              )}
            </div>

            <p
              className={`text-sm line-clamp-2 mt-0.5 ${headerText.body}`.trim()}
            >
              {user.bio ||
                (user.privacy?.visibilityRestricted
                  ? "This profile is private."
                  : "No bio yet.")}
            </p>

            {/* Registration + last seen belong to the banner area; the stats
                below the divider stay free-standing. */}
            <div
              className={`mt-1 flex flex-wrap items-center gap-x-2 text-[11px] ${headerText.meta}`.trim()}
            >
              <span>
                Member since:{" "}
                {user.createdAtLabel ?? new Date(user.createdAt).toLocaleDateString()}
              </span>
              <span aria-hidden="true" className="opacity-60">·</span>
              <span>
                Last seen:{" "}
                {user.lastSeenLabel ?? new Date(user.lastSeen).toLocaleDateString()}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Stats — always on the card background, below the divider. */}
      <div className="border-t border-zinc-200/70 dark:border-zinc-700/60 px-3.5 pb-3 pt-2">
        {/* Follow counts - same privacy rule as the other statistics. */}
        <div className="flex items-center gap-3 text-[11px] text-gray-400">
          {user.privacy?.visibilityRestricted ? (
            <span>Follow statistics are private.</span>
          ) : (
            <>
              <span>
                <span className="font-bold text-purple-600 dark:text-purple-400">
                  {user.followers || 0}
                </span>{" "}
                followers
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <span className="font-bold text-gray-600 dark:text-gray-300">
                  {user.following || 0}
                </span>{" "}
                following
              </span>
            </>
          )}
        </div>

        {/* Statistics - same colors as /account */}
        <div className="mt-1.5 grid grid-cols-5 gap-2 text-xs">
          {user.privacy?.visibilityRestricted ? (
            <div className="col-span-5 text-xs text-gray-400">
              Statistics are private.
            </div>
          ) : (
            <>
              <Link
                href={`/posts?uploader=${user.username}`}
                className="hover:text-purple-600 dark:hover:text-purple-400"
              >
                <span className="block text-gray-400">uploads</span>
                <span className="font-bold text-purple-600 dark:text-purple-400">
                  {user.stats?.uploads || 0}
                </span>
              </Link>
              <Link
                href={`/comments?author=${user.username}`}
                className="hover:text-blue-600 dark:hover:text-blue-400"
              >
                <span className="block text-gray-400">comments</span>
                <span className="font-bold text-blue-600 dark:text-blue-400">
                  {user.stats?.comments || 0}
                </span>
              </Link>
              <Link
                href={`/posts?liked_by=${user.username}`}
                className="hover:text-green-600 dark:hover:text-green-400"
              >
                <span className="block text-gray-400">likes</span>
                <span className="font-bold text-green-600 dark:text-green-400">
                  {user.stats?.likes || 0}
                </span>
              </Link>
              <Link
                href={`/posts?favorited_by=${user.username}`}
                className="hover:text-pink-600 dark:hover:text-pink-400"
              >
                <span className="block text-gray-400">favorites</span>
                <span className="font-bold text-pink-600 dark:text-pink-400">
                  {user.stats?.favorites || 0}
                </span>
              </Link>
              <Link
                href={`/tags?creator=${user.username}`}
                className="hover:text-orange-600 dark:hover:text-orange-400"
              >
                <span className="block text-gray-400">tags</span>
                <span className="font-bold text-orange-600 dark:text-orange-400">
                  {user.stats?.tags || 0}
                </span>
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
