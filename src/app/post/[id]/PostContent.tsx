"use client";

import { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import { toast } from "react-hot-toast";
import { useRouter } from "next/navigation";
import { PostTagEditor } from "@/app/posts/components/PostTagEditor";
import { PostModerator } from "@/app/posts/components/PostModerator";
import { CommentList } from "@/app/comments/components/CommentList";
import Link from "next/link";

interface PostContentProps {
  postData: {
    title: string;
    imageUrl?: string;
    tags?: string[] | { name: string }[];
    author?: {
      username?: string;
      avatar?: string;
      bio?: string;
      stats: {
        uploads: number;
        comments: number;
        likes: number;
        favorites: number;
        tags: number;
      };
    };
    stats?: {
      likes: number;
      dislikes: number;
      favorites: number;
      comments: number;
    };
  };
  postId: string;
}

export default function PostContent({ postData, postId }: PostContentProps) {
  const { data: session } = useSession();
  const router = useRouter();
  const [likeCount, setLikeCount] = useState(postData.stats?.likes || 0);
  const [dislikeCount, setDislikeCount] = useState(
    postData.stats?.dislikes || 0,
  );
  const [favoriteCount, setFavoriteCount] = useState(
    postData.stats?.favorites || 0,
  );
  const [commentCount, setCommentCount] = useState(
    postData.stats?.comments || 0,
  );
  const [liked, setLiked] = useState(false);
  const [disliked, setDisliked] = useState(false);
  const [favorited, setFavorited] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  // Convert tags to the correct format
  const tagNames = Array.isArray(postData.tags)
    ? postData.tags.map((tag) => (typeof tag === "string" ? tag : tag.name))
    : [];

  // Load user interaction status and current stats on component mount
  useEffect(() => {
    async function loadData() {
      try {
        // Load user interactions if user is logged in
        if (session?.user) {
          const interactionsResponse = await fetch(
            `/api/posts/${postId}/user-interactions`,
          );
          if (interactionsResponse.ok) {
            const data = await interactionsResponse.json();
            setLiked(data.liked);
            setDisliked(data.disliked);
            setFavorited(data.favorited);
          }
        }

        // Load current stats (consistent with other pages)
        const statsResponse = await fetch(`/api/posts/batch-stats`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ postIds: [postId] }),
        });

        if (statsResponse.ok) {
          const statsData = await statsResponse.json();
          const currentStats = statsData[postId];
          if (currentStats) {
            setLikeCount(currentStats.likes || 0);
            setDislikeCount(currentStats.dislikes || 0);
            setFavoriteCount(currentStats.favorites || 0);
            setCommentCount(currentStats.comments || 0);
          }
        }
      } catch (error) {
        console.error("Error loading data:", error);
      }
    }

    loadData();
  }, [postId, session]);

  const handleLike = async () => {
    if (!session) {
      router.push(`/login?callbackUrl=/post/${postId}`);
      return;
    }

    if (isProcessing) return;
    setIsProcessing(true);

    try {
      // Backup current state
      const currentLiked = liked;
      const currentLikeCount = likeCount;
      const currentDisliked = disliked;
      const currentDislikeCount = dislikeCount;

      // Optimistically update UI
      setLiked(!liked);
      setLikeCount((prev: number) => prev + (liked ? -1 : 1));

      if (disliked && !liked) {
        setDisliked(false);
        setDislikeCount((prev: number) => Math.max(0, prev - 1));
      }

      const method = liked ? "DELETE" : "POST";
      const response = await fetch(`/api/posts/${postId}/like`, {
        method,
        headers: {
          "Content-Type": "application/json",
        },
      });

      if (response.ok) {
        // Read data from response
        const data = await response.json();

        // Accept server state
        setLiked(data.liked);
        setLikeCount(data.likeCount);

        // If a dislike was removed, update dislike status too
        if (data.dislikeCount !== undefined) {
          setDislikeCount(data.dislikeCount);
          setDisliked(false);
        }

        // Show feedback
        const message = data.message || (liked ? "Like removed" : "Post liked");
        toast.success(message);

        // Refresh page
        router.refresh();
      } else {
        // Restore old state on error
        setLiked(currentLiked);
        setLikeCount(currentLikeCount);
        setDisliked(currentDisliked);
        setDislikeCount(currentDislikeCount);

        // Fehlermeldung zeigen
        const errorData = await response
          .json()
          .catch(() => ({ error: "Unknown error" }));
        throw new Error(errorData.error || "Error updating like");
      }
    } catch (error) {
      console.error("Error updating like:", error);
      toast.error("Error updating like");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDislike = async () => {
    if (!session) {
      router.push(`/login?callbackUrl=/post/${postId}`);
      return;
    }

    if (isProcessing) return;
    setIsProcessing(true);

    try {
      // Backup current state
      const currentDisliked = disliked;
      const currentDislikeCount = dislikeCount;
      const currentLiked = liked;
      const currentLikeCount = likeCount;

      // Optimistically update UI
      setDisliked(!disliked);
      setDislikeCount((prev: number) => prev + (disliked ? -1 : 1));

      if (liked && !disliked) {
        setLiked(false);
        setLikeCount((prev: number) => Math.max(0, prev - 1));
      }

      const method = disliked ? "DELETE" : "POST";
      const response = await fetch(`/api/posts/${postId}/dislike`, {
        method,
        headers: {
          "Content-Type": "application/json",
        },
      });

      if (response.ok) {
        // Read data from response
        const data = await response.json();

        // Accept server state
        setDisliked(data.disliked);
        setDislikeCount(data.dislikeCount);

        // If a like was removed, update like status too
        if (data.likeCount !== undefined) {
          setLikeCount(data.likeCount);
          setLiked(false);
        }

        // Show feedback
        const message =
          data.message || (disliked ? "Dislike removed" : "Post disliked");
        toast.success(message);

        // Refresh page
        router.refresh();
      } else {
        // Restore old state on error
        setDisliked(currentDisliked);
        setDislikeCount(currentDislikeCount);
        setLiked(currentLiked);
        setLikeCount(currentLikeCount);

        // Fehlermeldung zeigen
        const errorData = await response
          .json()
          .catch(() => ({ error: "Unknown error" }));
        throw new Error(errorData.error || "Error updating dislike");
      }
    } catch (error) {
      console.error("Error updating dislike:", error);
      toast.error("Error updating dislike");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFavorite = async () => {
    if (!session) {
      router.push(`/login?callbackUrl=/post/${postId}`);
      return;
    }

    if (isProcessing) return;
    setIsProcessing(true);

    let currentFavorited = favorited;
    let currentCount = favoriteCount;

    try {
      // Backup current state
      currentFavorited = favorited;
      currentCount = favoriteCount;

      // Optimistically update UI
      setFavorited(!favorited);
      setFavoriteCount(favoriteCount + (favorited ? -1 : 1));

      console.log("Sending favorite request:", {
        method: favorited ? "DELETE" : "POST",
        url: `/api/posts/${postId}/favorite`,
      });

      const method = favorited ? "DELETE" : "POST";
      const response = await fetch(`/api/posts/${postId}/favorite`, {
        method,
        headers: {
          "Content-Type": "application/json",
        },
      });

      console.log("Favorite response status:", response.status);
      const responseText = await response.text();
      console.log("Favorite response text:", responseText);

      if (response.ok) {
        let data;
        try {
          data = JSON.parse(responseText);
        } catch (e) {
          console.error("Failed to parse response JSON:", e);
          data = {
            favorited: !favorited,
            favoriteCount: favoriteCount + (favorited ? -1 : 1),
          };
        }

        console.log("Parsed favorite response:", data);
        setFavorited(data.favorited);
        setFavoriteCount(data.favoriteCount || data.favoritesCount);

        toast.success(
          favorited ? "Removed from favorites" : "Added to favorites",
        );

        router.refresh();
      } else {
        // Return to previous state on error
        setFavorited(currentFavorited);
        setFavoriteCount(currentCount);
        let error;
        try {
          error = JSON.parse(responseText);
        } catch (e) {
          error = { message: "Failed to update favorites" };
        }
        throw new Error(error.message || "Failed to update favorites");
      }
    } catch (error) {
      // Bei Ausnahme zurück zum vorherigen Zustand
      setFavorited(currentFavorited);
      setFavoriteCount(currentCount);
      console.error("Error updating favorites:", error);
      toast.error("Error updating favorites");
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <>
      {/* Post content */}
      <h1 className="text-2xl font-bold">{postData.title}</h1>

      {/* Interaction bar */}
      <div className="my-2 p-3 bg-white/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800 rounded-xl flex items-center space-x-4">
        <button
          onClick={handleLike}
          disabled={isProcessing}
          className={`flex items-center gap-2 px-3 py-2 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
            liked
              ? "bg-green-100 dark:bg-green-900/20 text-green-700 dark:text-green-300"
              : "bg-white/50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
          }`}
          aria-label={liked ? "Unlike post" : "Like post"}
          aria-pressed={liked}
        >
          <span className="text-xl">👍</span>
          <span>{likeCount}</span>
        </button>

        <button
          onClick={handleDislike}
          disabled={isProcessing}
          className={`flex items-center gap-2 px-3 py-2 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
            disliked
              ? "bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-300"
              : "bg-white/50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
          }`}
          aria-label={disliked ? "Remove dislike" : "Dislike post"}
          aria-pressed={disliked}
        >
          <span className="text-xl">👎</span>
          <span>{dislikeCount}</span>
        </button>

        <button
          onClick={handleFavorite}
          disabled={isProcessing}
          className={`flex items-center gap-2 px-3 py-2 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
            favorited
              ? "bg-yellow-100 dark:bg-yellow-900/20 text-yellow-700 dark:text-yellow-300"
              : "bg-white/50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
          }`}
          aria-label={favorited ? "Remove from favorites" : "Add to favorites"}
          aria-pressed={favorited}
        >
          <span className="text-xl">❤️</span>
          <span>{favoriteCount}</span>
        </button>

        <div
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white/50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-300"
          role="group"
          aria-label={`Comment count: ${commentCount}`}
        >
          <span className="text-xl">💬</span>
          <span>{commentCount}</span>
        </div>

        <button
          onClick={() => {
            navigator.clipboard.writeText(window.location.href);
            toast.success("URL copied");
          }}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white/50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
          aria-label="Copy link"
        >
          <span className="text-xl">🔗</span>
          <span>Share</span>
        </button>
      </div>

      {/* Image */}
      <div className="my-4">
        <img
          src={postData.imageUrl}
          alt={postData.title}
          className="max-w-full h-auto rounded-lg"
        />
      </div>

      {/* PostModerator component */}
      <PostModerator postId={postId} />

      {/* PostTagEditor component */}
      <PostTagEditor
        postId={postId}
        initialTags={tagNames}
        authorUsername={postData.author?.username}
      />

      {/* Author info box */}
      {postData.author && (
        <div className="mt-4 p-4 rounded-lg bg-white/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800">
          <div className="flex items-center gap-4">
            {postData.author.username !== "anonymous" ? (
              <Link href={`/user/${postData.author.username}`}>
                <div className="flex-shrink-0 w-12 h-12 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-800">
                  {postData.author.avatar ? (
                    <img
                      src={postData.author.avatar}
                      alt={`${postData.author.username}'s avatar`}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div
                      className="w-full h-full flex items-center justify-center text-gray-600 dark:text-gray-400"
                      role="img"
                      aria-label={`${postData.author?.username ?? "Unknown user"}'s avatar placeholder`}
                    >
                      {postData.author?.username ? postData.author.username[0]?.toUpperCase() : "?"}
                    </div>
                  )}
                </div>
              </Link>
            ) : (
              <div className="flex-shrink-0 w-12 h-12 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center">
                <span className="text-gray-500">?</span>
              </div>
            )}

            <div className="flex-1">
              <h2 className="font-medium">
                {postData.author.username !== "anonymous" ? (
                  <Link
                    href={`/user/${postData.author.username}`}
                    className="hover:underline"
                  >
                    {postData.author.username}
                  </Link>
                ) : (
                  "Anonymous"
                )}
              </h2>

              {postData.author.username !== "anonymous" &&
                postData.author.bio && (
                  <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
                    {postData.author.bio}
                  </p>
                )}

              {postData.author.username !== "anonymous" && (
                <div className="flex flex-wrap gap-4 mt-2">
                  <Link
                    href={`/posts?uploader=${postData.author.username}`}
                    className="text-sm hover:text-purple-600 dark:hover:text-purple-400"
                  >
                    <span className="text-gray-500">uploads:</span>{" "}
                    <span className="font-bold text-purple-600 dark:text-purple-400">
                      {postData.author.stats.uploads}
                    </span>
                  </Link>
                  <Link
                    href={`/comments?author=${postData.author.username}`}
                    className="text-sm hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    <span className="text-gray-500">comments:</span>{" "}
                    <span className="font-bold text-blue-600 dark:text-blue-400">
                      {postData.author.stats.comments}
                    </span>
                  </Link>
                  <Link
                    href={`/posts?liked_by=${postData.author.username}`}
                    className="text-sm hover:text-green-600 dark:hover:text-green-400"
                  >
                    <span className="text-gray-500">likes:</span>{" "}
                    <span className="font-bold text-green-600 dark:text-green-400">
                      {postData.author.stats.likes}
                    </span>
                  </Link>
                  <Link
                    href={`/posts?favorited_by=${postData.author.username}`}
                    className="text-sm hover:text-pink-600 dark:hover:text-pink-400"
                  >
                    <span className="text-gray-500">favorites:</span>{" "}
                    <span className="font-bold text-pink-600 dark:text-pink-400">
                      {postData.author.stats.favorites}
                    </span>
                  </Link>
                  <Link
                    href={`/tags?creator=${postData.author.username}`}
                    className="text-sm hover:text-orange-600 dark:hover:text-orange-400"
                  >
                    <span className="text-gray-500">tags:</span>{" "}
                    <span className="font-bold text-orange-600 dark:text-orange-400">
                      {postData.author.stats.tags}
                    </span>
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Comment section */}
      <div className="mt-8">
        <h2 className="text-xl font-bold mb-4">Comments</h2>
        <CommentList postId={postId} />
      </div>
    </>
  );
}

