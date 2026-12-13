import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import { NotificationService } from "@/lib/services/notificationService";
import mongoose from "mongoose";
import ModLog from "@/models/ModLog";
import { awardPoints } from "@/lib/premium-points-server";
import {
  likeGivenPointKey,
  likeReceivedPointKey,
} from "@/lib/premium-points";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const resolvedParams = await params;
    const postId = resolvedParams.id;
    await dbConnect();

    // Verbesserte Suche nach dem Post mit Überprüfung der ObjectId-Gültigkeit
    let post;

    // Prüfen, ob postId eine gültige MongoDB ObjectId ist
    if (mongoose.isValidObjectId(postId)) {
      post = await Post.findById(postId);
    }

    // Falls nicht gefunden, versuche als numerische ID zu finden
    if (!post) {
      const numericId = parseInt(postId, 10);
      if (!isNaN(numericId)) {
        post = await Post.findOne({ id: numericId });
      }
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Find user in database
    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Initialisiere Arrays, falls nicht vorhanden
    if (!user.likes) user.likes = [];
    if (!user.dislikes) user.dislikes = [];
    if (!post.stats)
      post.stats = {
        likes: 0,
        views: 0,
        comments: 0,
        favorites: 0,
        dislikes: 0,
      };
    if (!post.likedBy) post.likedBy = [];
    if (!post.dislikedBy) post.dislikedBy = [];

    // MongoDB _id als String für den Vergleich
    const postMongoId = post._id.toString();

    // Prüfe, ob der Post bereits geliked wurde
    const hasLiked = user.likes.some(
      (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
    );

    if (hasLiked) {
      // Der Post wurde bereits geliked, verweigere weitere Likes
      return NextResponse.json({
        liked: true,
        likeCount: post.stats.likes,
        message: "Post already liked",
      });
    }

    // Prüfe, ob der Benutzer den Post disliked hat, und entferne diesen Dislike
    const hasDisliked =
      user.dislikes &&
      user.dislikes.some(
        (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
      );
    if (hasDisliked) {
      // Dislike vom User entfernen
      const dislikeIndex = user.dislikes.findIndex(
        (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
      );
      if (dislikeIndex !== -1) {
        user.dislikes.splice(dislikeIndex, 1);
      }

      // Auch aus dem Post entfernen
      if (post.dislikedBy) {
        const userDislikeIndex = post.dislikedBy.indexOf(session.user.id);
        if (userDislikeIndex !== -1) {
          post.dislikedBy.splice(userDislikeIndex, 1);
        }
      }

      // Dislike-Zähler reduzieren
      post.stats.dislikes = Math.max(0, post.stats.dislikes - 1);
    }

    // Like zum Post und zum Benutzer hinzufügen
    post.likedBy.push(session.user.id);
    post.stats.likes += 1;

    // Speichere Like auch beim User
    user.likes.push(post._id);

    // Use transaction to prevent version conflicts
    const session_db = await mongoose.startSession();
    try {
      await session_db.withTransaction(async () => {
        await user.save({ session: session_db });
        await post.save({ session: session_db });

        // ModLog eintragen - direkte Implementierung statt Service-Aufruf
        await ModLog.create(
          [
            {
              moderator: session.user.id,
              action: "like",
              targetType: "post",
              targetId: post._id,
              reason: "User liked post",
              metadata: {
                postId: post._id,
                postTitle: post.title,
              },
            },
          ],
          { session: session_db },
        );
      });
    } finally {
      await session_db.endSession();
    }

    // Benachrichtigung an den Autor senden (outside transaction)
    if (post.author && post.author.toString() !== session.user.id) {
      await NotificationService.notifyPostLike(
        post._id.toString(),
        session.user.id,
      );
    }

    // Premium points (best-effort, after the like is committed): the giver
    // earns like_given, the post author like_received. Liking your own post
    // earns neither side. Unliking never claws points back, and the lifetime
    // idempotency keys stop unlike/re-like cycles from paying twice.
    const postAuthorId = post.author ? post.author.toString() : null;
    const isSelfLike = postAuthorId === session.user.id;
    await awardPoints(
      session.user.id,
      "like_given",
      { relatedType: "post", relatedId: postMongoId, actorId: session.user.id },
      likeGivenPointKey(postMongoId, session.user.id),
      { isSelfAction: isSelfLike },
    ).catch((error) =>
      console.warn(
        "Premium points award failed for like_given:",
        error instanceof Error ? error.message : "Unknown error",
      ),
    );
    if (postAuthorId && !isSelfLike) {
      await awardPoints(
        postAuthorId,
        "like_received",
        { relatedType: "post", relatedId: postMongoId, actorId: session.user.id },
        likeReceivedPointKey(postMongoId, session.user.id, postAuthorId),
      ).catch((error) =>
        console.warn(
          "Premium points award failed for like_received:",
          error instanceof Error ? error.message : "Unknown error",
        ),
      );
    }

    return NextResponse.json({
      liked: true,
      likeCount: post.stats.likes,
      dislikeCount: post.stats.dislikes,
    });
  } catch (error) {
    console.error("Error liking post:", error);
    return NextResponse.json({ error: "Error liking post" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    // Parameter korrekt auflösen
    const resolvedParams = await params;
    const postId = resolvedParams.id;

    await dbConnect();

    // Verbesserte Suche nach dem Post mit Überprüfung der ObjectId-Gültigkeit
    let post;

    // Prüfen, ob postId eine gültige MongoDB ObjectId ist
    if (mongoose.isValidObjectId(postId)) {
      post = await Post.findById(postId);
    }

    // Falls nicht gefunden, versuche als numerische ID zu finden
    if (!post) {
      const numericId = parseInt(postId, 10);
      if (!isNaN(numericId)) {
        post = await Post.findOne({ id: numericId });
      }
    }

    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    // Fetch user from database
    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Initialisiere likes-Array, falls nicht vorhanden
    if (!user.likes) {
      user.likes = [];
    }

    // MongoDB _id als String für den Vergleich
    const postMongoId = post._id.toString();

    // Prüfe, ob der Post geliked wurde
    const likeIndex = user.likes.findIndex(
      (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
    );
    const hasLiked = likeIndex !== -1;

    if (!hasLiked) {
      // Der Post wurde nicht geliked, es gibt nichts zu entfernen
      return NextResponse.json({
        liked: false,
        likeCount: post.stats?.likes || 0,
        message: "Post was not liked",
      });
    }

    // Like vom User entfernen
    user.likes.splice(likeIndex, 1);
    await user.save();

    // Auch aus dem Post entfernen, wenn vorhanden
    if (post.likedBy) {
      const userIndex = post.likedBy.indexOf(session.user.id);
      if (userIndex !== -1) {
        post.likedBy.splice(userIndex, 1);
      }
    }

    // Like-Zähler aktualisieren
    if (post.stats) {
      post.stats.likes = Math.max(0, (post.stats.likes || 0) - 1);
    }

    // Use transaction to prevent version conflicts
    const session_db = await mongoose.startSession();
    try {
      await session_db.withTransaction(async () => {
        await post.save({ session: session_db });

        // ModLog eintragen mit korrektem action Enum
        await ModLog.create(
          [
            {
              moderator: session.user.id,
              action: "like", // Korrektur von 'unlike' zu 'like'
              targetType: "post",
              targetId: post._id,
              reason: "User removed like from post",
              metadata: {
                postId: post._id,
                postTitle: post.title,
                removed: true, // Flag für Entfernung
              },
            },
          ],
          { session: session_db },
        );
      });
    } finally {
      await session_db.endSession();
    }

    return NextResponse.json({
      liked: false,
      likeCount: post.stats.likes,
      dislikeCount: post.stats.dislikes,
    });
  } catch (error) {
    console.error("Error unliking post:", error);
    return NextResponse.json({ error: "Error removing like" }, { status: 500 });
  }
}
