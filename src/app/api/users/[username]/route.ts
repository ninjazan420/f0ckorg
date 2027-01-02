import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import { effectivePremium } from "@/lib/public-post";
import { normalizeProfileTheme } from "@/lib/premiumStyles";
import User from "@/models/User";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const DEFAULT_PRIVACY_SETTINGS = {
  isProfilePrivate: false,
  showBio: true,
  showComments: true,
  showLikes: true,
  showDislikes: true,
  showFavorites: true,
  showUploads: true,
  showPools: true,
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  try {
    const { username } = await params;
    await dbConnect();

    // Verwende eine Aggregation, um die Statistiken korrekt zu berechnen
    // Case-insensitive Suche nach dem Benutzernamen
    const users = await User.aggregate([
      {
        $match: {
          username: { $regex: new RegExp(`^${escapeRegex(username)}$`, "i") },
        },
      },
      {
        $lookup: {
          from: "posts",
          localField: "_id",
          foreignField: "author",
          as: "userPosts",
        },
      },
      {
        // Zweiter Post-Pfad: das `uploads`-Array des Users. Enthält auch
        // Posts, deren `author` woanders zeigt (LIVE: 180 author-Posts vs.
        // 181 uploads-Refs). Dedup passiert über die _id-Union unten, ein
        // Post zählt also nie doppelt; ein gelöschter Post matcht gar nicht.
        $lookup: {
          from: "posts",
          let: { uploadIds: { $ifNull: ["$uploads", []] } },
          pipeline: [
            {
              $match: {
                $expr: { $in: ["$_id", { $ifNull: ["$$uploadIds", []] }] },
              },
            },
          ],
          as: "uploadPosts",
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
          as: "userPools",
        },
      },
      {
        $project: {
          username: 1,
          email: 1,
          bio: 1,
          createdAt: 1,
          lastSeen: 1,
          role: 1,
          isPremium: { $or: [{ $eq: ["$role", "premium"] }, { $eq: ["$role", "admin"] }, { $eq: ["$role", "moderator"] }] },
          avatar: 1,
          nicknameStyle: "$premium.nicknameStyle",
          avatarFrame: "$premium.avatarFrame",
          font: "$premium.font",
          privacySettings: {
            $ifNull: ["$privacySettings", DEFAULT_PRIVACY_SETTINGS],
          },
          profileTheme: 1,
          stats: {
            // Union beider Post-Pfade, dedupliziert über _id-Strings
            // ($setUnion auf gemappten _id-Werten — dokumentweise
            // $setUnion wäre von Feldreihenfolge abhängig, _id nicht).
            uploads: {
              $size: {
                $setUnion: [
                  {
                    $map: {
                      input: { $ifNull: ["$userPosts", []] },
                      in: { $toString: "$$this._id" },
                    },
                  },
                  {
                    $map: {
                      input: { $ifNull: ["$uploadPosts", []] },
                      in: { $toString: "$$this._id" },
                    },
                  },
                ],
              },
            },
            comments: { $size: { $ifNull: ["$userComments", []] } },
            favorites: { $size: { $ifNull: ["$favorites", []] } },
            likes: { $size: { $ifNull: ["$likes", []] } },
            dislikes: { $size: { $ifNull: ["$dislikes", []] } },
            tags: { $size: { $ifNull: ["$userTags", []] } },
            pools: { $size: { $ifNull: ["$userPools", []] } },
          },
          // Das gespeicherte (veraltete) stats-Dokument dient NUR als
          // Fallback, wenn die _id-Union leer ist — siehe JS unten.
          storedStats: "$stats",
          followersCount: { $size: { $ifNull: ["$followers", []] } },
          followingCount: { $size: { $ifNull: ["$following", []] } },
        },
      },
    ]);

    if (!users || users.length === 0) {
      return NextResponse.json(
        { error: "Benutzer nicht gefunden" },
        { status: 404 },
      );
    }

    const user = users[0];
    const privacySettings = user.privacySettings || DEFAULT_PRIVACY_SETTINGS;

    // Uploads = Größe der deduplizierten _id-Union (author-Pfad ∪ uploads-
    // Array-Pfad). Nur wenn BEIDE leer sind, fällt der Wert auf das
    // gespeicherte `stats.uploads` zurück (Legacy-User ohne auflösbare Posts).
    const uploadsCount =
      user.stats?.uploads || user.storedStats?.uploads || 0;

    // Hole die aktuelle Session
    const session = await getServerSession(authOptions);
    const isOwnProfile =
      !!session?.user &&
      session.user.username?.toLowerCase() === user.username.toLowerCase();
    const canModerateView =
      !!session?.user?.role &&
      ["admin", "moderator"].includes(session.user.role);
    const canBypassPrivacy = isOwnProfile || canModerateView;
    const isPrivacyRestricted =
      !!privacySettings.isProfilePrivate && !canBypassPrivacy;

    // Update lastSeen nur, wenn der Benutzer sein eigenes Profil aufruft
    if (isOwnProfile) {
      await User.findByIdAndUpdate(user._id, { lastSeen: new Date() });
    }

    // Whether the viewer follows this profile (false when logged out)
    let isFollowing = false;
    if (session?.user?.id && !isOwnProfile) {
      const hit = await User.exists({
        _id: user._id,
        followers: session.user.id,
      });
      isFollowing = !!hit;
    }

    const filteredStats = {
      uploads:
        isPrivacyRestricted || !privacySettings.showUploads
          ? 0
          : uploadsCount,
      comments:
        isPrivacyRestricted || !privacySettings.showComments
          ? 0
          : user.stats?.comments || 0,
      favorites:
        isPrivacyRestricted || !privacySettings.showFavorites
          ? 0
          : user.stats?.favorites || 0,
      likes:
        isPrivacyRestricted || !privacySettings.showLikes
          ? 0
          : user.stats?.likes || 0,
      dislikes:
        isPrivacyRestricted || !privacySettings.showDislikes
          ? 0
          : user.stats?.dislikes || 0,
      tags: isPrivacyRestricted ? 0 : user.stats?.tags || 0,
      pools:
        isPrivacyRestricted || !privacySettings.showPools
          ? 0
          : user.stats?.pools || 0,
    };

    return NextResponse.json({
      username: user.username,
      bio:
        isPrivacyRestricted || !privacySettings.showBio ? "" : user.bio || "",
      createdAt: user.createdAt,
      lastSeen: user.lastSeen,
      role: user.role,
      // Never the raw subdocument: customerId, subscriptionId and invoices
      // stay server-side. The UI only needs the effective boolean.
      premium: effectivePremium(user.role, user.premium),
      avatar: user.avatar,
      nicknameStyle: user.nicknameStyle || null,
      avatarFrame: user.avatarFrame || null,
      font: user.font || null,
      profileTheme: isPrivacyRestricted
        ? null
        : normalizeProfileTheme(user.profileTheme),
      stats: filteredStats,
      followersCount: user.followersCount || 0,
      followingCount: user.followingCount || 0,
      isFollowing,
      isOwnProfile,
      privacy: {
        isProfilePrivate: !!privacySettings.isProfilePrivate,
        visibilityRestricted: isPrivacyRestricted,
      },
      isModerator: user.role === "moderator",
      isAdmin: user.role === "admin",
    });
  } catch (error) {
    console.error("User fetch error:", error);
    return NextResponse.json({ error: "An error occurred" }, { status: 500 });
  }
}
