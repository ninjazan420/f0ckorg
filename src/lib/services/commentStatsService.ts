import mongoose from "mongoose";
import Comment from "@/models/Comment";
import User from "@/models/User";
import Post from "@/models/Post";

/**
 * Service for managing comment statistics
 */
export class CommentStatsService {
  /**
   * Updates all comment statistics in the database
   */
  static async updateAllCommentStats(): Promise<void> {
    try {
      // Get all posts
      const posts = await mongoose.model("Post").find().select("_id");
      console.log(`Updating comment stats for ${posts.length} posts`);

      // Update statistics for each post
      for (const post of posts) {
        await this.updatePostCommentStats(post._id);
      }

      // Get all users
      const users = await mongoose.model("User").find().select("_id");
      console.log(`Updating comment stats for ${users.length} users`);

      // Update statistics for each user
      for (const user of users) {
        await this.updateUserCommentStats(user._id);
      }

      console.log("All comment stats updated successfully");
    } catch (error) {
      console.error("Error updating all comment stats:", error);
    }
  }
  /**
   * Updates comment statistics for a post
   * @param postId The ID of the post
   */
  static async updatePostCommentStats(
    postId: string | mongoose.Types.ObjectId,
  ): Promise<void> {
    try {
      if (!postId) return;

      const postObjectId =
        typeof postId === "string" && mongoose.Types.ObjectId.isValid(postId)
          ? new mongoose.Types.ObjectId(postId)
          : postId;

      // Count only approved comments
      const commentCount = await Comment.countDocuments({
        post: postObjectId,
        status: "approved",
      });

      // Update the comment statistics of the post
      await Post.findByIdAndUpdate(postObjectId, {
        "stats.comments": commentCount,
      });

      console.log(
        `Updated comment stats for post ${postId}: ${commentCount} comments`,
      );
    } catch (error) {
      console.error(
        `Error updating post comment stats for post ${postId}:`,
        error,
      );
    }
  }

  /**
   * Updates comment statistics for a user
   * @param userId The ID of the user
   */
  static async updateUserCommentStats(
    userId: string | mongoose.Types.ObjectId,
  ): Promise<void> {
    try {
      if (!userId) return;

      const userObjectId =
        typeof userId === "string" && mongoose.Types.ObjectId.isValid(userId)
          ? new mongoose.Types.ObjectId(userId)
          : userId;

      // Count only approved comments of the user
      const commentCount = await Comment.countDocuments({
        author: userObjectId,
        status: "approved",
      });

      // Get all comment IDs of the user
      const comments = await Comment.find({
        author: userObjectId,
        status: "approved",
      }).select("_id");

      const commentIds = comments.map((comment) => comment._id);

      // Update the user's comments array
      await User.findByIdAndUpdate(userObjectId, { comments: commentIds });

      console.log(
        `Updated comment stats for user ${userId}: ${commentCount} comments`,
      );
    } catch (error) {
      console.error(
        `Error updating user comment stats for user ${userId}:`,
        error,
      );
    }
  }

  /**
   * Updates comment statistics after deleting a comment
   * @param commentId The ID of the deleted comment
   * @param postId The ID of the post the comment belonged to
   * @param authorId The ID of the comment author
   */
  static async updateStatsAfterCommentDeletion(
    commentId: string | mongoose.Types.ObjectId,
    postId: string | mongoose.Types.ObjectId,
    authorId?: string | mongoose.Types.ObjectId,
  ): Promise<void> {
    try {
      // Update post statistics
      if (postId) {
        await this.updatePostCommentStats(postId);
      }

      // Update user statistics if author is present
      if (authorId) {
        await this.updateUserCommentStats(authorId);
      }
    } catch (error) {
      console.error(`Error updating stats after comment deletion:`, error);
    }
  }
}
