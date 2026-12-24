/**
 * Self-service account deletion pipeline.
 *
 * Destructive and intentionally irreversible:
 * - The profile (User document) is deleted, so the account no longer appears in
 *   user listings or counts and the old /user/<name> URL returns 404.
 * - Posts authored by the user stay online, but become anonymous
 *   (`author: null`, `uploaderName: "Anonymous"`).
 * - Comments become anonymous; pools/tags lose their creator reference; all
 *   private associations (likes/dislikes arrays, follows, API keys, push
 *   devices, private messages, notifications, premium points, visits) are
 *   removed or anonymized.
 * - A still-renewing Stripe subscription is cancelled first (fail closed: if
 *   that fails, the account is not deleted so the user is not charged for a
 *   deleted account).
 */

import path from "node:path";
import { unlink } from "node:fs/promises";
import { Types } from "mongoose";
import User from "@/models/User";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import Pool from "@/models/Pool";
import Tag from "@/models/Tag";
import TagCategory from "@/models/TagCategory";
import ApiKey from "@/models/ApiKey";
import Blog from "@/models/Blog";
import BlogSubscription from "@/models/BlogSubscription";
import Conversation from "@/models/Conversation";
import Message from "@/models/Message";
import Notification from "@/models/Notification";
import PremiumPointTransaction from "@/models/PremiumPointTransaction";
import ProfileVisit from "@/models/ProfileVisit";
import MoneroPayment from "@/models/MoneroPayment";
import ImageHashBlocklist from "@/models/ImageHashBlocklist";
import { getStripe } from "@/lib/stripe";
import { toObjectIdList } from "@/lib/user-uploads";
import { avatarStaticUrl } from "@/lib/avatar";

export class AccountDeletionError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "AccountDeletionError";
    this.status = status;
  }
}

export interface AccountDeletionSummary {
  anonymizedPosts: number;
  anonymizedComments: number;
  anonymizedPools: number;
  anonymizedTags: number;
  deletedConversations: number;
  deletedMessages: number;
  subscriptionCancelled: boolean;
}

interface AccountDeletionUser {
  _id: Types.ObjectId;
  username?: string;
  email?: string;
  role?: string;
  avatar?: string | null;
  bio?: string;
  tags?: unknown;
  uploads?: unknown;
  premium?: {
    subscriptionId?: string | null;
    cancelAtPeriodEnd?: boolean;
    stripeStatus?: string | null;
  } | null;
  profileTheme?: { headerUrl?: string | null } | null;
}

function changed(
  result:
    | { modifiedCount?: number; matchedCount?: number; deletedCount?: number }
    | null
    | undefined,
): number {
  return Number(
    result?.modifiedCount ?? result?.matchedCount ?? result?.deletedCount ?? 0,
  );
}

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * Cancels an active/renewing Stripe subscription before deletion. A lapsed or
 * already-cancelled subscription is left alone. Missing Stripe configuration
 * or an API failure aborts the deletion with a clear error.
 */
async function cancelRenewingSubscription(
  user: AccountDeletionUser,
): Promise<boolean> {
  const premium = user.premium;
  const subscriptionId =
    typeof premium?.subscriptionId === "string" && premium.subscriptionId.trim()
      ? premium.subscriptionId.trim()
      : null;
  if (!subscriptionId) return false;
  if (premium?.cancelAtPeriodEnd === true) return false;

  const stripeStatus = String(premium?.stripeStatus || "").toLowerCase();
  if (stripeStatus === "canceled" || stripeStatus === "incomplete_expired") {
    return false;
  }

  try {
    const stripe = getStripe();
    await stripe.subscriptions.cancel(subscriptionId);
    return true;
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "resource_missing") return false;
    console.error("[account-delete] Could not cancel Stripe subscription:", error);
    throw new AccountDeletionError(
      "Your active Premium subscription could not be cancelled automatically. Nothing was deleted. Please try again or contact support.",
      502,
    );
  }
}

function resolvePublicUploadPath(
  url: string,
  allowedPrefix: string,
): string | null {
  if (!url || typeof url !== "string") return null;
  const clean = url.split("?")[0]?.split("#")[0] ?? "";
  if (!clean.startsWith(allowedPrefix)) return null;
  const base = path.resolve(
    process.cwd(),
    "public",
    ...allowedPrefix.split("/").filter(Boolean),
  );
  const resolved = path.resolve(base, clean.slice(allowedPrefix.length));
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

async function removeLocalFile(url: string | null | undefined, prefix: string): Promise<void> {
  if (!url) return;
  const filePath = resolvePublicUploadPath(url, prefix);
  if (!filePath) return;
  try {
    await unlink(filePath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code !== "ENOENT") {
      console.warn("[account-delete] Could not remove profile file:", error);
    }
  }
}

async function removeProfileFiles(user: AccountDeletionUser): Promise<void> {
  const avatarUrl = typeof user.avatar === "string" ? user.avatar : null;
  if (avatarUrl && avatarUrl.startsWith("/")) {
    await removeLocalFile(avatarUrl, "/uploads/avatars/");
    const staticAvatar = avatarStaticUrl(avatarUrl);
    if (staticAvatar) {
      await removeLocalFile(staticAvatar.split("?")[0], "/uploads/avatars/");
    }
  }
  const headerUrl =
    user.profileTheme && typeof user.profileTheme.headerUrl === "string"
      ? user.profileTheme.headerUrl
      : null;
  if (headerUrl) {
    await removeLocalFile(headerUrl, "/uploads/profile-headers/");
  }
}

/**
 * Runs the irreversible deletion pipeline. Idempotent enough to retry after a
 * partial failure: all anonymisation updates are safe to run again and the
 * User document is removed last.
 */
export async function deleteUserAccount(userId: string): Promise<AccountDeletionSummary> {
  if (!Types.ObjectId.isValid(userId)) {
    throw new AccountDeletionError("Account not found.", 404);
  }
  const oid = new Types.ObjectId(userId);

  const user = (await User.findById(oid)
    .select("username email role avatar bio uploads tags premium profileTheme")
    .lean()) as AccountDeletionUser | null;
  if (!user) {
    throw new AccountDeletionError("Account not found.", 404);
  }

  if (user.role === "admin") {
    const adminCount = await User.countDocuments({ role: "admin" });
    if (adminCount <= 1) {
      throw new AccountDeletionError(
        "The last remaining admin account cannot be deleted.",
        400,
      );
    }
  }

  const subscriptionCancelled = await cancelRenewingSubscription(user);

  const email = normalizeEmail(user.email);
  const tagIds = toObjectIdList(user.tags);
  const conversations = (await Conversation.find({ participants: oid })
    .select("_id")
    .lean()) as Array<{ _id: Types.ObjectId }>;
  const conversationIds = conversations
    .map((conversation) => conversation?._id)
    .filter(Boolean);

  const postResultPromise = Post.updateMany(
    { author: oid },
    { $set: { author: null, uploaderName: "Anonymous" } },
  ).exec();
  const commentResultPromise = Comment.updateMany(
    { author: oid },
    { $set: { author: null } },
  ).exec();
  const poolResultPromise = Pool.updateMany(
    { creator: oid },
    { $set: { creator: null } },
  ).exec();
  const tagResultPromise = Tag.updateMany(
    { creator: oid },
    { $set: { creator: null } },
  ).exec();
  const messageResultPromise =
    conversationIds.length > 0
      ? Message.deleteMany({ conversation: { $in: conversationIds } }).exec()
      : Promise.resolve(null);

  await Promise.all([
    postResultPromise,
    Post.updateMany({ likedBy: oid }, { $pull: { likedBy: oid } }),
    Post.updateMany({ dislikedBy: oid }, { $pull: { dislikedBy: oid } }),
    Post.updateMany(
      { "reports.user": oid },
      { $pull: { reports: { user: oid } } },
    ),
    commentResultPromise,
    Comment.updateMany(
      { "reports.user": oid },
      { $pull: { reports: { user: oid } } },
    ),
    poolResultPromise,
    Pool.updateMany({ contributors: oid }, { $pull: { contributors: oid } }),
    tagResultPromise,
    tagIds.length > 0
      ? Tag.updateMany(
          { _id: { $in: tagIds }, followersCount: { $gt: 0 } },
          { $inc: { followersCount: -1 } },
        )
      : Promise.resolve(null),
    Blog.updateMany({ author: oid }, { $set: { author: null } }),
    email
      ? BlogSubscription.deleteMany({
          $or: [{ user: oid }, { email }],
        })
      : BlogSubscription.deleteMany({ user: oid }),
    User.updateMany({ followers: oid }, { $pull: { followers: oid } }),
    User.updateMany({ following: oid }, { $pull: { following: oid } }),
    TagCategory.deleteMany({ owner: oid }),
    ApiKey.deleteMany({ userId: oid }),
    ProfileVisit.deleteMany({
      $or: [{ visitorId: oid }, { profileId: oid }],
    }),
    Notification.deleteMany({
      $or: [
        { recipient: oid },
        { relatedModel: "User", relatedId: oid },
      ],
    }),
    PremiumPointTransaction.deleteMany({ userId: oid }),
    MoneroPayment.updateMany(
      { userId: oid },
      { $set: { username: "Anonymous" } },
    ),
    ImageHashBlocklist.updateMany(
      { addedBy: oid },
      { $set: { addedBy: null } },
    ),
    messageResultPromise,
    conversationIds.length > 0
      ? Conversation.deleteMany({ _id: { $in: conversationIds } })
      : Promise.resolve(null),
  ]);

  const [postResult, commentResult, poolResult, tagResult, messageResult] =
    await Promise.all([
      postResultPromise,
      commentResultPromise,
      poolResultPromise,
      tagResultPromise,
      messageResultPromise,
    ]);

  await User.findByIdAndDelete(oid);
  await removeProfileFiles(user);

  return {
    anonymizedPosts: changed(postResult),
    anonymizedComments: changed(commentResult),
    anonymizedPools: changed(poolResult),
    anonymizedTags: changed(tagResult),
    deletedConversations: conversationIds.length,
    deletedMessages: changed(messageResult),
    subscriptionCancelled,
  };
}
