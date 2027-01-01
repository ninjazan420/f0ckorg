import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import ModLog from "@/models/ModLog";
import { requireStaff } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { healTagFollowersCount } from "@/lib/tag-counts";
import { validateRelations } from "@/lib/tag-relations";
import {
  normalizeTagDescription,
  tagDescriptionErrorMessage,
} from "@/lib/tag-description";

const TAG_TYPES = ["character", "copyright", "artist", "meta"] as const;

async function requireModeratorOrAdmin() {
  const auth = await requireStaff(["admin", "moderator"]);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  return null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await dbConnect();

    const tagId = (await params).id;

    // Find by ID or name
    const tag = await Tag.findOne({
      $or: [{ id: tagId }, { name: tagId.toLowerCase() }],
    });

    if (!tag) {
      return NextResponse.json({ error: "Tag not found" }, { status: 404 });
    }

    const plain = tag.toObject ? tag.toObject() : tag;
    const followersCount = await healTagFollowersCount(tag._id);
    return NextResponse.json({
      tag: { ...plain, followersCount },
    });
  } catch (error) {
    console.error("Error fetching tag:", error);
    return NextResponse.json({ error: "Failed to fetch tag" }, { status: 500 });
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authError = await requireModeratorOrAdmin();
    if (authError) return authError;

    await dbConnect();

    const tagId = (await params).id;
    const body = await request.json();

    // Find the tag
    const tag = await Tag.findOne({
      $or: [{ id: tagId }, { name: tagId.toLowerCase() }],
    });

    if (!tag) {
      return NextResponse.json({ error: "Tag not found" }, { status: 404 });
    }

    const previousState: Record<string, unknown> = {};
    const newState: Record<string, unknown> = {};

    // Update fields (validated — never trust client enums blindly)
    if (body.type !== undefined) {
      if (!(TAG_TYPES as readonly string[]).includes(body.type)) {
        return NextResponse.json(
          { error: `Invalid tag type. Allowed: ${TAG_TYPES.join(", ")}` },
          { status: 400 },
        );
      }
      previousState.type = tag.type;
      tag.type = body.type;
      newState.type = tag.type;
    }

    // Aliases / implications: same pure rules as the admin relations route.
    if (body.aliases !== undefined || body.implies !== undefined) {
      if (body.aliases !== undefined && !Array.isArray(body.aliases)) {
        return NextResponse.json(
          { error: "aliases must be an array" },
          { status: 400 },
        );
      }
      if (body.implies !== undefined && !Array.isArray(body.implies)) {
        return NextResponse.json(
          { error: "implies must be an array" },
          { status: 400 },
        );
      }

      const validation = validateRelations({
        tagName: tag.name,
        aliases: body.aliases !== undefined ? body.aliases : tag.aliases ?? [],
        implies: body.implies !== undefined ? body.implies : tag.implies ?? [],
      });

      if (!validation.ok) {
        return NextResponse.json(
          { error: "Invalid tag relations", errors: validation.errors },
          { status: 400 },
        );
      }

      previousState.aliases = [...(tag.aliases ?? [])];
      previousState.implies = [...(tag.implies ?? [])];
      tag.aliases = validation.aliases;
      tag.implies = validation.implies;
      newState.aliases = validation.aliases;
      newState.implies = validation.implies;
    }

    // Tag wiki text: plain text only (markup is stripped, never stored as
    // HTML), trimmed, length-capped. An empty string clears the description.
    if (body.description !== undefined) {
      const description = normalizeTagDescription(body.description);
      if (!description.ok) {
        return NextResponse.json(
          {
            error: tagDescriptionErrorMessage(description.error),
            code: description.error,
          },
          { status: 400 },
        );
      }
      previousState.description =
        typeof tag.description === "string" ? tag.description : "";
      tag.description = description.value;
      newState.description = description.value;
    }

    if (Object.keys(newState).length === 0) {
      return NextResponse.json(
        { error: "No valid fields to update" },
        { status: 400 },
      );
    }

    // Don't allow changing the name as it could break references

    await tag.save();

    try {
      const auth = await requireStaff(["admin", "moderator"]);
      const staffId = auth.ok ? auth.user.id : undefined;
      const changedFields = Object.keys(newState);
      await ModLog.create({
        moderator: staffId,
        action: "tag_type_change",
        targetType: "tag",
        targetId: tag._id,
        reason:
          changedFields.length === 1 && changedFields[0] === "description"
            ? "Moderation - tag description update"
            : "Moderation - tag type/relations/description update",
        metadata: { previousState, newState },
      });
    } catch (logError) {
      console.warn("Tag update not logged:", logError);
    }

    revalidatePath("/sitemap_tags.xml");
    revalidatePath(`/tag/${tag.name}`);

    return NextResponse.json({
      message: "Tag updated successfully",
      tag,
    });
  } catch (error) {
    console.error("Error updating tag:", error);
    return NextResponse.json(
      { error: "Failed to update tag" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const authError = await requireModeratorOrAdmin();
    if (authError) return authError;

    await dbConnect();

    const tagId = (await params).id;

    // Find the tag
    const tag = await Tag.findOne({
      $or: [{ id: tagId }, { name: tagId.toLowerCase() }],
    });

    if (!tag) {
      return NextResponse.json({ error: "Tag not found" }, { status: 404 });
    }

    // Delete the tag and pull it from every post: leaving orphan tag strings
    // behind made every post chip link to a 404 /tag/<name> URL.
    await mongoose.startSession().then(async (dbSession) => {
      try {
        await dbSession.withTransaction(async () => {
          await Post.updateMany(
            { tags: tag.name },
            { $pull: { tags: tag.name } },
            { session: dbSession },
          );
          await Tag.deleteOne({ _id: tag._id }, { session: dbSession });
        });
      } finally {
        await dbSession.endSession();
      }
    });

    revalidatePath("/sitemap_tags.xml");
    revalidatePath("/sitemap_uploads.xml");

    return NextResponse.json({
      message: "Tag deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting tag:", error);
    return NextResponse.json(
      { error: "Failed to delete tag" },
      { status: 500 },
    );
  }
}
