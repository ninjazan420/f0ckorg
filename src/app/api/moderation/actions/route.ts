import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import ModLog from "@/models/ModLog";
import User from "@/models/User";
import Comment from "@/models/Comment";
import Post from "@/models/Post";
import Tag from "@/models/Tag";
import mongoose from "mongoose";
import crypto from "crypto";
import { generateVideoThumbnail } from "@/lib/upload";
import fs from "fs/promises";
import path from "path";
import { revalidatePath } from "next/cache";
import { validateAndSanitizePath, isPathWithinBase } from "@/lib/path-utils";
import { CommentStatsService } from "@/lib/services/commentStatsService";
import {
  logModerationAction,
} from "@/lib/services/moderationService";
import {
  calculateBanUntil,
  deletePostAndCleanupReferences,
  USERNAME_PATTERN,
} from "@/lib/moderation";
import { sendEmail, getPasswordResetEmailTemplate } from "@/lib/email";

/**
 * Moderation logs must never become a credential store. `toObject()` on a User
 * includes the password hash and password-reset tokens, so strip anything
 * secret before writing `previousState`/`newState` into ModLog.
 */
function sanitizeTargetState(
  state: Record<string, any> | null | undefined,
  targetType: "comment" | "post" | "user" | "tag",
): Record<string, any> | null {
  if (!state) return null;
  if (targetType !== "user") return state;

  const {
    password,
    resetPasswordToken,
    resetPasswordExpires,
    emailVerificationToken,
    emailVerificationExpires,
    twoFactorSecret,
    apiKeys,
    ...safe
  } = state;

  if (Array.isArray(safe.sessions)) safe.sessions = safe.sessions.length;

  return safe;
}

/**
 * Current `moderation` state of a user document as a plain object.
 * Going through `toObject()` avoids copying Mongoose's internal keys of a
 * nested path when the object is written back.
 */
function readModerationState(doc: any): Record<string, any> {
  try {
    const raw =
      typeof doc?.toObject === "function"
        ? doc.toObject().moderation
        : doc?.moderation;
    return raw ? { ...raw } : {};
  } catch {
    return {};
  }
}

function nextSessionVersion(current: Record<string, any>): number {
  const version =
    typeof current.sessionVersion === "number" ? current.sessionVersion : 0;
  return version + 1;
}

export async function POST(req: Request) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    // Fresh DB identity (role/ban re-checked by requireStaff).
    const session = { user: { id: auth.user.id, role: auth.user.role } };

    const body = await req.json();
    const {
      action,
      targetType,
      targetId,
      reason,
      duration,
      until,
      newRole,
      newUsername,
    } = body;

    if (!action || !targetType || !targetId || !reason) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 },
      );
    }

    // Input validation - length limits
    if (typeof reason !== "string") {
      return NextResponse.json(
        { error: "Reason must be a string" },
        { status: 400 },
      );
    }
    if (reason.length > 500) {
      return NextResponse.json(
        { error: "Reason too long (max 500 characters)" },
        { status: 400 },
      );
    }
    if (typeof targetId !== "string" || targetId.length > 100) {
      return NextResponse.json({ error: "Invalid target ID" }, { status: 400 });
    }
    if (newRole && newRole.length > 50) {
      return NextResponse.json({ error: "Invalid role" }, { status: 400 });
    }

    // Validate action/targetType
    const validActions = [
      "delete",
      "ban",
      "unban",
      "approve",
      "reject",
      "disableComments",
      "enableComments",
      "pin",
      "unpin",
      "regenerateThumbnail",
      "role_change",
      "ignore",
      // Extended user actions (all logged in ModLog):
      "warn",
      "nickname_change",
      "email_delete",
      "password_reset",
      "force_logout",
    ];
    const validTargetTypes = ["user", "comment", "post", "tag"];
    if (!validActions.includes(action)) {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }
    if (!validTargetTypes.includes(targetType)) {
      return NextResponse.json(
        { error: "Invalid target type" },
        { status: 400 },
      );
    }

    await dbConnect();

    // Zielobjekt finden
    let Model;
    let target;

    switch (targetType) {
      case "user":
        Model = User;
        if (mongoose.Types.ObjectId.isValid(targetId)) {
          target = await Model.findById(targetId);
        }
        if (!target) {
          target = await Model.findOne({ username: targetId });
        }
        break;
      case "comment":
        Model = Comment;
        target = await Model.findById(targetId);
        break;
      case "post":
        Model = Post;
        // Versuche zuerst, den Post durch seine MongoDB ObjectId zu finden
        if (mongoose.Types.ObjectId.isValid(targetId)) {
          target = await Model.findById(targetId);
        }

        // Wenn nicht gefunden, versuche als numerische ID zu finden
        if (!target) {
          target = await Model.findOne({ id: parseInt(targetId, 10) });
        }
        break;
      case "tag":
        Model = Tag;
        if (mongoose.Types.ObjectId.isValid(targetId)) {
          target = await Model.findById(targetId);
        }
        if (!target) {
          target = await Model.findOne({
            $or: [{ id: targetId }, { name: targetId.toLowerCase() }],
          });
        }
        break;
      default:
        return NextResponse.json(
          { error: "Invalid target type" },
          { status: 400 },
        );
    }

    if (!target) {
      return NextResponse.json({ error: "Target not found" }, { status: 404 });
    }

    const isAdmin = session.user.role === "admin";
    const actorId = session.user.id;

    /**
     * Hierarchy (security requirement):
     * - nobody may act on their own account;
     * - a moderator may only act on user/premium accounts;
     * - an admin may act on user/premium/moderator accounts;
     * - no one may act on an admin account through this endpoint;
     * - granting moderator/admin stays admin-only (enforced in role_change).
     *
     * A "banned" account is a regular user that is currently locked out, so it
     * is handled like a user account (otherwise moderators could never unban).
     */
    if (targetType === "user") {
      const targetDoc = target as any;
      const targetIdString = targetDoc._id.toString();
      const targetRole = String(targetDoc.role || "user");
      const targetClass = targetRole === "banned" ? "user" : targetRole;

      if (targetIdString === actorId) {
        return NextResponse.json(
          { error: "You cannot perform moderation actions on your own account." },
          { status: 403 },
        );
      }

      if (targetRole === "admin") {
        return NextResponse.json(
          {
            error:
              "Admin accounts cannot be moderated through this endpoint.",
          },
          { status: 403 },
        );
      }

      const allowedTargetRoles = isAdmin
        ? ["user", "premium", "moderator"]
        : ["user", "premium"];

      if (!allowedTargetRoles.includes(targetClass)) {
        return NextResponse.json(
          {
            error: isAdmin
              ? "Admins can only act on user, premium and moderator accounts."
              : "Moderators can only act on regular user and premium accounts.",
          },
          { status: 403 },
        );
      }
    }

    // Aktion ausführen
    const previousState = sanitizeTargetState(target.toObject(), targetType);

    /**
     * Extended actions (temporary bans, warns, nickname/email changes,
     * force-logout …) need log metadata that the legacy ModLog writer cannot
     * store. When set, the entry is written through `logModerationAction`.
     */
    let extendedLogMetadata: Record<string, unknown> | null = null;
    let previousUsername: string | null = null;

    switch (action) {
      case "delete":
        if (targetType === "post") {
          const deletion = await deletePostAndCleanupReferences(
            String(target._id),
            reason,
            actorId,
          );
          if (!deletion.success) {
            return NextResponse.json(
              { error: deletion.error || "Failed to delete post" },
              { status: deletion.error === "Post not found" ? 404 : 500 },
            );
          }
          revalidatePath("/");
          revalidatePath("/posts");
          revalidatePath("/sitemap_uploads.xml");
          revalidatePath("/sitemap_tags.xml");
          revalidatePath("/sitemap_users.xml");
          revalidatePath("/sitemap_comments.xml");
          return NextResponse.json({
            success: true,
            message: "delete action completed successfully",
            deleted: deletion,
          });
        }

        await target.deleteOne();

        if (targetType === "comment") {
          const comment = target as typeof Comment.prototype;
          await CommentStatsService.updateStatsAfterCommentDeletion(
            (comment as any)._id.toString(),
            (comment as any).post,
            (comment as any).author,
          );
          revalidatePath("/sitemap_comments.xml");
        } else if (targetType === "tag") {
          revalidatePath("/sitemap_tags.xml");
        }
        break;
      case "ban": {
        if (targetType !== "user") {
          return NextResponse.json(
            { error: "Can only ban users" },
            { status: 400 },
          );
        }

        // Optional duration: "1d" | "7d" | "30d" | "custom" (+ `until`).
        // No duration at all → permanent ban (`bannedUntil: null`).
        const banPlan = calculateBanUntil(duration, until);
        if (!banPlan.ok) {
          return NextResponse.json({ error: banPlan.error }, { status: 400 });
        }

        const targetDoc = target as any;
        const currentModeration = readModerationState(targetDoc);
        const bannedAt = new Date();
        const nextVersion = nextSessionVersion(currentModeration);

        target.role = "banned";
        target.moderation = {
          ...currentModeration,
          bannedUntil: banPlan.until,
          banReason: reason,
          bannedAt,
          bannedBy: new mongoose.Types.ObjectId(actorId),
          // The notice belongs to the *next* sign-in after this ban ends.
          banNoticePending: false,
          // Any ban invalidates every session that already exists.
          sessionVersion: nextVersion,
        };
        await target.save();
        revalidatePath("/sitemap_users.xml");

        extendedLogMetadata = {
          duration: banPlan.label,
          bannedUntil: banPlan.until ? banPlan.until.toISOString() : null,
          bannedAt: bannedAt.toISOString(),
          bannedBy: actorId,
          permanent: banPlan.until === null,
          sessionVersion: nextVersion,
        };
        break;
      }
      case "unban": {
        if (targetType !== "user") {
          return NextResponse.json(
            { error: "Can only unban users" },
            { status: 400 },
          );
        }

        const targetDoc = target as any;
        const currentModeration = readModerationState(targetDoc);

        // Restore to a plain user — never to premium/moderator.
        target.role = "user";
        target.moderation = {
          ...currentModeration,
          // The ban no longer applies…
          bannedUntil: null,
          bannedBy: null,
          // …but the reason stays until the client acknowledges the notice
          // (POST /api/user/ban-notice), so the user can actually read it.
          banNoticePending: true,
        };
        await target.save();
        revalidatePath("/sitemap_users.xml");

        extendedLogMetadata = {
          duration: null,
          bannedUntil: null,
          bannedAt: currentModeration.bannedAt
            ? new Date(currentModeration.bannedAt).toISOString()
            : null,
          banNoticePending: true,
        };
        break;
      }
      case "warn": {
        if (targetType !== "user") {
          return NextResponse.json(
            { error: "Can only warn users" },
            { status: 400 },
          );
        }
        // No permission change — the reason alone is stored and shows up in
        // the user's moderation history. Nothing to save on the user document.
        extendedLogMetadata = { duration: null, warning: true };
        break;
      }
      case "nickname_change": {
        if (targetType !== "user") {
          return NextResponse.json(
            { error: "Can only change the nickname of users" },
            { status: 400 },
          );
        }

        const requested =
          typeof newUsername === "string" ? newUsername.trim() : "";

        // Same rules as registration (src/app/api/auth/register/route.ts).
        if (!USERNAME_PATTERN.test(requested)) {
          return NextResponse.json(
            {
              error:
                "Username must be 3-16 characters and may only contain letters, numbers, underscores and hyphens.",
            },
            { status: 400 },
          );
        }

        const targetDoc = target as any;
        if (requested === targetDoc.username) {
          return NextResponse.json(
            { error: "The new username is identical to the current one." },
            { status: 400 },
          );
        }

        const escaped = requested.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const taken = await User.findOne({
          _id: { $ne: targetDoc._id },
          username: { $regex: `^${escaped}$`, $options: "i" },
        }).select("_id username");
        if (taken) {
          return NextResponse.json(
            { error: "Username is already taken" },
            { status: 400 },
          );
        }

        previousUsername = targetDoc.username;
        targetDoc.username = requested;
        try {
          await targetDoc.save();
        } catch (saveError: any) {
          if (saveError?.code === 11000) {
            return NextResponse.json(
              { error: "Username is already taken" },
              { status: 400 },
            );
          }
          throw saveError;
        }
        revalidatePath("/sitemap_users.xml");

        extendedLogMetadata = {
          previousUsername,
          newUsername: requested,
          duration: null,
        };
        break;
      }
      case "email_delete": {
        if (targetType !== "user") {
          return NextResponse.json(
            { error: "Can only remove the email of user accounts" },
            { status: 400 },
          );
        }
        if (!isAdmin) {
          return NextResponse.json(
            { error: "Only admins can remove the email address of an account." },
            { status: 403 },
          );
        }

        const targetDoc = target as any;
        // The address itself is never written to the log.
        const hadEmail = Boolean(targetDoc.email);
        targetDoc.email = undefined;
        await targetDoc.save();

        extendedLogMetadata = {
          duration: null,
          emailRemoved: hadEmail,
          emailWasSet: hadEmail,
        };
        break;
      }
      case "password_reset": {
        if (targetType !== "user") {
          return NextResponse.json(
            { error: "Can only trigger a password reset for user accounts" },
            { status: 400 },
          );
        }
        if (!isAdmin) {
          return NextResponse.json(
            {
              error:
                "Only admins can trigger a password reset for another account.",
            },
            { status: 403 },
          );
        }

        const targetDoc = target as any;
        if (!targetDoc.email) {
          return NextResponse.json(
            {
              error:
                "This account has no email address, so no password reset mail can be sent.",
            },
            { status: 400 },
          );
        }

        // Same flow as POST /api/auth/forgot-password: only the hash is
        // stored, the plaintext token is never returned by this endpoint.
        const resetToken = crypto.randomBytes(32).toString("hex");
        targetDoc.resetPasswordToken = crypto
          .createHash("sha256")
          .update(resetToken)
          .digest("hex");
        targetDoc.resetPasswordExpires = new Date(Date.now() + 60 * 60 * 1000);
        await targetDoc.save();

        const baseUrl = process.env.NEXTAUTH_URL || "https://f0ck.org";
        const emailTemplate = getPasswordResetEmailTemplate(
          `${baseUrl}/reset-password?token=${resetToken}`,
          targetDoc.username || "User",
        );

        try {
          await sendEmail({
            to: targetDoc.email,
            subject: emailTemplate.subject,
            html: emailTemplate.html,
            text: emailTemplate.text,
          });
        } catch (emailError) {
          console.error(
            "[moderation] Failed to send admin-triggered password reset:",
            emailError,
          );
          // Do not leave a live token behind if the mail never left.
          targetDoc.resetPasswordToken = undefined;
          targetDoc.resetPasswordExpires = undefined;
          await targetDoc.save();
          return NextResponse.json(
            { error: "Failed to send the password reset email." },
            { status: 502 },
          );
        }

        extendedLogMetadata = { duration: null, resetEmailSent: true };
        break;
      }
      case "force_logout": {
        if (targetType !== "user") {
          return NextResponse.json(
            { error: "Can only force a logout for user accounts" },
            { status: 400 },
          );
        }

        const targetDoc = target as any;
        const currentModeration = readModerationState(targetDoc);
        const nextVersion = nextSessionVersion(currentModeration);

        target.moderation = {
          ...currentModeration,
          sessionVersion: nextVersion,
        };
        await target.save();

        extendedLogMetadata = {
          duration: null,
          sessionVersion: nextVersion,
          forcedLogout: true,
        };
        break;
      }
      case "approve":
        if (!target.status) {
          return NextResponse.json(
            { error: "Target cannot be approved" },
            { status: 400 },
          );
        }
        target.status = "approved";
        await target.save();
        revalidatePath("/sitemap_comments.xml");
        break;
      case "reject":
        if (!target.status) {
          return NextResponse.json(
            { error: "Target cannot be rejected" },
            { status: 400 },
          );
        }
        target.status = "rejected";
        await target.save();
        break;
      case "disableComments":
        if (targetType !== "post") {
          return NextResponse.json(
            { error: "Can only disable comments on posts" },
            { status: 400 },
          );
        }
        target.hasCommentsDisabled = true;
        await target.save();
        break;
      case "enableComments":
        if (targetType !== "post") {
          return NextResponse.json(
            { error: "Can only enable comments on posts" },
            { status: 400 },
          );
        }
        target.hasCommentsDisabled = false;
        await target.save();
        break;
      case "pin":
        await handlePinAction(targetId, session.user.id);
        return NextResponse.json({ success: true });
      case "unpin":
        await handleUnpinAction(targetId, session.user.id);
        return NextResponse.json({ success: true });
      case "regenerateThumbnail":
        if (targetType !== "post")
          return NextResponse.json(
            { error: "Only for posts" },
            { status: 400 },
          );
        await handleRegenerateThumbnail(target);
        break;
      case "role_change": {
        if (targetType !== "user") {
          return NextResponse.json(
            { error: "Can only change roles for users" },
            { status: 400 },
          );
        }
        if (
          !newRole ||
          !["user", "premium", "moderator", "admin", "banned"].includes(newRole)
        ) {
          return NextResponse.json(
            { error: "Invalid role specified" },
            { status: 400 },
          );
        }
        // Only admins can grant/revoke moderator or admin roles —
        // in both directions (current role and target role).
        const touchesStaffRole =
          newRole === "admin" ||
          newRole === "moderator" ||
          (target as any).role === "admin" ||
          (target as any).role === "moderator";
        if (touchesStaffRole && !isAdmin) {
          return NextResponse.json(
            { error: "Only admins can manage moderator roles" },
            { status: 403 },
          );
        }
        // Legacy rule: only admins manage admin roles (kept explicit).
        if (
          (newRole === "admin" || (target as any).role === "admin") &&
          !isAdmin
        ) {
          return NextResponse.json(
            { error: "Only admins can manage admin roles" },
            { status: 403 },
          );
        }
        // Never demote or ban the last remaining admin.
        if (
          (target as any).role === "admin" &&
          newRole !== "admin"
        ) {
          const adminCount = await User.countDocuments({ role: "admin" });
          if (adminCount <= 1) {
            return NextResponse.json(
              { error: "Cannot demote the last admin" },
              { status: 400 },
            );
          }
        }

        // Keep `moderation` consistent with the role: a "banned" role without
        // ban metadata would look like an expired temporary ban.
        const roleChangeTarget = target as any;
        const roleChangeModeration = readModerationState(roleChangeTarget);

        if (newRole === "banned") {
          const nextVersion = nextSessionVersion(roleChangeModeration);
          roleChangeTarget.moderation = {
            ...roleChangeModeration,
            bannedUntil: null,
            banReason: reason,
            bannedAt: new Date(),
            bannedBy: new mongoose.Types.ObjectId(actorId),
            banNoticePending: false,
            sessionVersion: nextVersion,
          };
          extendedLogMetadata = {
            duration: "permanent",
            bannedUntil: null,
            sessionVersion: nextVersion,
          };
        } else if (roleChangeTarget.role === "banned") {
          roleChangeTarget.moderation = {
            ...roleChangeModeration,
            bannedUntil: null,
            bannedBy: null,
            banNoticePending: true,
          };
          extendedLogMetadata = { duration: null, bannedUntil: null };
        }

        target.role = newRole;
        await target.save();
        revalidatePath("/sitemap_users.xml");
        break;
      }
      case "ignore":
        if (targetType !== "post" && targetType !== "comment") {
          return NextResponse.json(
            { error: "Can only clear reports for posts or comments" },
            { status: 400 },
          );
        }
        target.reports = [];
        await target.save();
        break;
      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }

    // Aktion loggen
    if (extendedLogMetadata) {
      // Extended user actions: metadata the closed ModLog schema cannot cast
      // (ban end date, new username, session version …).
      await logModerationAction({
        moderator: actorId,
        action,
        targetType,
        targetId: target._id,
        reason,
        metadata: {
          previousState,
          newState: target.isDeleted
            ? null
            : sanitizeTargetState(target.toObject(), targetType),
          ...extendedLogMetadata,
          autoTriggered: false,
        },
      });
    } else {
      const modLog = new ModLog({
        moderator: session.user.id,
        action,
        targetType,
        targetId: target._id,
        reason,
        metadata: {
          previousState,
          newState: target.isDeleted
            ? null
            : sanitizeTargetState(target.toObject(), targetType),
          // The legacy schema types `duration` as a number; never hand it a
          // string (that used to throw a CastError).
          duration: typeof duration === "number" ? duration : undefined,
          autoTriggered: false,
        },
      });

      await modLog.save();
    }

    // Revalidate relevant sitemaps based on action type
    if (action === "delete") {
      if (targetType === "post") {
        revalidatePath("/sitemap_uploads.xml");
      } else if (targetType === "comment") {
        revalidatePath("/sitemap_comments.xml");
      } else if (targetType === "tag") {
        revalidatePath("/sitemap_tags.xml");
      }
    }

    // For approve action on comments
    if (action === "approve" && targetType === "comment") {
      revalidatePath("/sitemap_comments.xml");
    }

    return NextResponse.json({
      success: true,
      message: `${action} action completed successfully`,
      // Extra, non-secret context for the extended user actions (ban end date,
      // new username, session version …) so the UI can confirm what happened.
      ...(extendedLogMetadata ? { metadata: extendedLogMetadata } : {}),
    });
  } catch (error) {
    console.error("Moderation action error:", error);
    return NextResponse.json(
      { error: "An error occurred" },
      { status: 500 },
    );
  }
}

async function handlePinAction(postId: string, userId: string): Promise<any> {
  try {
    // Setze zuerst alle anderen Posts zurück
    await Post.updateMany({ isPinned: true }, { $set: { isPinned: false } });

    // Finde den Post auf die gleiche Weise wie im Haupthandler
    let post;

    // Versuche zuerst, den Post durch seine MongoDB ObjectId zu finden
    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findByIdAndUpdate(
        postId,
        { $set: { isPinned: true } },
        { new: true },
      );
    }

    // Wenn nicht gefunden, versuche als numerische ID zu finden
    if (!post) {
      post = await Post.findOneAndUpdate(
        { id: parseInt(postId, 10) },
        { $set: { isPinned: true } },
        { new: true },
      );
    }

    if (!post) {
      throw new Error("Post not found");
    }

    // Erstelle einen Moderations-Log-Eintrag
    await ModLog.create({
      moderator: userId,
      action: "pin",
      targetType: "post",
      targetId: post._id,
      reason: "Post pinned to posts page",
    });

    return post;
  } catch (error) {
    console.error("Failed to pin post:", error);
    throw new Error("Failed to pin post");
  }
}

async function handleUnpinAction(postId: string, userId: string): Promise<any> {
  try {
    // Finde den Post mit der gleichen Logik wie oben
    let post;

    // Versuche zuerst, den Post durch seine MongoDB ObjectId zu finden
    if (mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findByIdAndUpdate(
        postId,
        { $set: { isPinned: false } },
        { new: true },
      );
    }

    // Wenn nicht gefunden, versuche als numerische ID zu finden
    if (!post) {
      post = await Post.findOneAndUpdate(
        { id: parseInt(postId, 10) },
        { $set: { isPinned: false } },
        { new: true },
      );
    }

    if (!post) {
      throw new Error("Post not found");
    }

    // Erstelle einen Moderations-Log-Eintrag
    await ModLog.create({
      moderator: userId,
      action: "unpin",
      targetType: "post",
      targetId: post._id,
      reason: "Post unpinned from posts page",
    });

    return post;
  } catch (error) {
    console.error("Failed to unpin post:", error);
    throw new Error("Failed to unpin post");
  }
}

async function handleRegenerateThumbnail(post: any) {
  try {
    const rawImagePath = String(post.imageUrl || "").replace(/^[/\\]+/, "");
    const safeImagePath = validateAndSanitizePath(rawImagePath);
    if (!safeImagePath) {
      throw new Error("Invalid post image path (failed sanitization)");
    }
    const originalPath = path.join(process.cwd(), "public", safeImagePath);
    const uploadBaseDir = path.join(process.cwd(), "public", "uploads");
    if (!isPathWithinBase(path.join(process.cwd(), "public"), originalPath)) {
      throw new Error("Post image path escapes public directory");
    }

    const rawThumbName = post.thumbnailUrl
      ? post.thumbnailUrl.split("/").pop()
      : `thumb_${post._id}.jpg`;
    const thumbnailFilename = path
      .basename(String(rawThumbName))
      .replace(/[^\w.-]/g, "_");
    const thumbnailPath = path.join(
      process.cwd(),
      "public",
      "uploads",
      "thumbnails",
      thumbnailFilename,
    );
    if (
      !isPathWithinBase(
        path.join(process.cwd(), "public", "uploads", "thumbnails"),
        thumbnailPath,
      )
    ) {
      throw new Error("Thumbnail path escapes thumbnails directory");
    }

    if (post.meta?.isVideo) {
      await generateVideoThumbnail(originalPath, thumbnailPath);
    } else {
      const fileBuffer = await fs.readFile(originalPath);
      const sharp = (await import("sharp")).default;
      await sharp(fileBuffer)
        .resize(400, 400, { fit: "cover", position: "centre" })
        .toFile(thumbnailPath);
    }

    // Update the post thumbnailUrl in the database
    post.thumbnailUrl = `/uploads/thumbnails/${thumbnailFilename}`;
    await post.save();

    console.log(`Thumbnail regenerated for post ${post._id}`);
  } catch (error) {
    console.error(
      `Failed to regenerate thumbnail for post ${post._id}:`,
      error,
    );
    throw error;
  }
}
