import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { ObjectId } from "mongodb";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Nur Admins können AD-Status ändern
    if (session.user.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden - Admin access required" },
        { status: 403 },
      );
    }

    const postId = parseInt((await params).id, 10);
    if (isNaN(postId)) {
      return NextResponse.json({ error: "Invalid post ID" }, { status: 400 });
    }

    const { isAd, reason } = await request.json();

    if (typeof isAd !== "boolean") {
      return NextResponse.json(
        { error: "isAd must be a boolean" },
        { status: 400 },
      );
    }

    // Verbindung herstellen (Mongoose managed die Connection, wir nutzen den nativen Treiber)
    const connection = await dbConnect();
    const db = connection?.db;

    if (!db) {
      throw new Error("Datenbankverbindung fehlgeschlagen");
    }

    // Prüfen, ob der Post existiert (Native Driver)
    const post = await db.collection("posts").findOne({ id: postId });

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // AD-Status aktualisieren (Native Driver)
    const result = await db.collection("posts").findOneAndUpdate(
      { id: postId },
      {
        $set: {
          isAd: isAd,
          // Wenn es ein AD wird, automatisch Kommentare deaktivieren
          hasCommentsDisabled: isAd ? true : post.hasCommentsDisabled,
        },
      },
      { returnDocument: "after" },
    );

    if (!result) {
      return NextResponse.json(
        { error: "Failed to update post" },
        { status: 500 },
      );
    }

    const updatedPost = result;

    // Moderation-Log erstellen (Native Driver)
    await db.collection("modlogs").insertOne({
      action: isAd ? "MARK_AS_AD" : "REMOVE_AD",
      targetType: "post",
      targetId: post._id, // MongoDB ObjectId
      moderator: new ObjectId(session.user.id), // Ensure ObjectId if stored as such
      reason:
        reason ||
        `${isAd ? "Marked as advertising" : "Removed from advertising"}`,
      metadata: {
        previousState: { isAd: post.isAd },
        newState: { isAd: isAd },
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    return NextResponse.json({
      success: true,
      isAd: updatedPost.isAd,
      commentsDisabled: updatedPost.hasCommentsDisabled,
    });
  } catch (error) {
    console.error("Error updating ad status:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
