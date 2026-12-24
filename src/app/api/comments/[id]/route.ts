import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import User from "@/models/User";
import mongoose from "mongoose";
import { CommentStatsService } from "@/lib/services/commentStatsService";
import DOMPurify from "isomorphic-dompurify";
import { revalidatePath } from "next/cache";
import { commentEditBlock } from "@/lib/user-restrictions";
import { toPublicPremiumBadge } from "@/lib/public-post";

// DELETE /api/comments/[id]
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    // Ensure that params is already fully initialized
    const resolvedParams = await params;
    const id = resolvedParams.id;

    if (!id) {
      return NextResponse.json(
        { error: "Comment ID is required" },
        { status: 400 },
      );
    }

    console.log(`DELETE: Attempting to delete comment with ID: ${id}`);

    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 },
      );
    }

    await dbConnect();

    // Check if it is a valid MongoDB ID
    if (!id || typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id)) {
      console.error(`DELETE: Invalid comment ID format: ${id}`);
      return NextResponse.json(
        { error: "Invalid comment ID format" },
        { status: 400 },
      );
    }

    // Find comment
    const comment = await Comment.findById(id).populate(
      "author",
      "username avatar role",
    );
    if (!comment) {
      console.error(`DELETE: Comment not found with ID: ${id}`);
      return NextResponse.json({ error: "Comment not found" }, { status: 404 });
    }

    // Fetch user for role check
    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Check if user is the author or has admin/moderator rights
    console.log("Author check:", {
      commentAuthor: comment.author,
      sessionUserId: session.user.id,
      userRole: user.role,
    });

    const isAuthor =
      comment.author &&
      (comment.author._id
        ? comment.author._id.toString() === session.user.id
        : comment.author.toString() === session.user.id);
    const isModerator = user && ["moderator", "admin"].includes(user.role);

    console.log("Authorization result:", {
      isAuthor: isAuthor ? true : null,
      isModerator,
    });

    if (!isAuthor && !isModerator) {
      return NextResponse.json(
        { error: "Not authorized to delete this comment" },
        { status: 403 },
      );
    }

    // Save post ID and author ID before the comment is deleted
    const postId = comment.post;
    const authorId = comment.author;

    // Delete comment
    await Comment.findByIdAndDelete(id);

    // Update statistics
    await CommentStatsService.updateStatsAfterCommentDeletion(
      id,
      postId,
      authorId,
    );

    revalidatePath("/sitemap_comments.xml");

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting comment:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

// PATCH /api/comments/[id]
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const resolvedParams = await params;
    const id = resolvedParams.id;
    if (!id) {
      return NextResponse.json(
        { error: "Comment ID is required" },
        { status: 400 },
      );
    }

    console.log(`PATCH: Attempting to update comment with ID: ${id}`);

    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 },
      );
    }

    const body = await request.json();
    const { content } = body;

    if (!content) {
      return NextResponse.json(
        { error: "Content is required" },
        { status: 400 },
      );
    }

    await dbConnect();

    // Check if it is a valid MongoDB ID
    if (!id || typeof id !== "string" || !mongoose.Types.ObjectId.isValid(id)) {
      console.error(`PATCH: Invalid comment ID format: ${id}`);
      return NextResponse.json(
        { error: "Invalid comment ID format" },
        { status: 400 },
      );
    }

    // Find comment
    const comment = await Comment.findById(id).populate(
      "author",
      "username avatar role",
    );
    if (!comment) {
      console.error(`PATCH: Comment not found with ID: ${id}`);
      return NextResponse.json({ error: "Comment not found" }, { status: 404 });
    }

    // Fetch user for role check
    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Check if user has staff rights (may edit ANY comment) or is the author.
    // Staff explicitly includes `author: null` comments — legacy anonymous
    // comments and the anonymous-looking ad comment — so the owner can fix a
    // stale ad link. A normal user can only ever edit their own comment.
    const isStaff = ["moderator", "admin"].includes(user.role);
    const commentAuthorId = comment.author
      ? String((comment.author as any)?._id ?? comment.author)
      : "";
    const isAuthor =
      !!commentAuthorId && commentAuthorId === String(session.user.id);

    console.log("Authorization result:", {
      isAuthor,
      isStaff,
    });

    if (!isAuthor && !isStaff) {
      return NextResponse.json(
        { error: "Not authorized to edit this comment" },
        { status: 403 },
      );
    }

    // Editing is a comment write: an active comment ban blocks it exactly
    // like creating one (403 COMMENT_BANNED with the end instant). The ban
    // binds the proven editor identity — including staff editing someone
    // else's comment. Deleting an own comment (DELETE above) stays allowed.
    const editBlock = commentEditBlock(user.moderation ?? null);
    if (editBlock) {
      return NextResponse.json(editBlock, { status: 403 });
    }

    // Update comment — normalize line breaks exactly like POST/PATCH in
    // /api/comments so stored content stays consistent ("<br>" form).
    // Allowed tags: b/i/em/strong/a/p/br/u/s only. No RETURN_DOM,
    // no IN_PLACE, no extra attrs — output is rendered via React
    // elements (parseCommentFormatting), never dangerouslySetInnerHTML.
    const contentWithLineBreaks = content.replace(/\n/g, "<br>");
    const sanitizedContent = DOMPurify.sanitize(contentWithLineBreaks, {
      ALLOWED_TAGS: ["b", "i", "em", "strong", "a", "p", "br", "u", "s"],
      ALLOWED_ATTR: ["href", "title", "target"],
    });

    const updatedComment = await Comment.findByIdAndUpdate(
      id,
      { content: sanitizedContent },
      { new: true },
    ).populate("author", "username avatar role premium");

    revalidatePath("/sitemap_comments.xml");

    const safeUpdated =
      typeof (updatedComment as any).toObject === "function"
        ? (updatedComment as any).toObject()
        : updatedComment;
    if (safeUpdated?.author) {
      safeUpdated.author.premium = toPublicPremiumBadge(
        safeUpdated.author.role,
        safeUpdated.author.premium,
      );
    }
    return NextResponse.json(safeUpdated);
  } catch (error) {
    console.error("Error updating comment:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
