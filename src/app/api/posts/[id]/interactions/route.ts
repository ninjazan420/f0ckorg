import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import User from "@/models/User";
import { NotificationService } from "@/lib/services/notificationService";
import mongoose from "mongoose";
import ModLog from "@/models/ModLog";

// Shared function to find a post
async function findPost(postId: string) {
  let post;

  if (mongoose.isValidObjectId(postId)) {
    post = await Post.findById(postId);
  }

  if (!post) {
    const numericId = parseInt(postId, 10);
    if (!isNaN(numericId)) {
      post = await Post.findOne({ id: numericId });
    }
  }

  return post;
}

// Shared function for logging
async function createInteractionLog(
  userId: string,
  action: string,
  post: any,
  removed: boolean = false,
) {
  return ModLog.create({
    moderator: userId,
    action,
    targetType: "post",
    targetId: post._id,
    reason: `User ${removed ? "removed" : ""} ${action} ${removed ? "from" : ""} post`,
    metadata: {
      postId: post._id,
      postTitle: post.title,
      removed,
    },
  });
}

// Handler for all interactions (POST/DELETE with type parameter)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { type, remove = false } = await request.json();

    if (!["like", "dislike", "favorite"].includes(type)) {
      return NextResponse.json(
        { error: "Invalid interaction type" },
        { status: 400 },
      );
    }

    const resolvedParams = await params;
    const postId = resolvedParams.id;

    await dbConnect();

    const post = await findPost(postId);
    if (!post) {
      return NextResponse.json({ error: "Post not found" }, { status: 404 });
    }

    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const postMongoId = post._id.toString();

    // Handle specific interaction type
    if (type === "like") {
      return await handleLikeInteraction(
        user,
        post,
        postMongoId,
        session.user.id,
        remove,
      );
    } else if (type === "dislike") {
      return await handleDislikeInteraction(
        user,
        post,
        postMongoId,
        session.user.id,
        remove,
      );
    } else if (type === "favorite") {
      return await handleFavoriteInteraction(
        user,
        post,
        postMongoId,
        session.user.id,
        remove,
      );
    }
  } catch (error) {
    console.error(`Error handling interaction:`, error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

async function handleLikeInteraction(
  user: any,
  post: any,
  postMongoId: string,
  userId: string,
  remove: boolean,
) {
  // Initialize required arrays
  if (!user.likes) user.likes = [];
  if (!post.stats)
    post.stats = { likes: 0, views: 0, comments: 0, favorites: 0, dislikes: 0 };
  if (!post.likedBy) post.likedBy = [];

  const hasLiked = user.likes.some(
    (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
  );

  if (remove) {
    // Remove like
    if (!hasLiked) {
      return NextResponse.json({
        liked: false,
        dislikeCount: post.stats.dislikes,
        message: "Post was not liked",
      });
    }

    // Remove like from user
    const likeIndex = user.likes.findIndex(
      (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
    );
    user.likes.splice(likeIndex, 1);

    // Also remove from post
    if (post.likedBy) {
      const userIndex = post.likedBy.indexOf(userId);
      if (userIndex !== -1) {
        post.likedBy.splice(userIndex, 1);
      }
    }

    // Update like counter
    post.stats.likes = Math.max(0, (post.stats.likes || 0) - 1);

    // Use transaction to prevent version conflicts
    const session_db = await mongoose.startSession();
    try {
      await session_db.withTransaction(async () => {
        await user.save({ session: session_db });
        await post.save({ session: session_db });

        // Log action
        await ModLog.create(
          [
            {
              moderator: userId,
              action: "like",
              targetType: "post",
              targetId: post._id,
              reason: "User removed like from post",
              metadata: {
                postId: post._id,
                postTitle: post.title,
                removed: true,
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
      dislikeCount: post.stats.dislikes,
    });
  } else {
    // Add like
    if (hasLiked) {
      return NextResponse.json({
        liked: true,
        dislikeCount: post.stats.dislikes,
        message: "Post already liked",
      });
    }

    // If post was previously disliked, remove dislike
    if (user.dislikes) {
      const dislikeIndex = user.dislikes.findIndex(
        (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
      );
      if (dislikeIndex !== -1) {
        // Remove dislike
        user.dislikes.splice(dislikeIndex, 1);

        // Also remove from post
        if (post.dislikedBy) {
          const userDislikeIndex = post.dislikedBy.indexOf(userId);
          if (userDislikeIndex !== -1) {
            post.dislikedBy.splice(userDislikeIndex, 1);
          }
        }

        // Reduce dislike counter
        post.stats.dislikes = Math.max(0, (post.stats.dislikes || 0) - 1);
      }
    }

    // Add like to post and user
    post.likedBy.push(userId);
    post.stats.likes += 1;

    // Save like for user
    user.likes.push(post._id);

    // Use transaction to prevent version conflicts
    const session_db = await mongoose.startSession();
    try {
      await session_db.withTransaction(async () => {
        await user.save({ session: session_db });
        await post.save({ session: session_db });

        // Log action
        await ModLog.create(
          [
            {
              moderator: userId,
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

    // Send notification to author (outside transaction)
    if (post.author && post.author.toString() !== userId) {
      await NotificationService.notifyPostLike(post._id.toString(), userId);
    }

    return NextResponse.json({
      liked: true,
      dislikeCount: post.stats.dislikes,
    });
  }
}

async function handleDislikeInteraction(
  user: any,
  post: any,
  postMongoId: string,
  userId: string,
  remove: boolean,
) {
  // Initialize arrays if needed
  if (!user.dislikes) user.dislikes = [];
  if (!post.dislikedBy) post.dislikedBy = [];
  if (!post.stats)
    post.stats = { likes: 0, views: 0, comments: 0, favorites: 0, dislikes: 0 };
  if (!post.stats.dislikes) post.stats.dislikes = 0;

  // Check if user has already disliked the post
  const hasDisliked = user.dislikes.some(
    (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
  );

  if (remove) {
    // Remove dislike
    if (!hasDisliked) {
      return NextResponse.json({
        disliked: false,
        likeCount: post.stats.likes,
        message: "Post was not disliked",
      });
    }

    const dislikeIndex = user.dislikes.findIndex(
      (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
    );
    user.dislikes.splice(dislikeIndex, 1);

    // Remove from post
    if (post.dislikedBy) {
      const userIndex = post.dislikedBy.indexOf(userId);
      if (userIndex !== -1) {
        post.dislikedBy.splice(userIndex, 1);
      }
    }

    // Reduce dislike counter
    post.stats.dislikes = Math.max(0, post.stats.dislikes - 1);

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
              moderator: userId,
              action: "dislike",
              targetType: "post",
              targetId: post._id,
              reason: "User removed dislike from post",
              metadata: {
                postId: post._id,
                postTitle: post.title,
                removed: true,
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
      disliked: false,
      likeCount: post.stats.likes,
    });
  } else {
    // Add dislike
    if (hasDisliked) {
      return NextResponse.json({
        disliked: true,
        likeCount: post.stats.likes,
        message: "Post already disliked",
      });
    }

    // Check if user liked the post, and remove that like
    if (user.likes) {
      const likeIndex = user.likes.findIndex(
        (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
      );
      if (likeIndex !== -1) {
        // Remove like
        user.likes.splice(likeIndex, 1);

        // Also remove from post
        if (post.likedBy) {
          const userLikeIndex = post.likedBy.indexOf(userId);
          if (userLikeIndex !== -1) {
            post.likedBy.splice(userLikeIndex, 1);
          }
        }

        // Reduce like counter
        post.stats.likes = Math.max(0, (post.stats.likes || 0) - 1);
      }
    }

    // Add dislike
    user.dislikes.push(post._id);
    post.dislikedBy.push(userId);
    post.stats.dislikes += 1;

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
              moderator: userId,
              action: "dislike",
              targetType: "post",
              targetId: post._id,
              reason: "User disliked post",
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

    return NextResponse.json({
      disliked: true,
      likeCount: post.stats.likes,
    });
  }
}

async function handleFavoriteInteraction(
  user: any,
  post: any,
  postMongoId: string,
  userId: string,
  remove: boolean,
) {
  // Initialize favorites array if not present
  if (!user.favorites) user.favorites = [];
  if (!post.stats)
    post.stats = { likes: 0, views: 0, comments: 0, favorites: 0, dislikes: 0 };
  if (!post.stats.favorites) post.stats.favorites = 0;

  // Check if post is already favorited
  const hasFavorited = user.favorites.some(
    (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
  );

  if (remove) {
    // If not favorited, exit
    if (!hasFavorited) {
      return NextResponse.json({
        favorited: false,
        favoriteCount: post.stats.favorites,
        message: "Post not in favorites",
      });
    }

    // Remove favorite
    const favoriteIndex = user.favorites.findIndex(
      (id: mongoose.Types.ObjectId) => id.toString() === postMongoId,
    );
    user.favorites.splice(favoriteIndex, 1);

    // Reduce counter
    post.stats.favorites = Math.max(0, post.stats.favorites - 1);

    await user.save();
    await post.save();

    // Create ModLog
    await ModLog.create({
      moderator: userId,
      action: "favorite",
      targetType: "post",
      targetId: post._id,
      reason: "User removed post from favorites",
      metadata: {
        postId: post._id,
        postTitle: post.title,
        removed: true,
      },
    });

    return NextResponse.json({
      favorited: false,
      favoriteCount: post.stats.favorites,
    });
  } else {
    // Add favorite
    if (hasFavorited) {
      return NextResponse.json({
        favorited: true,
        favoriteCount: post.stats.favorites,
        message: "Post already in favorites",
      });
    }

    // Add favorite
    user.favorites.push(post._id);

    // Increment counter
    post.stats.favorites = (post.stats.favorites || 0) + 1;

    // Use transaction to prevent version conflicts
    const session_db = await mongoose.startSession();
    try {
      await session_db.withTransaction(async () => {
        await user.save({ session: session_db });
        await post.save({ session: session_db });

        // Create ModLog
        await ModLog.create(
          [
            {
              moderator: userId,
              action: "favorite",
              targetType: "post",
              targetId: post._id,
              reason: "User favorited post",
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

    // Send notification
    try {
      await NotificationService.notifyPostFavorite(postMongoId, userId);
    } catch (notifyError) {
      console.error("Error sending favorite notification:", notifyError);
    }

    return NextResponse.json({
      favorited: true,
      favoriteCount: post.stats.favorites,
    });
  }
}
