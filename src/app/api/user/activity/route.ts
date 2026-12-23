import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Comment from "@/models/Comment";
import Post from "@/models/Post";
import User from "@/models/User";
import { getCanonicalPostId } from "@/lib/post-id";
import {
  likeActivityLabel,
  mediaKindEmoji,
  resolvePostMediaKind,
  uploadActivityLabel,
} from "@/lib/media-utils";
import { toObjectIdList, userPostScopeMatch } from "@/lib/user-uploads";

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    // Uploads-Scope: author-Match UND Array-Referenzen (Post stand mal NUR
    // im uploads-Array — siehe src/lib/user-uploads.ts). Dedup passiert in
    // MongoDB selbst, ein $or-Zweig matcht ein Dokument höchstens einmal.
    const uploader = await User.findById(session.user.id)
      .select("uploads")
      .lean();
    const uploadIds = toObjectIdList(uploader?.uploads);
    const postScope = userPostScopeMatch(session.user.id, uploadIds);

    // Fetch user comments
    const comments = await Comment.find({
      author: session.user.id,
      status: "approved",
      isHidden: false,
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate(
        "post",
        "title imageUrl thumbnailUrl contentRating numericId id meta isAnimated",
      );

    // Fetch user posts
    const posts = await Post.find(postScope)
      .sort({ createdAt: -1 })
      .limit(5);

    // Fetch liked posts (if stored in the user schema)
    const userWithLikes = await User.findById(session.user.id).populate({
      path: "likes",
      model: "Post",
      select: "title imageUrl thumbnailUrl contentRating createdAt numericId id meta isAnimated",
      options: { sort: { createdAt: -1 }, limit: 5 },
    });

    // Combine all activities
    interface ActivityItem {
      id: string;
      type: "comment" | "post" | "like";
      text: string;
      content?: string;
      date: string;
      emoji: string;
      post: {
        // KANONISCHE Post-ID (id → numericId, NIE _id) — null wenn ein
        // Dokument partout keine Route-ID hat (Link entfällt dann im UI).
        id: string | null;
        numericId: string | number | null;
        title: string;
        imageUrl?: string;
        type: "image" | "video" | "gif";
      };
    }

    let activities: ActivityItem[] = [];

    const postReference = (post: any) => ({
      id: getCanonicalPostId(post),
      numericId:
        post?.numericId === undefined || post?.numericId === null
          ? null
          : post.numericId,
      title: post?.title || "Unknown Post",
      imageUrl: post?.thumbnailUrl || post?.imageUrl,
      contentRating: post?.contentRating || "safe",
      type: resolvePostMediaKind(post),
    });

    // Comment activities
    if (comments && comments.length > 0) {
      // Populate liefert ein Doc ODER (bei gelöschter Referenz) ein leeres
      // Dummy-Objekt. Reine Referenzen werden einmalig nachgeladen — mit
      // kanonischer ID, nie mit _id als URL.
      const resolvedPosts = await Promise.all(
        comments.map(async (comment) => {
          const raw = comment.post as any;
          if (!raw) return null;
          if (typeof raw === "object") {
            // Leeres Dummy-Doc: der referenzierte Post existiert nicht mehr.
            if (!raw._id && !raw.title) return null;
            return raw;
          }
          try {
            return await Post.findById(raw);
          } catch (err) {
            console.error("Error fetching related post:", err);
            return null;
          }
        }),
      );

      activities = activities.concat(
        comments.map((comment, index) => ({
          id: comment._id.toString(),
          type: "comment",
          text: `You left a comment`,
          content: comment.content,
          date: comment.createdAt,
          emoji: "💬",
          post: postReference(resolvedPosts[index]),
        })),
      );
    }

    // Post activities
    if (posts && posts.length > 0) {
      activities = activities.concat(
        posts.map((post) => ({
          id: post._id.toString(),
          type: "post",
          text: uploadActivityLabel(resolvePostMediaKind(post)),
          date: post.createdAt,
          emoji: mediaKindEmoji(resolvePostMediaKind(post)),
          post: postReference(post),
        })),
      );
    }

    // Like activities
    if (userWithLikes?.likes && userWithLikes.likes.length > 0) {
      activities = activities.concat(
        userWithLikes.likes.map((post: any) => ({
          id: `like-${post._id}`,
          type: "like",
          text: likeActivityLabel(resolvePostMediaKind(post)),
          date: post.createdAt,
          emoji: "❤️",
          post: postReference(post),
        })),
      );
    }

    // Sort by date (newest first)
    activities.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );

    // Limit to 10 activities
    activities = activities.slice(0, 10);

    return NextResponse.json({ activities });
  } catch (error) {
    console.error("Error fetching user activity:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
