import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { revalidatePath } from "next/cache";
import fs from "fs/promises";
import path from "path";
import mongoose from "mongoose";

import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { logModerationAction } from "@/lib/services/moderationService";
import { USERNAME_PATTERN } from "@/lib/moderation";
import { avatarStaticUrl } from "@/lib/avatar";
import {
  canModerateUser,
  planRestriction,
  readAllRestrictions,
  RESTRICTION_FIELDS,
  type ModerationRestrictionState,
  type RestrictionKind,
} from "@/lib/user-restrictions";

export const dynamic = "force-dynamic";

/**
 * Time-boxed moderation pipelines for one profile.
 *
 * GET  — current upload/comment restriction state (staff only).
 * POST — apply or lift one of:
 *        suspend_uploads, lift_upload_suspension,
 *        ban_comments, lift_comment_ban,
 *        change_nickname, remove_banner, remove_avatar
 *
 * Every action writes a ModLog entry. Nothing here can act on an admin
 * account, on another moderator (unless the caller is an admin), or on the
 * caller's own account — the same hierarchy `/api/moderation/actions` uses.
 */

const MAX_REASON_LENGTH = 500;

const HEADER_URL_PREFIX = "/uploads/profile-headers/";

function isObjectIdString(value: unknown): value is string {
  return (
    typeof value === "string" && mongoose.Types.ObjectId.isValid(value.trim())
  );
}

/* ------------------------------------------------------------------ */
/* Stored-file resolution (never escapes the upload directories)       */
/* ------------------------------------------------------------------ */

/** `/uploads/profile-headers/x.png` → absolute path, or null. */
function resolveProfileHeaderPath(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string" || !url.startsWith(HEADER_URL_PREFIX)) {
    return null;
  }
  const base = path.resolve(process.cwd(), "public", "uploads", "profile-headers");
  const resolved = path.resolve(base, url.slice(HEADER_URL_PREFIX.length));
  if (!resolved.startsWith(base + path.sep)) return null;
  return resolved;
}

/** Any stored `/…` URL → absolute path inside `public/`, or null. */
function resolvePublicPath(url: string | null | undefined): string | null {
  if (!url || typeof url !== "string") return null;
  const publicDir = path.resolve(process.cwd(), "public");
  const resolved = path.resolve(
    publicDir,
    "." + (url.startsWith("/") ? url : "/" + url),
  );
  if (resolved !== publicDir && !resolved.startsWith(publicDir + path.sep)) {
    return null;
  }
  return resolved;
}

/** Best-effort delete: a missing file is not an error for the caller. */
async function removeFile(filePath: string | null): Promise<boolean> {
  if (!filePath) return false;
  try {
    await fs.unlink(filePath);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT") {
      console.warn("Could not delete stored file:", error);
    }
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Target lookup                                                       */
/* ------------------------------------------------------------------ */

interface TargetUser {
  _id: mongoose.Types.ObjectId;
  username: string;
  role: string;
  avatar?: string | null;
  profileTheme?: { headerUrl?: string | null } | null;
  moderation?: ModerationRestrictionState | null;
}

async function findTarget(username: string): Promise<TargetUser | null> {
  const lookup = username.trim();
  if (!lookup || lookup.length > 100) return null;

  const select = "username role avatar profileTheme moderation";

  if (isObjectIdString(lookup)) {
    const byId = await User.findById(lookup.trim()).select(select).lean();
    if (byId) return byId as unknown as TargetUser;
  }

  const escaped = lookup.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const exact = await User.findOne({ username: lookup }).select(select).lean();
  if (exact) return exact as unknown as TargetUser;

  const loose = await User.findOne({
    username: { $regex: `^${escaped}$`, $options: "i" },
  })
    .select(select)
    .lean();

  return (loose as unknown as TargetUser) ?? null;
}

function restrictionsOf(target: TargetUser) {
  return readAllRestrictions(target.moderation ?? null);
}

function revalidateProfile(username: string): void {
  if (!username) return;
  revalidatePath(`/user/${encodeURIComponent(username)}`);
}

/* ------------------------------------------------------------------ */
/* GET                                                                 */
/* ------------------------------------------------------------------ */

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!["moderator", "admin"].includes(session.user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { username } = await params;
    await dbConnect();

    const target = await findTarget(typeof username === "string" ? username : "");
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const permission = canModerateUser(
      { id: session.user.id, role: session.user.role },
      { id: target._id.toString(), role: target.role },
    );

    const restrictions = restrictionsOf(target);

    return NextResponse.json({
      success: true,
      target: {
        id: target._id.toString(),
        username: target.username,
        role: target.role,
      },
      restrictions,
      capabilities: {
        canAct: permission.allowed,
        blockedReason: permission.reason,
      },
    });
  } catch (error) {
    console.error("Error reading user restrictions:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/* ------------------------------------------------------------------ */
/* POST                                                                */
/* ------------------------------------------------------------------ */

const ACTIONS = [
  "suspend_uploads",
  "lift_upload_suspension",
  "ban_comments",
  "lift_comment_ban",
  "change_nickname",
  "remove_banner",
  "remove_avatar",
] as const;

type Action = (typeof ACTIONS)[number];

function isAction(value: unknown): value is Action {
  return typeof value === "string" && (ACTIONS as readonly string[]).includes(value);
}

/** Split an action into the pipeline it touches (null for self-contained ones). */
function restrictionKindForAction(action: Action): RestrictionKind | null {
  if (action === "suspend_uploads" || action === "lift_upload_suspension") {
    return "uploads";
  }
  if (action === "ban_comments" || action === "lift_comment_ban") {
    return "comments";
  }
  return null;
}

function isLiftAction(action: Action): boolean {
  return action === "lift_upload_suspension" || action === "lift_comment_ban";
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!["moderator", "admin"].includes(session.user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { username } = await params;

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 },
      );
    }

    const action = body.action;
    if (!isAction(action)) {
      return NextResponse.json(
        { error: `action must be one of: ${ACTIONS.join(", ")}` },
        { status: 400 },
      );
    }

    const rawReason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!rawReason) {
      return NextResponse.json(
        { error: "A reason is required for every moderation action." },
        { status: 400 },
      );
    }
    if (rawReason.length > MAX_REASON_LENGTH) {
      return NextResponse.json(
        { error: `Reason too long (max ${MAX_REASON_LENGTH} characters).` },
        { status: 400 },
      );
    }
    const reason = rawReason;

    const kind = restrictionKindForAction(action);

    // Duration is only meaningful for the two suspension actions.
    const plan = kind && !isLiftAction(action)
      ? planRestriction(body.duration)
      : null;

    if (plan && !plan.ok) {
      return NextResponse.json({ error: plan.error }, { status: 400 });
    }

    await dbConnect();

    const target = await findTarget(typeof username === "string" ? username : "");
    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const permission = canModerateUser(
      { id: session.user.id, role: session.user.role },
      { id: target._id.toString(), role: target.role },
    );
    if (!permission.allowed) {
      return NextResponse.json(
        { error: permission.reason ?? "Forbidden" },
        { status: 403 },
      );
    }

    const actorId = session.user.id;
    const now = new Date();
    let metadata: Record<string, unknown> = { restriction: kind ?? null };

    switch (action) {
      case "suspend_uploads":
      case "ban_comments": {
        if (!plan || !plan.ok || !kind) {
          return NextResponse.json(
            { error: "Invalid duration" },
            { status: 400 },
          );
        }

        const fields = RESTRICTION_FIELDS[kind];
        await User.updateOne(
          { _id: target._id },
          {
            $set: {
              [`moderation.${fields.until}`]: plan.until,
              [`moderation.${fields.permanent}`]: plan.permanent,
              [`moderation.${fields.reason}`]: reason,
              [`moderation.${fields.by}`]: new mongoose.Types.ObjectId(actorId),
              [`moderation.${fields.setAt}`]: now,
            },
          },
        );

        const expiresAt = plan.permanent ? null : plan.until.toISOString();
        metadata = {
          restriction: kind,
          duration: plan.label,
          // `until` is what the history endpoint surfaces; `expiresAt` keeps
          // the wording of the moderation log stable for other readers.
          until: expiresAt,
          expiresAt,
          permanent: plan.permanent,
        };
        break;
      }

      case "lift_upload_suspension":
      case "lift_comment_ban": {
        if (!kind) {
          return NextResponse.json({ error: "Invalid action" }, { status: 400 });
        }

        const fields = RESTRICTION_FIELDS[kind];
        await User.updateOne(
          { _id: target._id },
          {
            $set: {
              [`moderation.${fields.until}`]: null,
              [`moderation.${fields.permanent}`]: false,
              [`moderation.${fields.reason}`]: null,
              [`moderation.${fields.by}`]: null,
            },
          },
        );

        metadata = {
          restriction: kind,
          duration: null,
          until: null,
          expiresAt: null,
          permanent: false,
        };
        break;
      }

      case "change_nickname": {
        const requested =
          typeof body.newUsername === "string" ? body.newUsername.trim() : "";

        if (!USERNAME_PATTERN.test(requested)) {
          return NextResponse.json(
            {
              error:
                "Username must be 3-16 characters and may only contain letters, numbers, underscores and hyphens.",
            },
            { status: 400 },
          );
        }

        if (requested === target.username) {
          return NextResponse.json(
            { error: "The new username is identical to the current one." },
            { status: 400 },
          );
        }

        const escaped = requested.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const taken = await User.findOne({
          _id: { $ne: target._id },
          username: { $regex: `^${escaped}$`, $options: "i" },
        })
          .select("_id")
          .lean();
        if (taken) {
          return NextResponse.json(
            { error: "Username is already taken" },
            { status: 400 },
          );
        }

        try {
          await User.updateOne(
            { _id: target._id },
            {
              $set: {
                username: requested,
                "moderation.nicknameChangedByStaffAt": now,
                "moderation.nicknameChangedByStaffBy": new mongoose.Types.ObjectId(
                  actorId,
                ),
              },
            },
          );
        } catch (saveError: unknown) {
          if ((saveError as { code?: number })?.code === 11000) {
            return NextResponse.json(
              { error: "Username is already taken" },
              { status: 400 },
            );
          }
          throw saveError;
        }

        // The old URL is gone and the new one appeared: refresh both.
        revalidateProfile(target.username);
        revalidateProfile(requested);
        revalidatePath("/sitemap_users.xml");

        metadata = {
          previousUsername: target.username,
          newUsername: requested,
          duration: null,
        };

        return await respond(action, target, metadata, reason, actorId, {
          previousUsername: target.username,
          newUsername: requested,
        });
      }

      case "remove_banner": {
        const headerUrl = target.profileTheme?.headerUrl ?? null;
        if (!headerUrl) {
          return NextResponse.json(
            { error: "This account has no profile banner." },
            { status: 400 },
          );
        }

        // Clear the reference first, then the file: an orphaned file on disk is
        // harmless, a stored URL pointing at a deleted file is not.
        await User.updateOne(
          { _id: target._id },
          {
            $set: {
              "profileTheme.headerUrl": null,
              "moderation.bannerRemovedByStaffAt": now,
            },
          },
        );

        const removed = await removeFile(resolveProfileHeaderPath(headerUrl));
        if (!removed) {
          console.warn(
            `Profile banner file could not be deleted for user ${target._id}: ${headerUrl}`,
          );
        }
        revalidateProfile(target.username);

        metadata = { removedUrl: headerUrl, fileDeleted: removed, duration: null };
        break;
      }

      case "remove_avatar": {
        const avatarUrl = target.avatar ?? null;
        if (!avatarUrl || avatarUrl.includes("defaultavatar")) {
          return NextResponse.json(
            { error: "This account has no custom avatar." },
            { status: 400 },
          );
        }

        // Clear the reference first, then the file (see remove_banner).
        await User.updateOne(
          { _id: target._id },
          {
            $set: {
              avatar: null,
              "moderation.avatarRemovedByStaffAt": now,
            },
          },
        );

        const removed = await removeFile(resolvePublicPath(avatarUrl));
        // Animated avatars carry a static poster next to the original.
        const staticUrl = avatarStaticUrl(avatarUrl);
        if (staticUrl) await removeFile(resolvePublicPath(staticUrl));

        revalidateProfile(target.username);
        revalidatePath("/sitemap_users.xml");

        metadata = { removedUrl: avatarUrl, fileDeleted: removed, duration: null };
        break;
      }
    }

    return await respond(action, target, metadata, reason, actorId);
  } catch (error) {
    console.error("Error applying user restriction:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/**
 * Writes the ModLog entry and returns the fresh restriction state, so the
 * panel can update without a second round trip.
 */
async function respond(
  action: Action,
  target: TargetUser,
  metadata: Record<string, unknown>,
  reason: string,
  actorId: string,
  extra: Record<string, unknown> = {},
) {
  await logModerationAction({
    moderator: actorId,
    action,
    targetType: "user",
    targetId: target._id,
    reason,
    metadata: { ...metadata, autoTriggered: false },
  });

  // Re-read instead of trusting the write: the document is the source of truth.
  const fresh = await User.findById(target._id)
    .select("moderation")
    .lean<{ moderation?: ModerationRestrictionState | null }>();

  const restrictions = readAllRestrictions(fresh?.moderation ?? null);

  return NextResponse.json({
    success: true,
    target: {
      id: target._id.toString(),
      username: (extra.newUsername as string) ?? target.username,
      role: target.role,
    },
    restrictions,
    ...extra,
  });
}
