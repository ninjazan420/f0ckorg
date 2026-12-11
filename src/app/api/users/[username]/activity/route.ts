import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import Comment from "@/models/Comment";
import Post from "@/models/Post";
import mongoose from "mongoose";
import { getCanonicalPostId } from "@/lib/post-id";

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const DEFAULT_PRIVACY_SETTINGS = {
  isProfilePrivate: false,
  showComments: true,
  showLikes: true,
  showUploads: true,
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ username: string }> },
) {
  try {
    await dbConnect();

    // Warte auf die Auflösung der params
    const resolvedParams = await params;
    const username = resolvedParams.username;

    // Case-insensitive Suche nach dem Benutzernamen
    const user = await User.findOne({
      username: { $regex: new RegExp(`^${escapeRegex(username)}$`, "i") },
    });
    if (!user) {
      return NextResponse.json(
        { error: "Benutzer nicht gefunden" },
        { status: 404 },
      );
    }
    const session = await getServerSession(authOptions);
    const isOwnProfile =
      !!session?.user &&
      session.user.username?.toLowerCase() === user.username.toLowerCase();
    const canModerateView =
      !!session?.user?.role &&
      ["admin", "moderator"].includes(session.user.role);
    const canBypassPrivacy = isOwnProfile || canModerateView;
    const privacy = {
      ...DEFAULT_PRIVACY_SETTINGS,
      ...(user.privacySettings || {}),
    };

    if (privacy.isProfilePrivate && !canBypassPrivacy) {
      return NextResponse.json({ activities: [], visibilityRestricted: true });
    }

    // Kommentare des Benutzers abrufen
    const comments = await Comment.find({
      author: user._id,
      status: "approved",
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate(
        "post",
        "title imageUrl thumbnailUrl contentRating numericId id _id",
      );

    // Posts des Benutzers abrufen
    const posts = await Post.find({
      author: user._id,
    })
      .sort({ createdAt: -1 })
      .limit(5);

    // Liked Posts abrufen (falls im User-Schema gespeichert)
    const userWithLikes = await User.findById(user._id).populate({
      path: "likes",
      model: "Post",
      select: "title imageUrl thumbnailUrl contentRating createdAt",
      options: { sort: { createdAt: -1 }, limit: 5 },
    });

    // Alle Aktivitäten kombinieren
    interface ActivityItem {
      id: string;
      type: "comment" | "post" | "like";
      text: string;
      content?: string;
      date: string;
      emoji: string;
      post: {
        id: string;
        numericId?: string | number;
        title: string;
        imageUrl?: string;
        contentRating?: "safe" | "sketchy" | "unsafe";
        type?: "image" | "video" | "gif";
      };
    }

    let activities: ActivityItem[] = [];

    // Kommentar-Aktivitäten
    if (comments && comments.length > 0) {
      // Stelle sicher, dass alle benötigten Posts mit numericId verfügbar sind
      const processedComments = await Promise.all(
        comments.map(async (comment) => {
          // Stelle sicher, dass wir den Post richtig abbilden
          let postId = null;
          let postNumericId = null;

          if (comment.post) {
            if (typeof comment.post === "object") {
              // Canonical URL id first (numeric `id` -> `numericId`), never `_id`.
              const raw = comment.post as {
                id?: number | string | null;
                numericId?: number | string | null;
              };
              postNumericId = raw.numericId ?? raw.id ?? null;
              postId = getCanonicalPostId(
                comment.post as unknown as Parameters<typeof getCanonicalPostId>[0],
              );
            } else {
              // Wenn es eine direkte Referenz ist
              postId = comment.post;

              // Versuchen, den Post zu finden und die numericId zu extrahieren
              try {
                const Post = mongoose.model("Post");
                const relatedPost = await Post.findById(comment.post);
                if (relatedPost) {
                  postNumericId = relatedPost.numericId ?? relatedPost.id ?? null;
                  postId = getCanonicalPostId(relatedPost) ?? postId;
                }
              } catch (err) {
                console.error("Error fetching related post:", err);
              }
            }
          }

          return {
            comment,
            postData: {
              id: postId,
              numericId: postNumericId,
            },
          };
        }),
      );

      activities = activities.concat(
        processedComments.map(({ comment, postData }) => {
          return {
            id: comment._id.toString(),
            type: "comment",
            text: `Left a comment`,
            content: comment.content,
            date: comment.createdAt,
            emoji: "💬",
            post: {
              // Canonical numeric URL id only - `_id` must never reach a link.
              id: postData.id,
              numericId: postData.numericId ?? undefined,
              title: comment.post?.title || "Unknown Post",
              imageUrl: comment.post?.thumbnailUrl || comment.post?.imageUrl,
              contentRating: comment.post?.contentRating || "safe",
              type: comment.post?.type || "image",
            },
          };
        }),
      );
    }

    // Post-Aktivitäten
    if (posts && posts.length > 0) {
      activities = activities.concat(
        posts.map((post) => ({
          id: post._id.toString(),
          type: "post",
          text:
            post.type === "video" ? `Uploaded a video` : `Uploaded an image`,
          date: post.createdAt,
          emoji: "🖼️",
          post: {
            id: getCanonicalPostId(post) ?? "",
            numericId: post.numericId ?? post.id ?? null,
            title: post.title,
            imageUrl: post.thumbnailUrl || post.imageUrl,
            contentRating: post.contentRating || "safe",
            type: post.type || "image",
          },
        })),
      );
    }

    // Like-Aktivitäten
    if (userWithLikes?.likes && userWithLikes.likes.length > 0) {
      activities = activities.concat(
        userWithLikes.likes.map((post: any) => ({
          id: `like-${post._id}`,
          type: "like",
          text: post.type === "video" ? `Liked a video` : `Liked an image`,
          date: post.createdAt,
          emoji: "❤️",
          post: {
            id: getCanonicalPostId(post) ?? "",
            numericId: post.numericId ?? post.id ?? null,
            title: post.title,
            imageUrl: post.thumbnailUrl || post.imageUrl,
            contentRating: post.contentRating || "safe",
            type: post.type || "image",
          },
        })),
      );
    }

    // Nach Datum sortieren (neueste zuerst)
    activities.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );

    // Auf 10 Aktivitäten begrenzen
    activities = activities.slice(0, 10);

    if (!canBypassPrivacy) {
      activities = activities.filter((activity) => {
        if (activity.type === "comment") return privacy.showComments;
        if (activity.type === "like") return privacy.showLikes;
        if (activity.type === "post") return privacy.showUploads;
        return true;
      });
    }

    return NextResponse.json({ activities, visibilityRestricted: false });
  } catch (error) {
    console.error("Error fetching user activity:", error);
    return NextResponse.json(
      { error: "Error fetching user activity" },
      { status: 500 },
    );
  }
}
