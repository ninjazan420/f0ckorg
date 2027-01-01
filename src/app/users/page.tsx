import { UsersPage } from "./components/UsersPage";
import { UsersList } from "./components/UsersList";
import type { UserListItem } from "./components/UserCard";
import { Footer } from "@/components/Footer";
import { Metadata } from "next";
import { generateMetadata as baseMetadata, getBaseUrl, generateCollectionPageJsonLd } from "../metadata";
import { getUsersListJsonLd } from "@/lib/list-jsonld";
import { JsonLdScript } from "@/components/JsonLdScript";
import { Suspense } from "react";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { followCountExpression } from "@/lib/follow";
import { toPublicHeader } from "@/lib/public-post";

// Static metadata keeps this page ISR/static-cached. Filtered URLs
// (`/users?search=…`, `/users?role=…`) get `X-Robots-Tag: noindex, follow`
// in proxy.ts.
export const metadata: Metadata = baseMetadata({
  title: "Community Members & Uploaders",
  description:
    "Browse f0ck.org community members, uploaders and their public profiles. Discover active creators, uploads, comments and tags on the anonymous imageboard.",
  keywords: [
    "imageboard community",
    "community members",
    "uploaders",
    "user profiles",
    "f0ck.org users",
    "anonymous imageboard",
  ],
  canonicalUrl: "https://f0ck.org/users",
});

// ISR: die ItemList im JSON-LD soll nicht seit dem Deploy einfrieren.
export const revalidate = 3600;

/**
 * Default der Client-Liste (`UserList.tsx`: `limit=20`) — die erste
 * serverseitig gerenderte Seite muss exakt dieselbe Menge enthalten.
 */
const USERS_PAGE_SIZE = 20;

/** Default-Filter der /users-Liste (alle Rollen, Sortierung `most_active`). */
const DEFAULT_ROLES = [
  "member",
  "premium",
  "moderator",
  "admin",
  "banned",
] as const;

const ROLE_MAPPING: Record<(typeof DEFAULT_ROLES)[number], string> = {
  member: "user",
  premium: "premium",
  moderator: "moderator",
  admin: "admin",
  banned: "banned",
};

interface InitialUsers {
  users: UserListItem[];
  totalPages: number;
}

const EMPTY_INITIAL_USERS: InitialUsers = { users: [], totalPages: 0 };

/**
 * Erste Seite der /users-Liste serverseitig.
 *
 * Bewusst dieselbe Query/Sortierung/Projektion wie `GET /api/users` im
 * Default-Zustand (kein Suchbegriff, alle Rollen, `sortBy=most_active`,
 * `timeRange=all`) und dieselbe Privacy-Maskierung für anonyme Betrachter —
 * sonst würde sich die Liste nach dem Client-Fetch sichtbar verändern.
 *
 * Fehler werden geschluckt: ohne Mongo (z. B. `next build`) fällt die Seite
 * auf das bisherige Verhalten zurück, statt den Build zu killen.
 */
async function getInitialUsers(): Promise<InitialUsers> {
  try {
    await dbConnect();

    const query = {
      role: { $in: DEFAULT_ROLES.map((role) => ROLE_MAPPING[role]) },
    };

    const [users, total] = await Promise.all([
      User.aggregate([
        { $match: query },
        {
          $lookup: {
            from: "posts",
            localField: "_id",
            foreignField: "author",
            as: "userPosts",
          },
        },
        {
          $lookup: {
            from: "pools",
            localField: "_id",
            foreignField: "creator",
            as: "userPools",
          },
        },
        {
          $lookup: {
            from: "pools",
            let: { userId: "$_id" },
            pipeline: [
              {
                $match: {
                  $or: [
                    { $expr: { $eq: ["$creator", "$$userId"] } },
                    { contributors: "$$userId" },
                  ],
                },
              },
            ],
            as: "contributorPools",
          },
        },
        {
          $lookup: {
            from: "comments",
            let: { userId: "$_id" },
            pipeline: [
              {
                $match: {
                  $expr: { $eq: ["$author", "$$userId"] },
                  status: "approved",
                },
              },
            ],
            as: "userComments",
          },
        },
        {
          $lookup: {
            from: "tags",
            localField: "_id",
            foreignField: "creator",
            as: "userTags",
          },
        },
        {
          $project: {
            username: 1,
            bio: 1,
            createdAt: 1,
            lastSeen: 1,
            role: 1,
            premium: {
              $or: [
                { $eq: ["$role", "premium"] },
                { $eq: ["$role", "admin"] },
                { $eq: ["$role", "moderator"] },
              ],
            },
            nicknameStyle: "$premium.nicknameStyle",
            avatarFrame: "$premium.avatarFrame",
            font: "$premium.font",
            avatar: 1,
            privacySettings: 1,
            profileTheme: 1,
            followers: followCountExpression("followers"),
            following: followCountExpression("following"),
            stats: {
              uploads: { $size: { $ifNull: ["$userPosts", []] } },
              comments: { $size: { $ifNull: ["$userComments", []] } },
              favorites: { $size: { $ifNull: ["$favorites", []] } },
              likes: { $size: { $ifNull: ["$likes", []] } },
              dislikes: { $size: { $ifNull: ["$dislikes", []] } },
              tags: { $size: { $ifNull: ["$userTags", []] } },
              pools: {
                $add: [
                  { $size: { $ifNull: ["$userPools", []] } },
                  { $size: { $ifNull: ["$contributorPools", []] } },
                ],
              },
            },
          },
        },
        { $sort: { lastSeen: -1 } },
        { $skip: 0 },
        { $limit: USERS_PAGE_SIZE },
      ]).exec(),
      User.countDocuments(query),
    ]);

    // Gleiche Privacy-Maskierung wie in der API für anonyme Betrachter.
    const masked = (users as Array<Record<string, any>>).map((user) => {
      const privacy = {
        isProfilePrivate: false,
        showBio: true,
        showComments: true,
        showLikes: true,
        showDislikes: true,
        showFavorites: true,
        showUploads: true,
        showPools: true,
        ...(user.privacySettings || {}),
      };
      const restricted = !!privacy.isProfilePrivate;
      return {
        ...user,
        bio: restricted || !privacy.showBio ? "" : user.bio,
        followers: restricted ? 0 : user.followers || 0,
        following: restricted ? 0 : user.following || 0,
        stats: {
          uploads: restricted || !privacy.showUploads ? 0 : user.stats?.uploads || 0,
          comments:
            restricted || !privacy.showComments ? 0 : user.stats?.comments || 0,
          favorites:
            restricted || !privacy.showFavorites
              ? 0
              : user.stats?.favorites || 0,
          likes: restricted || !privacy.showLikes ? 0 : user.stats?.likes || 0,
          dislikes:
            restricted || !privacy.showDislikes ? 0 : user.stats?.dislikes || 0,
          tags: restricted ? 0 : user.stats?.tags || 0,
          pools: restricted || !privacy.showPools ? 0 : user.stats?.pools || 0,
        },
        privacy: {
          isProfilePrivate: !!privacy.isProfilePrivate,
          visibilityRestricted: restricted,
        },
        header: toPublicHeader(user, user.premium === true && !restricted),
      };
    });

    // Plain JSON (ObjectId/Date → String), damit die Daten als Client-Props
    // serialisierbar sind. Datums-Labels kommen vom Server, damit SSR-HTML und
    // Hydration exakt denselben Text zeigen (Locale/Zeitzone im Browser weicht
    // sonst vom Server ab).
    const plain = JSON.parse(JSON.stringify(masked)) as UserListItem[];
    const forClient = plain.map((user) => ({
      ...user,
      createdAtLabel: new Date(user.createdAt).toLocaleDateString(),
      lastSeenLabel: new Date(user.lastSeen).toLocaleDateString(),
    }));

    return {
      users: forClient,
      totalPages: Math.ceil(total / USERS_PAGE_SIZE),
    };
  } catch (error) {
    console.warn("Initial users for /users could not be loaded:", error);
    if (process.env.NEXT_PHASE !== "phase-production-build") throw error;
    return EMPTY_INITIAL_USERS;
  }
}

/**
 * Fallback der Suspense-Grenze: dieselben Karten aus derselben Komponente,
 * damit Crawler statt "Loading users..." die echte erste Seite sehen.
 */
function UsersPageFallback({ users }: { users: UserListItem[] }) {
  return (
    <div className="min-h-screen flex flex-col">
      <div className="container mx-auto px-4 flex-grow space-y-6 pb-6">
        <div className="space-y-6">
          <UsersList users={users} />
        </div>
      </div>
      <Footer />
    </div>
  );
}

export default async function Users() {
  const [data, initial] = await Promise.all([
    getUsersListJsonLd(),
    getInitialUsers(),
  ]);
  const jsonLd = generateCollectionPageJsonLd({
    name: `Users | f0ck.org`,
    description: "Browse and discover the community members of f0ck.org",
    url: `${getBaseUrl()}/users`,
    items: data.items,
    numberOfItems: data.numberOfItems,
  });

  return (
    <>
      <JsonLdScript id="json-ld-users" data={jsonLd} />
      <header className="container mx-auto px-4 pt-6">
        <h1 className="font-[family-name:var(--font-space-grotesk)] text-2xl font-semibold text-gray-900 md:text-3xl dark:text-gray-100">
          Community Members &amp; Uploaders
        </h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          Browse f0ck.org community members, uploaders and their public
          profiles. Discover active creators, uploads, comments and tags on
          the anonymous imageboard.
        </p>
      </header>
      <Suspense fallback={<UsersPageFallback users={initial.users} />}>
        <UsersPage
          initialUsers={initial.users}
          initialTotalPages={initial.totalPages || undefined}
        />
      </Suspense>
    </>
  );
}
