import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { followCountExpression } from "@/lib/follow";
import { effectivePremium, toPublicHeader } from "@/lib/public-post";

interface UserQuery {
  $and?: Array<Record<string, unknown>>; // Statt any einen spezifischeren Typ verwenden
  $or?: Array<Record<string, unknown>>; // Statt any einen spezifischeren Typ verwenden
}

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Optimierte Query-Building
const buildQuery = (
  search: string,
  roles: string[],
  isPremium: string | null,
  timeRange: string | null,
): UserQuery => {
  const query: UserQuery = { $and: [] };

  if (search) {
    const safeSearch = escapeRegex(search);
    query.$and!.push({
      $or: [
        { username: { $regex: new RegExp(safeSearch, "i") } },
        { bio: { $regex: new RegExp(safeSearch, "i") } },
      ],
    });
  }

  const roleMapping = {
    member: "user",
    premium: "premium",
    moderator: "moderator",
    admin: "admin",
    banned: "banned",
  };

  if (roles.length > 0) {
    query.$and!.push({
      $or: roles.map((role) => ({
        role: roleMapping[role as keyof typeof roleMapping],
      })),
    });
  }

  if (isPremium) {
    query.$and!.push({
      role: isPremium === "true" ? "premium" : { $ne: "premium" },
    });
  }

  // Filter by registration period (createdAt)
  if (timeRange && timeRange !== "all") {
    const now = new Date();
    const startDate = new Date();

    switch (timeRange) {
      case "day":
        startDate.setDate(now.getDate() - 1); // Last 24 hours
        break;
      case "week":
        startDate.setDate(now.getDate() - 7); // Last 7 days
        break;
      case "month":
        startDate.setMonth(now.getMonth() - 1); // Last 30 days
        break;
      case "year":
        startDate.setFullYear(now.getFullYear() - 1); // Last year
        break;
    }

    query.$and!.push({ createdAt: { $gte: startDate } });
  }

  return query.$and!.length ? query : {};
};

export async function GET(request: Request) {
  try {
    // Public listing route: throttle anonymous enumeration/scraping.
    const throttle = rateLimitLegacy(
      `fetch_users_${getClientIp(request)}`,
      60,
      60,
    );
    if (throttle) return throttle;

    const session = await getServerSession(authOptions);
    await dbConnect();

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
    const pageSize = Math.min(50, parseInt(searchParams.get("limit") || "20"));
    const search = searchParams.get("search") || "";
    const sortBy = searchParams.get("sortBy") || "lastSeen";
    const roles = searchParams.get("roles")?.split(",") || [];
    const isPremium = searchParams.get("isPremium");
    const timeRange = searchParams.get("timeRange") || "all";

    const query = buildQuery(search, roles, isPremium, timeRange);

    // Sortierung bestimmen
    let sort = {};
    switch (sortBy) {
      case "newest":
        sort = { createdAt: -1 };
        break;
      case "most_active":
        sort = { lastSeen: -1 };
        break;
      case "most_posts":
        sort = { "stats.uploads": -1 };
        break;
      case "most_likes":
        sort = { "stats.likes": -1 };
        break;
      default:
        sort = { lastSeen: -1 };
    }

    const skip = (page - 1) * pageSize;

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
            premiumIsActive: "$premium.isActive",
            premiumEndDate: "$premium.endDate",
            nicknameStyle: "$premium.nicknameStyle",
            avatarFrame: "$premium.avatarFrame",
            font: "$premium.font",
            avatar: 1,
            privacySettings: 1,
            profileTheme: 1,
            // Live follow counts in the same aggregation (no N+1): unique
            // ids, self-follows excluded. Masked below like every other stat.
            followers: followCountExpression("followers"),
            following: followCountExpression("following"),
            stats: {
              uploads: { $size: { $ifNull: ["$userPosts", []] } },
              comments: { $size: { $ifNull: ["$userComments", []] } },
              favorites: { $size: { $ifNull: ["$favorites", []] } },
              likes: { $size: { $ifNull: ["$likes", []] } },
              dislikes: { $size: { $ifNull: ["$dislikes", []] } },
              tags:           { $size: { $ifNull: ["$userTags", []] } },
            pools: {
              $add: [
                { $size: { $ifNull: ["$userPools", []] } },
                { $size: { $ifNull: ["$contributorPools", []] } },
              ],
            },
            },
          },
        },
        { $sort: sort },
        { $skip: skip },
        { $limit: pageSize },
      ]),
      User.countDocuments(query),
    ]);

    const filteredUsers = users.map((user: any) => {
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
      const isOwn =
        !!session?.user &&
        session.user.username?.toLowerCase() === user.username?.toLowerCase();
      const isMod =
        !!session?.user?.role &&
        ["admin", "moderator"].includes(session.user.role);
      const restricted = !!privacy.isProfilePrivate && !isOwn && !isMod;
      const isPremium = effectivePremium(user.role, {
        isActive: user.premiumIsActive,
        endDate: user.premiumEndDate,
      });
      const { premiumIsActive, premiumEndDate, ...publicUser } = user;
      void premiumIsActive;
      void premiumEndDate;
      return {
        ...publicUser,
        premium: isPremium,
        bio: restricted || !privacy.showBio ? "" : user.bio,
        followers: restricted ? 0 : user.followers || 0,
        following: restricted ? 0 : user.following || 0,
        stats: {
          uploads:
            restricted || !privacy.showUploads ? 0 : user.stats?.uploads || 0,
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
          pools:
            restricted || !privacy.showPools ? 0 : user.stats?.pools || 0,
        },
        privacy: {
          isProfilePrivate: !!privacy.isProfilePrivate,
          visibilityRestricted: restricted,
        },
        // Profile banner for the card; free for every account, hidden for
        // private profiles and when the owner turned `showProfileHeader` off.
        header: restricted ? null : toPublicHeader(publicUser),
      };
    });

    return NextResponse.json({
      users: filteredUsers,
      pagination: {
        total,
        pages: Math.ceil(total / pageSize),
        page,
        limit: pageSize,
      },
    });
  } catch (error) {
    console.error("Error fetching users:", error);
    return NextResponse.json({ error: "An error occurred" }, { status: 500 });
  }
}
