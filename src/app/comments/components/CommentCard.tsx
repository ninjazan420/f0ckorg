"use client";

import { Comment } from "./Comment";

const noopReply = async () => {};

/**
 * Eine einzelne Kommentar-Karte der /comments-Liste.
 *
 * Kapselt exakt die Daten-Transformation, die vorher inline in `CommentList`
 * stand, und rendert die bestehende `Comment`-Komponente. Dieselbe Komponente
 * wird für die serverseitig gerenderte erste Seite (page.tsx) benutzt, damit
 * SSR-Markup und hydrierte Liste identisch sind.
 *
 * Alle Handler sind optional: im Server-Render (Suspense-Fallback) werden keine
 * Funktionen übergeben — der Reply-Button bekommt dort einen No-Op, damit das
 * Markup trotzdem identisch bleibt.
 */
export interface CommentCardProps {
  comment: any;
  /** Position im Array — Teil der bisherigen React-Key-Bildung. */
  index: number;
  postId?: string;
  showPostPreview?: boolean;
  allowReply?: boolean;
  onReport?: (id: string, reason: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onReply?: (id: string, content: string) => Promise<any>;
  onModDelete?: (id: string) => Promise<void>;
  /** Edit handler (staff may edit every comment, authors only their own). */
  onEdit?: (id: string, content: string) => Promise<void> | void;
  /** Deep-linked comment (`/comments?comment=<id>`): render highlighted. */
  highlight?: boolean;
}

export function CommentCard({
  comment,
  index,
  postId,
  showPostPreview = true,
  allowReply = true,
  onReport,
  onDelete,
  onReply,
  onModDelete,
  onEdit,
  highlight = false,
}: CommentCardProps) {
  const uniqueId = `${comment.id || "comment"}-${index}`;

  /**
   * `Comment` blendet den Reply-Button aus, wenn kein `onReply` übergeben wird.
   * Im Server-Render (Suspense-Fallback) können keine Funktionen übergeben
   * werden — damit das Markup trotzdem identisch ist, wird dort ein No-Op
   * übergeben. Der interaktive Pfad (CommentList) reicht weiterhin seinen
   * echten Handler durch.
   */
  const replyHandler = allowReply ? (onReply ?? noopReply) : undefined;

  const commentData = {
    id: comment.id || uniqueId,
    content: comment.content || comment.text || "",
    author: comment.author
      ? {
          ...comment.author,
          role: comment.author.role || "user",
        }
      : {
          id: comment.user?.id || null,
          username: comment.user?.name || "Anonymous",
          avatar: comment.user?.avatar || null,
          role: comment.user?.role || "user",
        },
    post: {
      id:
        comment.post?.id ||
        comment.post?.numericId ||
        (typeof comment.post === "string" ? comment.post : "") ||
        postId ||
        "",
      title: comment.post?.title || "",
      numericId: comment.post?.numericId || comment.post?.id || "",
      imageUrl: comment.post?.imageUrl || "",
      videoUrl: comment.post?.videoUrl || "",
      thumbnailUrl: comment.post?.thumbnailUrl || "",
      type: comment.post?.type || "image",
      nsfw: comment.post?.nsfw || false,
      /**
       * Rating of the parent post. Comments inherit it for the site-wide
       * content-rating filter (hide the comment, blur its media). A comment
       * whose post is gone has no rating → treated as safe downstream.
       */
      contentRating: comment.post?.contentRating,
      meta: comment.post?.meta,
    },
    status: comment.status || "approved",
    createdAt: comment.createdAt || new Date().toISOString(),
    replyTo: comment.replyTo
      ? {
          id: comment.replyTo._id || comment.replyTo.id || "",
          author: {
            username:
              comment.replyTo.author?.username ||
              comment.replyTo.user?.name ||
              "Anonymous",
          },
          content: comment.replyTo.content || comment.replyTo.text || "",
        }
      : undefined,
  };

  return (
    <Comment
      data={commentData}
      onReport={onReport}
      onDelete={onDelete}
      onReply={replyHandler}
      allowReply={allowReply}
      onModDelete={onModDelete}
      onEdit={onEdit}
      showPostPreview={showPostPreview}
      highlight={highlight}
    />
  );
}
