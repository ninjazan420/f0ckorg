import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Tag from "@/models/Tag";
import mongoose from "mongoose";
import { isToday, isThisWeek } from "@/lib/timezone";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 },
      );
    }

    await dbConnect();

    const resolvedParams = await params;
    const postId = resolvedParams.id;

    const { tags } = await request.json();

    if (!Array.isArray(tags)) {
      return NextResponse.json(
        { error: "Tags must be an array" },
        { status: 400 },
      );
    }

    // Find the post
    let post;
    const numericPostId = parseInt(postId, 10);

    if (!isNaN(numericPostId)) {
      post = await Post.findOne({ id: numericPostId });
      if (!post) {
        post = await Post.findOne({ numericId: numericPostId });
      }
    }

    if (!post && mongoose.Types.ObjectId.isValid(postId)) {
      post = await Post.findById(postId);
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Only the author and staff may change a post's tags. A bare session is
    // not enough: without this check any registered user could rewrite any
    // post's tags (and the global tag counters) board-wide. The author is
    // either the raw ObjectId or a populated user document, as in comments.
    const postAuthor = post.author as { _id?: { toString(): string }; toString(): string } | null;
    const isAuthor =
      !!postAuthor &&
      (postAuthor._id
        ? postAuthor._id.toString() === session.user.id
        : postAuthor.toString() === session.user.id);
    const isStaff = ["admin", "moderator"].includes(session.user.role || "");
    if (!isAuthor && !isStaff) {
      return NextResponse.json(
        { error: "You can only edit tags on your own uploads" },
        { status: 403 },
      );
    }

    // Normalize all incoming tags first, dedupe
    const normalizedIncoming = [
      ...new Set(
        (tags as unknown[])
          .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
          .map((t) => t.toLowerCase().trim().replace(/\s+/g, "_"))
          .filter((t) => t.length >= 2 && t.length <= 30),
      ),
    ];

    const oldTags: string[] = Array.isArray(post.tags)
      ? post.tags.map((t: unknown) => (typeof t === "string" ? t : String((t as any)?.name || t)))
      : [];

    // Ensure every tag has a Tag document (never drop a tag on doc failure)
    for (const tagName of normalizedIncoming) {
      try {
        const existing = await Tag.findOne({ name: tagName });
        if (!existing) {
          try {
            await Tag.create({
              id: tagName,
              name: tagName,
              type: null,
              postsCount: 0,
              newPostsToday: 0,
              newPostsThisWeek: 0,
            });
            revalidatePath("/sitemap_tags.xml");
          } catch (createErr: any) {
            // Duplicate key race — tag was created in parallel, continue
            if (createErr?.code !== 11000) {
              console.error("Error creating tag doc:", tagName, createErr?.message);
            }
          }
        }
      } catch (err) {
        console.error("Error ensuring tag doc:", tagName, err);
      }
    }

    // Update counters: increment for newly added tags
    const addedTags = normalizedIncoming.filter((t) => !oldTags.includes(t));
    const removedTags = oldTags.filter((t) => !normalizedIncoming.includes(t));

    for (const tagName of addedTags) {
      try {
        await Tag.findOneAndUpdate(
          { name: tagName },
          { $inc: { postsCount: 1, newPostsToday: 1, newPostsThisWeek: 1 } },
        );
      } catch (err) {
        console.error("Error incrementing tag:", tagName, err);
      }
    }

    const postCreatedAt = post.createdAt;
    for (const tagName of removedTags) {
      try {
        const update: Record<string, number> = { postsCount: -1 };
        if (isToday(postCreatedAt)) update.newPostsToday = -1;
        if (isThisWeek(postCreatedAt)) update.newPostsThisWeek = -1;
        await Tag.findOneAndUpdate({ name: tagName }, { $inc: update });
      } catch (err) {
        console.error("Error decrementing tag:", tagName, err);
      }
    }

    // Save tags on post — use updateOne with $set because
    // Mongoose document.save() does not reliably detect array
    // replacement as a modification (isModified returns false).
    // updateOne provably persists the tags.
    await Post.updateOne(
      { _id: post._id },
      { $set: { tags: normalizedIncoming } },
    );

    // Verify what was actually saved
    const savedPost = await Post.findById(post._id).select("tags").lean() as { tags?: string[] } | null;
    const savedTags = savedPost?.tags || [];

    // Build response with tag details
    const tagDocs = await Tag.find({ name: { $in: savedTags } }).lean();
    const tagMap = new Map(tagDocs.map((t: any) => [t.name, t]));
    const updatedTags = savedTags.map((tagName: string) => {
      const tag = tagMap.get(tagName) as any;
      return {
        id: tag?.id || tag?._id?.toString() || tagName,
        name: tagName,
        type: tag?.type ?? null,
        count: tag?.postsCount || 0,
      };
    });

    return NextResponse.json({
      success: true,
      message: "Tags updated successfully",
      tags: updatedTags,
    });
  } catch (error) {
    console.error("Error updating tags:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
