import dbConnect from "@/lib/db/mongodb";
import Notification from "@/models/Notification";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import mongoose from "mongoose";
import User from "@/models/User";
import BlogSubscription, {
  createBlogUnsubscribeToken,
} from "@/models/BlogSubscription";
import { findPostByAnyId, getCanonicalPostId } from "@/lib/post-id";
import { isNotificationTypeEnabled } from "@/lib/notificationSettings";
import { buildPushPayload } from "@/lib/pushPayload";
import { sendEmail } from "@/lib/email";
import {
  dispatchPushForNotification,
  sendPushToSubscriptions,
} from "./pushService";

type NotificationType =
  | "comment"
  | "reply"
  | "like"
  | "favorite"
  | "mention"
  | "follow"
  | "dm"
  | "tagUpdate"
  | "system";

interface CreateNotificationOptions {
  recipientId: string;
  type: NotificationType;
  content: string;
  relatedId?: string;
  relatedModel?: "Post" | "Comment" | "User";
  data?: any;
}

/** Minimal shape of a Blog document needed to notify subscribers. */
export interface BlogPostForNotification {
  title?: string;
  slug?: string;
  excerpt?: string;
  published?: boolean;
}

/** Escapes untrusted text before it is embedded in a notification e-mail. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export class NotificationService {
  /**
   * Creates a new notification
   */
  static async createNotification({
    recipientId,
    type,
    content,
    relatedId,
    relatedModel,
    data,
  }: CreateNotificationOptions) {
    try {
      await dbConnect();

      // Honor the recipient's per-type opt-out. Missing/invalid prefs
      // fail OPEN (notification is created) so legacy users and the
      // "system" pseudo-recipient keep current behavior.
      try {
        if (mongoose.Types.ObjectId.isValid(recipientId)) {
          const recipient = await User.findById(recipientId)
            .select("notificationSettings")
            .lean();
          if (
            !isNotificationTypeEnabled(
              recipient?.notificationSettings,
              type,
            )
          ) {
            return null;
          }
        }
      } catch {
        // Preference lookup must never block notification delivery.
      }

      const notification = new Notification({
        recipient: new mongoose.Types.ObjectId(recipientId),
        type,
        content,
        ...(relatedId && { relatedId: new mongoose.Types.ObjectId(relatedId) }),
        ...(relatedModel && { relatedModel }),
        data,
        read: false,
      });

      await notification.save();

      // Browser push (Web Push). The in-app notification is already persisted
      // here, so push is strictly best-effort: never awaited by the caller
      // (a delivery must not slow down a comment/like/DM), never thrown into
      // the request. Recipient opt-outs are already enforced above, so push
      // can only fire for types the user actually wants. Skipped entirely
      // when the user has no subscriptions or VAPID is not configured.
      void NotificationService.deliverPush(notification);

      return notification;
    } catch (error) {
      console.error("Error creating notification:", error);
      throw error;
    }
  }

  /**
   * Sends one already-created notification to the recipient's browsers.
   * Fire-and-forget by design (see createNotification): all failures are
   * logged, none are propagated.
   */
  static async deliverPush(notification: unknown): Promise<void> {
    try {
      const result = await dispatchPushForNotification(
        notification as Parameters<typeof dispatchPushForNotification>[0],
      );
      if (result && result.attempted > 0) {
        console.log(
          `Push delivery: ${result.sent}/${result.attempted} sent, ${result.failed} failed`,
        );
      }
    } catch (error) {
      console.error("Error delivering push notification:", error);
    }
  }

  /**
   * Creates a notification for a new comment
   */
  static async notifyNewComment(commentId: string) {
    try {
      await dbConnect();

      const comment = await Comment.findById(commentId)
        .populate("post", "title author numericId id thumbnailUrl imageUrl")
        .populate("author", "username name id numericId role premium");

      if (!comment || !comment.post) return;

      // Kanonisch: postId = post.id (id-first via Helper), nie _id in URL.
      const postId = getCanonicalPostId(comment.post);
      if (!postId) {
        console.error(
          `Could not create comment notification: post ${comment.post._id} has neither id nor numericId`,
        );
        return;
      }

      // Only create notification if comment author is not post author
      if (
        comment.post.author &&
        (!comment.author ||
          comment.author._id.toString() !== comment.post.author.toString())
      ) {
        // Use username for linking instead of ID
        const actorName = comment.author
          ? comment.author.name || comment.author.username
          : "Anonymous";
        const actorUsername = comment.author ? comment.author.username : null; // Username for the URL
        const actorAnonymous = !comment.author;

        await this.createNotification({
          recipientId: comment.post.author.toString(),
          type: "comment",
          content: "Someone commented on your post",
          relatedId: comment.post._id.toString(),
          relatedModel: "Post",
          data: {
            postId: postId.toString(),
            postTitle: comment.post.title,
            commentId: comment._id.toString(),
            commentContent: comment.content.substring(0, 100),
            postThumbnail: comment.post.thumbnailUrl || comment.post.imageUrl,
            actorName,
            actorUsername, // Benutzername für die URL
            actorAnonymous,
            actorIsPremium: comment.author
              ? ["premium", "admin", "moderator"].includes(comment.author.role || "") ||
                comment.author.premium?.isActive === true
              : false,
            actorNicknameStyle: comment.author?.premium?.nicknameStyle || null,
            actorAvatarFrame: comment.author?.premium?.avatarFrame || null,
            actorFont: comment.author?.premium?.font || null,
          },
        });
      }
    } catch (error) {
      console.error("Error notifying about new comment:", error);
    }
  }

  /**
   * Creates a notification for a reply to a comment
   */
  static async notifyCommentReply(commentId: string) {
    try {
      await dbConnect();

      const comment = await Comment.findById(commentId)
        .populate("replyTo", "author")
        .populate("post", "title numericId id thumbnailUrl imageUrl")
        .populate("author", "username name id numericId role premium");

      if (!comment || !comment.replyTo || !comment.post) return;

      // Only create notification if reply author is not original comment author
      if (
        comment.replyTo.author &&
        (!comment.author ||
          comment.author._id.toString() !== comment.replyTo.author.toString())
      ) {
        const postId = getCanonicalPostId(comment.post);
        if (!postId) {
          console.error(
            `Could not create reply notification: post ${comment.post._id} has neither id nor numericId`,
          );
          return;
        }

        // Add actor information
        const actorName = comment.author
          ? comment.author.name || comment.author.username
          : "Anonymous";
        const actorUsername = comment.author ? comment.author.username : null; // Use username for URL instead of ID
        const actorAnonymous = !comment.author;

        await this.createNotification({
          recipientId: comment.replyTo.author.toString(),
          type: "reply",
          content: "Someone replied to your comment",
          relatedId: comment.post._id.toString(),
          relatedModel: "Post",
          data: {
            postId: postId.toString(),
            postTitle: comment.post.title,
            commentId: comment._id.toString(),
            replyToId: comment.replyTo._id.toString(),
            commentContent: comment.content.substring(0, 100),
            postThumbnail: comment.post.thumbnailUrl || comment.post.imageUrl,
            actorName,
            actorUsername, // Benutzername statt ID verwenden
            actorAnonymous,
            actorIsPremium: comment.author
              ? ["premium", "admin", "moderator"].includes(comment.author.role || "") ||
                comment.author.premium?.isActive === true
              : false,
            actorNicknameStyle: comment.author?.premium?.nicknameStyle || null,
            actorAvatarFrame: comment.author?.premium?.avatarFrame || null,
            actorFont: comment.author?.premium?.font || null,
          },
        });
      }
    } catch (error) {
      console.error("Error notifying about comment reply:", error);
    }
  }

  /**
   * Creates a notification for a like on a post
   */
  static async notifyPostLike(postId: string, likerId: string) {
    try {
      await dbConnect();

      // Load post with all necessary details (kanonischer Lookup: id → numericId → _id)
      const post = await findPostByAnyId(Post, postId);
      if (post?.populate) await post.populate("author", "_id");

      if (!post || !post.author) {
        console.error(
          `Could not create like notification: Post ${postId} not found or has no author`,
        );
        return;
      }

      // Kanonisch: post.id via Helper (id-first), nie _id in URL.
      const notificationPostId = getCanonicalPostId(post);
      if (!notificationPostId) {
        console.error(
          `Could not create like notification: Post ${postId} has neither id nor numericId`,
        );
        return;
      }

      console.log(
        `Creating like notification for post with ID ${notificationPostId}`,
      );

      // Only create notification if not from own author
      if (likerId !== post.author._id.toString()) {
        await this.createNotification({
          recipientId: post.author._id.toString(),
          type: "like",
          content: "Someone liked your post",
          relatedId: post._id.toString(),
          relatedModel: "Post",
          data: {
            postId: notificationPostId.toString(),
            postTitle: post.title || "Untitled post",
            postThumbnail: post.thumbnailUrl || post.imageUrl || null,
          },
        });
        console.log(
          `Created like notification with postId=${notificationPostId}`,
        );
      }
    } catch (error) {
      console.error("Error creating like notification:", error);
    }
  }

  /**
   * Creates a notification when a user adds a post to favorites
   */
  static async notifyPostFavorite(postId: string, userId: string) {
    try {
      await dbConnect();

      // Find the post with this ID (kanonischer Lookup: id → numericId → _id)
      const post = await findPostByAnyId(Post, postId);
      if (post?.populate) await post.populate("author", "_id");

      if (!post || !post.author) {
        console.log(
          `Could not create favorite notification: Post ${postId} not found or has no author`,
        );
        return;
      }

      // Kanonisch: post.id via Helper (id-first), nie _id in URL.
      const notificationPostId = getCanonicalPostId(post);
      if (!notificationPostId) {
        console.log(
          `Could not create favorite notification: Post ${postId} has neither id nor numericId`,
        );
        return;
      }

      console.log(
        `Creating favorite notification: User ${userId} favorited post by ${post.author._id}`,
      );

      // Only create notification if the favorite is not from the post author themselves
      if (userId !== post.author._id.toString()) {
        await this.createNotification({
          recipientId: post.author._id.toString(),
          type: "favorite", // Change from 'system' to 'favorite' for correct type recognition
          content: "Someone added your post to favorites",
          relatedId: post._id.toString(),
          relatedModel: "Post",
          data: {
            postId: notificationPostId.toString(),
            postTitle: post.title || "Untitled post",
            postThumbnail: post.thumbnailUrl || post.imageUrl || null,
          },
        });
        console.log(
          `Favorite notification created successfully for user ${post.author._id}`,
        );
      } else {
        console.log(
          `No notification sent: User ${userId} favorited their own post`,
        );
      }
    } catch (error) {
      console.error("Error creating favorite notification:", error);
    }
  }

  /**
   * Creates a notification when a user gains a new follower.
   * Honors the recipient's `notificationSettings.newFollowers` preference
   * via the canonical `isNotificationTypeEnabled` helper (missing settings
   * default to enabled). Never notifies on self-follows. Note:
   * `createNotification` re-enforces the same opt-out server-side, so this
   * early return is a fast path, not the only gate.
   */
  static async notifyNewFollower(
    followedUserId: string,
    followerId: string,
  ) {
    try {
      if (followedUserId === followerId) return;
      await dbConnect();

      const [followed, follower] = await Promise.all([
        User.findById(followedUserId).select(
          "username notificationSettings",
        ),
        User.findById(followerId).select("username name role premium"),
      ]);

      if (!followed || !follower) return;

      if (
        !isNotificationTypeEnabled(
          (followed as any).notificationSettings,
          "follow",
        )
      ) {
        return;
      }

      await this.createNotification({
        recipientId: followedUserId,
        type: "follow",
        content: "Someone started following you",
        relatedId: followerId,
        relatedModel: "User",
        data: {
          actorName: follower.name || follower.username,
          actorUsername: follower.username,
          actorAnonymous: false,
          followerUsername: follower.username,
          actorIsPremium: ["premium", "admin", "moderator"].includes(follower.role || "") ||
            follower.premium?.isActive === true,
          actorNicknameStyle: follower.premium?.nicknameStyle || null,
          actorAvatarFrame: follower.premium?.avatarFrame || null,
          actorFont: follower.premium?.font || null,
        },
      });
    } catch (error) {
      console.error("Error creating new-follower notification:", error);
    }
  }

  static async notifyMention(
    recipientId: string,
    mentionerId: string,
    postId: string,
    commentId: string,
  ) {
    try {
      await dbConnect();

      const [mentioner, post, comment] = await Promise.all([
        User.findById(mentionerId).select("username name role premium"),
        Post.findById(postId).select(
          "title thumbnailUrl imageUrl numericId id",
        ),
        Comment.findById(commentId),
      ]);

      if (!post) return;

      // Kanonisch: post.id via Helper (id-first), nie _id in URL.
      const mentionPostId = getCanonicalPostId(post);
      if (!mentionPostId) return;

      // Prepare actor information
      const actorName = mentioner
        ? mentioner.name || mentioner.username
        : "Anonymous";
      const actorUsername = mentioner ? mentioner.username : null;
      const actorAnonymous = !mentioner;

      await this.createNotification({
        recipientId,
        type: "mention",
        content: "Someone mentioned you in a comment",
        relatedId: commentId,
        relatedModel: "Comment",
        data: {
          postId: mentionPostId.toString(),
          postTitle: post.title || "Untitled post",
          commentId,
          commentContent: comment?.content?.substring(0, 100) || "",
          postThumbnail: post.thumbnailUrl || post.imageUrl || null,
          actorName,
          actorUsername,
          actorAnonymous,
          actorIsPremium: mentioner
            ? ["premium", "admin", "moderator"].includes(mentioner.role || "") ||
              mentioner.premium?.isActive === true
            : false,
          actorNicknameStyle: mentioner?.premium?.nicknameStyle || null,
          actorAvatarFrame: mentioner?.premium?.avatarFrame || null,
          actorFont: mentioner?.premium?.font || null,
        },
      });
    } catch (error) {
      console.error("Error creating mention notification:", error);
    }
  }

  /**
   * Creates a notification for a new direct message.
   * Recipient opt-out (`notificationSettings.dms`) is enforced by
   * `createNotification`. Never notifies on self-messages.
   */
  static async notifyDirectMessage(
    recipientId: string,
    senderId: string,
    conversationId: string,
    messageId: string,
    preview: string,
  ) {
    try {
      if (recipientId === senderId) return;
      await dbConnect();

      const sender = await User.findById(senderId).select("username name role premium");
      if (!sender) return;

      await this.createNotification({
        recipientId,
        type: "dm",
        content: "You received a new message",
        relatedId: senderId,
        relatedModel: "User",
        data: {
          conversationId,
          messageId,
          messagePreview: preview.substring(0, 100),
          actorName: sender.name || sender.username,
          actorUsername: sender.username,
          actorAnonymous: false,
          actorIsPremium: ["premium", "admin", "moderator"].includes(sender.role || "") ||
            sender.premium?.isActive === true,
          actorNicknameStyle: sender.premium?.nicknameStyle || null,
          actorAvatarFrame: sender.premium?.avatarFrame || null,
          actorFont: sender.premium?.font || null,
        },
      });
    } catch (error) {
      console.error("Error creating DM notification:", error);
    }
  }

  /**
   * Notifies users who favorited a tag when a new post uses it.
   * Recipients = users with the tag in `User.tags` (tag favorites),
   * excluding the post author. Backpressure guards: one notification
   * per (recipient, post), skip recipients with >= 20 unread tagUpdate
   * notifications, skip users who already have an unread tagUpdate for
   * any of the same tags. Per-type opt-out (`notificationSettings.tagUpdates`)
   * is enforced by `createNotification`.
   */
  static async notifyTagUpdate(
    tagNames: string[],
    postId: string,
    authorId: string,
    postTitle?: string,
    postThumbnail?: string | null,
  ) {
    try {
      const names = [...new Set((tagNames ?? []).map((t) => String(t).toLowerCase().trim()).filter(Boolean))];
      if (names.length === 0) return;
      await dbConnect();

      const Tag = (await import("@/models/Tag")).default;
      const tags = await Tag.find({ name: { $in: names } })
        .select("_id name")
        .lean();
      if (!tags.length) return;
      const tagIds = tags.map((t: any) => t._id);
      const tagNameById = new Map(tags.map((t: any) => [String(t._id), t.name]));

      const recipients = await User.find({
        tags: { $in: tagIds },
        _id: { $ne: new mongoose.Types.ObjectId(authorId) },
      })
        .select("_id tags notificationSettings")
        .limit(500)
        .lean();
      if (!recipients.length) return;

      for (const recipient of recipients) {
        try {
          const recipientId = String((recipient as any)._id);
          const matchedTags = ((recipient as any).tags ?? [])
            .map((id: any) => tagNameById.get(String(id)))
            .filter(Boolean);
          if (!matchedTags.length) continue;

          // Dedupe: never notify twice about the same post.
          const already = await Notification.findOne({
            recipient: (recipient as any)._id,
            type: "tagUpdate",
            relatedId: new mongoose.Types.ObjectId(postId),
          })
            .select("_id")
            .lean();
          if (already) continue;

          // Backpressure: overloaded inboxes are skipped, not spammed.
          const unreadTagUpdates = await Notification.countDocuments({
            recipient: (recipient as any)._id,
            type: "tagUpdate",
            read: false,
          });
          if (unreadTagUpdates >= 20) continue;

          // Cooldown: one unread per tag is enough.
          const pendingSameTag = await Notification.findOne({
            recipient: (recipient as any)._id,
            type: "tagUpdate",
            read: false,
            "data.tagNames": { $in: matchedTags },
          })
            .select("_id")
            .lean();
          if (pendingSameTag) continue;

          await this.createNotification({
            recipientId,
            type: "tagUpdate",
            content: `New post in ${matchedTags.length > 1 ? `${matchedTags.length} tags you follow` : `tag "${matchedTags[0]}"`}`,
            relatedId: postId,
            relatedModel: "Post",
            data: {
              postId,
              postTitle: postTitle || "Untitled post",
              postThumbnail: postThumbnail || null,
              tagNames: matchedTags,
            },
          });
        } catch (inner) {
          console.error("Error creating tag-update notification:", inner);
        }
      }
    } catch (error) {
      console.error("Error notifying about tag update:", error);
    }
  }

  /**
   * Notifies blog subscribers about a newly published post.
   *
   * Push goes to every active subscription with a browser endpoint; e-mail
   * goes to the remaining e-mail-only subscriptions (with a signed
   * unsubscribe link). Dead push endpoints (404/410) are dropped.
   * Best-effort: never throws.
   *
   * Call this fire-and-forget ONLY after a post is actually published.
   */
  static async notifyBlogSubscribers(
    post: BlogPostForNotification,
  ): Promise<void> {
    try {
      if (!post || post.published === false) return;

      const slug = typeof post.slug === "string" ? post.slug.trim() : "";
      const title = typeof post.title === "string" ? post.title.trim() : "";
      const excerpt =
        typeof post.excerpt === "string" ? post.excerpt.trim() : "";
      if (!slug) return;

      await dbConnect();

      // Bounded batch: a blog announcement must not become an unbounded job.
      const subscriptions = await BlogSubscription.find({ active: true })
        .select("email endpoint keys")
        .limit(500)
        .lean();

      if (!subscriptions.length) return;

      // --- Web Push -------------------------------------------------------
      const pushTargets = subscriptions
        .filter((sub) => typeof sub.endpoint === "string" && sub.endpoint)
        .map((sub) => ({
          endpoint: sub.endpoint as string,
          keys: {
            p256dh: String(sub.keys?.p256dh ?? ""),
            auth: String(sub.keys?.auth ?? ""),
          },
        }));

      if (pushTargets.length > 0) {
        const payload = buildPushPayload({
          type: "blog",
          content: title || "New blog post",
          data: {
            blogSlug: slug,
            blogTitle: title,
            blogExcerpt: excerpt,
          },
        });

        const result = await sendPushToSubscriptions(pushTargets, payload);
        if (result.invalidEndpoints.length > 0) {
          // Keep the row alive when it also carries an e-mail address -
          // only the dead push channel is dropped.
          await BlogSubscription.updateMany(
            {
              endpoint: { $in: result.invalidEndpoints },
              email: { $exists: true, $ne: "" },
            },
            { $unset: { endpoint: "", keys: "" }, $set: { active: true } },
          );
          await BlogSubscription.updateMany(
            { endpoint: { $in: result.invalidEndpoints } },
            { $set: { active: false } },
          );
        }
      }

      // --- E-mail ---------------------------------------------------------
      // One channel per subscriber: rows with a push endpoint already got the
      // instant notification, e-mail is only for e-mail-only subscriptions.
      const emailSubscriptions = subscriptions.filter(
        (sub) =>
          typeof sub.email === "string" && sub.email && !sub.endpoint,
      );
      if (emailSubscriptions.length === 0) return;

      const baseUrl = (
        process.env.NEXTAUTH_URL ||
        process.env.PUBLIC_URL ||
        "https://f0ck.org"
      ).replace(/\/+$/, "");
      const postUrl = `${baseUrl}/f0ck/blog/${encodeURIComponent(slug)}`;
      const safeTitle = title || "New post on the f0ck blog";
      const safeExcerpt = excerpt || "A new post was published on the f0ck blog.";

      for (const sub of emailSubscriptions.slice(0, 200)) {
        const token = createBlogUnsubscribeToken(String(sub._id));
        // Without a signing secret an unsubscribe link cannot be honoured -
        // better to send nothing than an e-mail the recipient cannot leave.
        if (!token) break;
        const unsubscribeUrl = `${baseUrl}/api/blog/subscribe?token=${encodeURIComponent(token)}`;

        try {
          await sendEmail({
            to: sub.email as string,
            subject: `New on the f0ck blog: ${safeTitle}`.slice(0, 120),
            text: `${safeTitle}\n\n${safeExcerpt}\n\nRead it: ${postUrl}\n\nUnsubscribe: ${unsubscribeUrl}`,
            html: `
              <div style="font-family:system-ui,-apple-system,sans-serif;background:#09090b;color:#e5e7eb;padding:32px">
                <div style="max-width:560px;margin:0 auto;background:#111827;border:1px solid #1f2937;border-radius:16px;padding:32px">
                  <h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(safeTitle)}</h1>
                  <p style="color:#9ca3af;line-height:1.6">${escapeHtml(safeExcerpt)}</p>
                  <p style="margin:24px 0">
                    <a href="${escapeHtml(postUrl)}" style="background:#7c3aed;color:#fff;text-decoration:none;padding:12px 24px;border-radius:10px;font-weight:600">Read the post</a>
                  </p>
                  <p style="color:#6b7280;font-size:12px;border-top:1px solid #1f2937;padding-top:16px">
                    You receive this because you subscribed to f0ck blog updates.
                    <a href="${escapeHtml(unsubscribeUrl)}" style="color:#a78bfa">Unsubscribe</a>
                  </p>
                </div>
              </div>`,
          });
        } catch (error) {
          console.error("Error sending blog subscription e-mail:", error);
        }
      }
    } catch (error) {
      console.error("Error notifying blog subscribers:", error);
    }
  }

  static async notifyCommentReport(
    commentId: string,
    reporterId: string,
    reason: string,
  ) {
    try {
      await dbConnect();

      const comment = await Comment.findById(commentId)
        .populate("post", "title author numericId id thumbnailUrl imageUrl")
        .populate("author", "username name id numericId role premium");

      if (!comment) return;

      // Kanonisch: post.id via Helper (id-first), nie _id in URL.
      const reportPostId = getCanonicalPostId(comment.post ?? null);

      const reporter = await User.findById(reporterId).select("username name");
      const reporterName = reporter
        ? reporter.name || reporter.username
        : "Anonymous";

      await this.createNotification({
        recipientId: process.env.SYSTEM_NOTIFICATION_RECIPIENT || "system",
        type: "system",
        content: "A comment has been reported",
        relatedId: comment._id.toString(),
        relatedModel: "Comment",
        data: {
          postId: reportPostId?.toString(),
          postTitle: comment.post?.title || "Unknown post",
          commentId: comment._id.toString(),
          commentContent: comment.content?.substring(0, 100) || "",
          postThumbnail: comment.post?.thumbnailUrl || comment.post?.imageUrl,
          reportReason: reason,
          reporterName,
        },
      });
    } catch (error) {
      console.error("Error creating report notification:", error);
    }
  }
}
