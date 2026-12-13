import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import ModLog from "@/models/ModLog";
import { NotificationService } from "@/lib/services/notificationService";
import mongoose from "mongoose";
import { awardPoints } from "@/lib/premium-points-server";
import {
  favoriteGivenPointKey,
  favoriteReceivedPointKey,
} from "@/lib/premium-points";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const resolvedParams = await params;
    const postIdOrNumericId = resolvedParams.id;

    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    // Find the post either by MongoDB _id or numerical id
    const post = await Post.findOne({
      $or: [
        {
          _id: mongoose.isValidObjectId(postIdOrNumericId)
            ? postIdOrNumericId
            : null,
        },
        { id: parseInt(postIdOrNumericId) || -1 },
      ],
    });

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Verwende immer die MongoDB _id für den Vergleich
    const postId = post._id.toString();

    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Check if user already favorited this post
    const alreadyFavorited =
      user.favorites &&
      user.favorites.some(
        (fav: mongoose.Types.ObjectId) => fav.toString() === postId,
      );

    if (alreadyFavorited) {
      return NextResponse.json({
        favorited: true,
        message: "Post already in favorites",
      });
    }

    // Add post to user's favorites
    if (!user.favorites) {
      user.favorites = [];
    }
    user.favorites.push(postId);

    // Increment favorites count on post
    post.stats.favorites = (post.stats.favorites || 0) + 1;

    // Use transaction to prevent version conflicts
    const session_db = await mongoose.startSession();
    try {
      await session_db.withTransaction(async () => {
        await user.save({ session: session_db });
        await post.save({ session: session_db });

        // Create ModLog entry
        await ModLog.create(
          [
            {
              moderator: session.user.id,
              action: "favorite",
              targetType: "post",
              targetId: post._id,
              reason: "User favorited post",
              metadata: {
                autoTriggered: true,
              },
            },
          ],
          { session: session_db },
        );
      });
    } finally {
      await session_db.endSession();
    }

    // Send notification to post author (implement this function)
    try {
      await NotificationService.notifyPostFavorite(postId, session.user.id);
    } catch (notifyError) {
      console.error("Error sending favorite notification:", notifyError);
    }

    // Premium points (best-effort, after the favorite is committed): the
    // giver earns favorite_given, the post author favorite_received.
    // Favoriting your own post earns neither side. Removing a favorite
    // never claws points back, and the lifetime idempotency keys stop
    // unfavorite/re-favorite cycles from paying twice.
    const postAuthorId = post.author ? post.author.toString() : null;
    const isSelfFavorite = postAuthorId === session.user.id;
    await awardPoints(
      session.user.id,
      "favorite_given",
      { relatedType: "post", relatedId: postId, actorId: session.user.id },
      favoriteGivenPointKey(postId, session.user.id),
      { isSelfAction: isSelfFavorite },
    ).catch((error) =>
      console.warn(
        "Premium points award failed for favorite_given:",
        error instanceof Error ? error.message : "Unknown error",
      ),
    );
    if (postAuthorId && !isSelfFavorite) {
      await awardPoints(
        postAuthorId,
        "favorite_received",
        { relatedType: "post", relatedId: postId, actorId: session.user.id },
        favoriteReceivedPointKey(postId, session.user.id, postAuthorId),
      ).catch((error) =>
        console.warn(
          "Premium points award failed for favorite_received:",
          error instanceof Error ? error.message : "Unknown error",
        ),
      );
    }

    return NextResponse.json({
      success: true,
      favorited: true,
      favoritesCount: post.stats.favorites,
      favoriteCount: post.stats.favorites,
    });
  } catch (error) {
    console.error("Error favoriting post:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

// Remove from favorites
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Parameter korrekt auflösen
    const resolvedParams = await params;
    const postId = resolvedParams.id;

    await dbConnect();

    // Improved search for the post with ObjectId validity check
    let post;

    // Check if postId is a valid MongoDB ObjectId
    if (mongoose.isValidObjectId(postId)) {
      post = await Post.findById(postId);
    }

    // If not found, try to find as numerical ID
    if (!post) {
      const numericId = parseInt(postId, 10);
      if (!isNaN(numericId)) {
        post = await Post.findOne({ id: numericId });
      }
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Finde den Benutzer
    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Überprüfe, ob der Benutzer den Post favorisiert hat
    if (!user.favorites) {
      user.favorites = [];
      return NextResponse.json({
        favorited: false,
        favoriteCount: post.stats?.favorites || 0,
      });
    }

    // Finde und entferne den Post aus den Favoriten des Benutzers
    const postMongoId = post._id.toString();
    const favoriteIndex = user.favorites.findIndex(
      (favId: mongoose.Types.ObjectId) => favId.toString() === postMongoId,
    );

    if (favoriteIndex !== -1) {
      // Post aus Favoriten entfernen
      user.favorites.splice(favoriteIndex, 1);

      // Aktualisiere den Post-Zähler
      if (!post.stats) {
        post.stats = { likes: 0, views: 0, comments: 0, favorites: 0 };
      }

      post.stats.favorites = Math.max(0, (post.stats.favorites || 0) - 1);

      // Use transaction to prevent version conflicts
      const session_db = await mongoose.startSession();
      try {
        await session_db.withTransaction(async () => {
          await user.save({ session: session_db });
          await post.save({ session: session_db });

          // Log entry with correct action
          await ModLog.create(
            [
              {
                moderator: session.user.id,
                action: "unfavorite",
                targetType: "post",
                targetId: post._id,
                reason: "User removed post from favorites",
                metadata: {
                  postId: post._id,
                  postTitle: post.title,
                  removed: true, // Indicates that it is a removal
                },
              },
            ],
            { session: session_db },
          );
        });
      } finally {
        await session_db.endSession();
      }
    }

    return NextResponse.json({
      favorited: false,
      favoriteCount: post.stats.favorites,
    });
  } catch (error) {
    console.error("Error removing favorite:", error);
    return NextResponse.json(
      { error: "Error removing favorite" },
      { status: 500 },
    );
  }
}
