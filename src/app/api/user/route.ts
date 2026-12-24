import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import User from "@/models/User";
import dbConnect from "@/lib/db/mongodb";
import { Types } from "mongoose";
import mongoose from "mongoose";
import { revalidatePath } from "next/cache";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  sanitizeNotificationSettings,
} from "@/lib/notificationSettings";
import { readOwnRestrictions } from "@/lib/user-restrictions";
import { isEffectivePremium } from "@/lib/premium-access";

const DEFAULT_PRIVACY_SETTINGS = {
  isProfilePrivate: false,
  showBio: true,
  showComments: true,
  showLikes: true,
  showDislikes: true,
  showFavorites: true,
  showUploads: true,
  showProfileHeader: true,
  showVisitors: true,
  invisibleBrowsing: false,
};

export const DEFAULT_DISPLAY_SETTINGS = {
  blurNsfw: true,
  autoplayGifs: true,
  autoplayVideos: true,
  muteAutoplay: true,
};

export async function GET() {
  try {
    // Session authentication
    const session = await getServerSession(authOptions);

    if (!session || !session.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    // Use aggregation to get accurate statistics like in /api/users/[username]
    const users = await User.aggregate([
      {
        $match: { _id: new Types.ObjectId(session.user.id) },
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
        // Posts that live only in the user's uploads array (older uploads
        // where author and the array diverged) — union-deduped below so the
        // account card matches the profile stats.
        $lookup: {
          from: "posts",
          let: { uploadIds: { $ifNull: ["$uploads", []] } },
          pipeline: [
            {
              $match: {
                $expr: { $in: ["$_id", "$$uploadIds"] },
              },
            },
          ],
          as: "userUploadArrayPosts",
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
                $expr: { $eq: ["$creator", "$$userId"] },
              },
            },
          ],
          as: "userPools",
        },
      },
      {
        $addFields: {
          stats: {
            uploads: {
              $size: {
                $setUnion: [
                  { $map: { input: "$userPosts", as: "p", in: { $toString: "$$p._id" } } },
                  { $map: { input: "$userUploadArrayPosts", as: "p", in: { $toString: "$$p._id" } } },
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
        },
      },
      {
        $project: {
          password: 0,
          pushSubscriptions: 0, // capability URLs - never leave the server
        },
      },
    ]);

    if (!users || users.length === 0) {
      console.error("User not found with ID:", session.user.id);
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const user = users[0];

    // Fallback if stats are missing
    if (!user.stats) {
      console.warn("Stats missing from aggregation, using fallback");
      user.stats = {
        uploads: 0,
        comments: 0,
        favorites: Array.isArray(user.favorites) ? user.favorites.length : 0,
        likes: Array.isArray(user.likes) ? user.likes.length : 0,
        dislikes: Array.isArray(user.dislikes) ? user.dislikes.length : 0,
        tags: 0,
        pools: 0,
      };
    }

    // Update lastSeen in a separate call (non-blocking but awaited to prevent response timing issues)
    await User.findByIdAndUpdate(user._id, { lastSeen: new Date() }).catch(
      (err) => console.error("Error updating lastSeen:", err),
    );

    // Use the calculated stats from aggregation
    const stats = user.stats;

    // Prepare response
    // Perk flags are reported as EFFECTIVE values for premium-like roles
    // (opt-OUT model: ON unless explicitly set to false — see
    // src/lib/premium-limits.ts). This keeps the settings toggles in sync
    // with actual enforcement (GIF limits, video quality, ad hiding).
    // Free users always report false (toggles disabled in the UI).
    const isPremiumLikeViewer = isEffectivePremium(
      user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } },
    );
    const response = {
      username: user.username || "",
      email: user.email || "",
      name: user.name || "",
      bio: user.bio || "", // Ensure bio is always a string
      createdAt: user.createdAt || new Date(),
      lastSeen: user.lastSeen || new Date(),
      role: user.role || "user",
      premium: isPremiumLikeViewer,
      avatar: user.avatar || null,
      hasPassword: !!user.password,
      discordId: user.discordId || null,
      githubId: user.githubId || null,
      githubUsername: user.githubUsername || null,
      privacySettings: user.privacySettings || DEFAULT_PRIVACY_SETTINGS,
      displaySettings: {
        ...DEFAULT_DISPLAY_SETTINGS,
        ...(user.displaySettings || {}),
      },
      notificationSettings: sanitizeNotificationSettings(
        user.notificationSettings,
        DEFAULT_NOTIFICATION_SETTINGS,
      ),
      premiumSettings: {
        nicknameStyle: isPremiumLikeViewer
          ? user.premium?.nicknameStyle || null
          : null,
        avatarFrame: isPremiumLikeViewer
          ? user.premium?.avatarFrame || null
          : null,
        font: isPremiumLikeViewer ? user.premium?.font || null : null,
        hideAds: isPremiumLikeViewer
          ? user.premium?.hideAds !== false
          : false,
        maxGifSize: isPremiumLikeViewer
          ? user.premium?.maxGifSize !== false
          : false,
        keepOriginalVideoQuality: isPremiumLikeViewer
          ? user.premium?.keepOriginalVideoQuality !== false
          : false,
      },
      // Own time-boxed restrictions (upload suspension / comment ban) so the
      // account UI can show a banner. This document was matched by the
      // session id above, so it can only ever be the caller's own record —
      // no foreign restriction data can leak through this endpoint.
      restrictions: readOwnRestrictions(user.moderation ?? null),
      stats,
    };

    return NextResponse.json(response);
  } catch (error) {
    console.error("Error in GET /api/user:", error);
    return NextResponse.json(
      { error: "An error occurred while fetching user data" },
      { status: 500 },
    );
  }
}

export async function PUT(req: Request) {
  try {
    // Session authentication
    const session = await getServerSession(authOptions);

    if (!session || !session.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Rate limiting: 10 profile updates per minute per user
    const ip = getClientIp(req);
    const rateLimitKey = `user_update_${session.user.id}_${ip}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 10, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }

    // Parse request
    let requestData;
    try {
      requestData = await req.json();
    } catch (error) {
      console.error("Error parsing request JSON:", error);
      return NextResponse.json(
        { error: "Invalid JSON in request" },
        { status: 400 },
      );
    }

    const { username, name, bio, email, privacySettings, premiumSettings, displaySettings, notificationSettings } = requestData;

    await dbConnect();

    // Find user
    let user = await User.findById(session.user.id);

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Check username availability
    if (username && username !== user.username) {
      const existingUser = await User.findOne({ username });
      if (existingUser) {
        return NextResponse.json(
          { error: "Username already taken" },
          { status: 400 },
        );
      }
    }

    // Prepare update object with only fields that should be updated
    const updateFields: Record<string, any> = {
      lastSeen: new Date(), // Always update lastSeen
    };

    // Only include fields that were provided in the request
    if (username) updateFields.username = username;
    if (name) updateFields.name = name;
    if (email) updateFields.email = email;

    // Special handling for bio - allow empty string
    if (bio !== undefined) {
      updateFields.bio = bio;
    }

    if (privacySettings && typeof privacySettings === "object") {
      // PARTIAL update: only the flags that were actually sent are written.
      //
      // Before, every missing flag was coerced to `true`. A caller that sends a
      // single toggle (`PUT /api/user` from the profile page sends only
      // `allowSearchIndexing`, the account form never sent `showPools`) silently
      // re-enabled "show bio / uploads / likes / dislikes / favorites / pools" -
      // the saved value was overwritten instead of applied.
      const privacyUpdate: Record<string, boolean> = {};
      const privacyKeys = [
        "isProfilePrivate",
        "showBio",
        "showComments",
        "showLikes",
        "showDislikes",
        "showFavorites",
        "showUploads",
        "showPools",
        "allowSearchIndexing",
        "showProfileHeader",
        "showVisitors",
        "invisibleBrowsing",
      ] as const;
      for (const key of privacyKeys) {
        if (typeof privacySettings[key] === "boolean") {
          privacyUpdate[`privacySettings.${key}`] = privacySettings[key];
        }
      }
      Object.assign(updateFields, privacyUpdate);
    }

    if (displaySettings && typeof displaySettings === "object") {
      // Verhaltens-Settings: für ALLE eingeloggten User (kein Premium nötig).
      // Nur bekannte Boolean-Keys übernehmen, unbekannte ignorieren.
      for (const key of Object.keys(DEFAULT_DISPLAY_SETTINGS) as Array<
        keyof typeof DEFAULT_DISPLAY_SETTINGS
      >) {
        if (typeof displaySettings[key] === "boolean") {
          updateFields[`displaySettings.${key}`] = displaySettings[key];
        }
      }
    }

    if (notificationSettings && typeof notificationSettings === "object") {
      // Per-type notification opt-outs: available to ALL logged-in users
      // (not premium-gated). Only known boolean keys are accepted.
      const sanitized = sanitizeNotificationSettings(notificationSettings);
      for (const [key, value] of Object.entries(sanitized)) {
        updateFields[`notificationSettings.${key}`] = value;
      }
    }

    if (premiumSettings && typeof premiumSettings === "object" && isEffectivePremium(user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } })) {
      const premiumUpdate: Record<string, any> = {};
      if (premiumSettings.nicknameStyle !== undefined) {
        premiumUpdate["premium.nicknameStyle"] = premiumSettings.nicknameStyle;
      }
      if (premiumSettings.avatarFrame !== undefined) {
        premiumUpdate["premium.avatarFrame"] = premiumSettings.avatarFrame;
      }
      if (premiumSettings.font !== undefined) {
        premiumUpdate["premium.font"] = premiumSettings.font;
      }
      if (premiumSettings.hideAds !== undefined) {
        premiumUpdate["premium.hideAds"] = !!premiumSettings.hideAds;
      }
      if (premiumSettings.maxGifSize !== undefined) {
        premiumUpdate["premium.maxGifSize"] = !!premiumSettings.maxGifSize;
      }
      if (premiumSettings.keepOriginalVideoQuality !== undefined) {
        premiumUpdate["premium.keepOriginalVideoQuality"] = !!premiumSettings.keepOriginalVideoQuality;
      }
      Object.assign(updateFields, premiumUpdate);
    }

    // Update existing user
    try {
      user = await User.findByIdAndUpdate(
        session.user.id,
        { $set: updateFields },
        { new: true },
      );
    } catch (error) {
      console.error("Error updating user:", error);
      return NextResponse.json(
        { error: "Error updating user" },
        { status: 500 },
      );
    }

    if (!user) {
      return NextResponse.json(
        { error: "User not found after update" },
        { status: 404 },
      );
    }

    // Calculate stats using aggregation for consistency
    const userWithStats = await User.aggregate([
      {
        $match: { _id: user._id },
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
        $lookup: {
          from: "posts",
          let: { uploadIds: { $ifNull: ["$uploads", []] } },
          pipeline: [
            {
              $match: {
                $expr: { $in: ["$_id", "$$uploadIds"] },
              },
            },
          ],
          as: "userUploadArrayPosts",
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
                $expr: { $eq: ["$creator", "$$userId"] },
              },
            },
          ],
          as: "userPools",
        },
      },
      {
        $addFields: {
          stats: {
            uploads: {
              $size: {
                $setUnion: [
                  { $map: { input: "$userPosts", as: "p", in: { $toString: "$$p._id" } } },
                  { $map: { input: "$userUploadArrayPosts", as: "p", in: { $toString: "$$p._id" } } },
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
        },
      },
      {
        $project: {
          password: 0,
        },
      },
    ]);

    const stats = userWithStats[0]?.stats || {
      uploads: 0,
      comments: 0,
      favorites: 0,
      likes: 0,
      dislikes: 0,
      tags: 0,
      pools: 0,
    };

    // Prepare response
    const response = {
      username: user.username || "",
      email: user.email || "",
      name: user.name || "",
      bio: user.bio || "",
      createdAt: user.createdAt || new Date(),
      lastSeen: user.lastSeen || new Date(),
      role: user.role || "user",
      premium: isEffectivePremium(
        user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } },
      ),
      avatar: user.avatar || null,
      hasPassword: !!user.password,
      discordId: user.discordId || null,
      githubId: user.githubId || null,
      githubUsername: user.githubUsername || null,
      privacySettings: user.privacySettings || DEFAULT_PRIVACY_SETTINGS,
      displaySettings: {
        ...DEFAULT_DISPLAY_SETTINGS,
        ...((user as any).displaySettings || {}),
      },
      premiumSettings: {
        nicknameStyle: isEffectivePremium(
          user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } },
        )
          ? user.premium?.nicknameStyle || null
          : null,
        avatarFrame: isEffectivePremium(
          user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } },
        )
          ? user.premium?.avatarFrame || null
          : null,
        font: isEffectivePremium(
          user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } },
        )
          ? user.premium?.font || null
          : null,
        hideAds: isEffectivePremium(
          user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } },
        )
          ? user.premium?.hideAds !== false
          : false,
        maxGifSize: isEffectivePremium(
          user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } },
        )
          ? user.premium?.maxGifSize !== false
          : false,
        keepOriginalVideoQuality: isEffectivePremium(
          user as unknown as { role?: string; premium?: { isActive?: boolean; endDate?: Date } },
        )
          ? user.premium?.keepOriginalVideoQuality !== false
          : false,
      },
      stats,
    };

    revalidatePath("/sitemap_users.xml");

    return NextResponse.json(response);
  } catch (error) {
    console.error("Unexpected error in PUT /api/user:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred" },
      { status: 500 },
    );
  }
}
