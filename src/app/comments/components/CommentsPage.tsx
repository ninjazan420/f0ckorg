"use client";

import { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { CommentFilter } from "./CommentFilter";
import { CommentCard } from "./CommentCard";
import { CommentList } from "./CommentList";
import { Footer } from "@/components/Footer";
import { StatusBanner } from "@/components/StatusBanner";
import { parseCommentDeepLink } from "@/lib/comment-permalink";
import { useSession } from "next-auth/react";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";

const COMMENTS_INFINITE_SCROLL_KEY = "commentsInfiniteScrollPreference";

export interface CommentsPageProps {
  /**
   * Serverseitig gerenderte erste Seite (Default-Filter). Damit enthält die
   * HTML-Antwort bereits echte Kommentare; der Client-Fetch für Filter und
   * Pagination bleibt unverändert.
   */
  initialComments?: any[];
}

/** Load state of the single comment addressed by `?comment=<id>`. */
type PinnedCommentState = "idle" | "loading" | "ready" | "missing";

export function CommentsPage({ initialComments }: CommentsPageProps = {}) {
  const [filters, setFilters] = useState({
    username: "",
    searchText: "",
    dateFrom: "",
    dateTo: "",
    minLikes: 0,
  });

  const [infiniteScroll, setInfiniteScroll] = useState(false);
  const [showBanner, setShowBanner] = useState(false);

  // The linked comment follows the same site-wide rating filter as the list
  // (staff keep seeing everything they moderate).
  const { data: session } = useSession();
  const { ready: contentFilterReady, isVisible: isContentRatingVisible } =
    useContentRatingFilter();
  const isStaff =
    !!session?.user?.role &&
    ["moderator", "admin"].includes(session.user.role);

  // Deep links live in the URL (`?comment=<id>` / `?post=<id>`) so the same
  // view is shareable, reloadable and survives filter edits.
  const searchParams = useSearchParams();
  const { commentId: deepLinkCommentId, postId: deepLinkPostId } =
    parseCommentDeepLink(searchParams);

  const [pinned, setPinned] = useState<{
    commentId: string;
    comment: any | null;
    state: "ready" | "missing";
  } | null>(null);

  // Load the comment addressed by `?comment=<id>` through the public API (the
  // `commentId` param applies the same status/privacy filters as the list).
  // The result is keyed by comment id, so a changed deep link never shows the
  // previous comment while the new one is loading.
  useEffect(() => {
    if (!deepLinkCommentId) return;

    const commentId = deepLinkCommentId;
    let cancelled = false;

    (async () => {
      try {
        const response = await fetch(
          `/api/comments?commentId=${encodeURIComponent(commentId)}&limit=1`,
        );
        if (!response.ok) {
          throw new Error(`Request failed with ${response.status}`);
        }
        const data = await response.json();
        if (cancelled) return;

        const found = Array.isArray(data?.comments) ? data.comments[0] : null;
        setPinned({
          commentId,
          comment: found
            ? { ...found, id: String(found._id || found.id) }
            : null,
          state: found ? "ready" : "missing",
        });
      } catch (error) {
        if (cancelled) return;
        console.warn("Could not load the linked comment:", error);
        setPinned({ commentId, comment: null, state: "missing" });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [deepLinkCommentId]);

  const pinnedForCurrentLink =
    pinned && pinned.commentId === deepLinkCommentId ? pinned : null;
  const pinnedState: PinnedCommentState = !deepLinkCommentId
    ? "idle"
    : pinnedForCurrentLink
      ? pinnedForCurrentLink.state
      : "loading";
  const pinnedComment = pinnedForCurrentLink?.comment ?? null;
  // Render-time only (after the filter hook is ready), so the server-rendered
  // markup is unaffected.
  const pinnedHiddenByContentFilter =
    !!pinnedComment &&
    contentFilterReady &&
    !isStaff &&
    !isContentRatingVisible(pinnedComment?.post?.contentRating);

  // The pinned card stays interactive: report/edit/delete go through the same
  // endpoints the list uses, only the local copy is kept in sync.
  const handlePinnedReport = async (id: string, reason: string) => {
    const response = await fetch("/api/comments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commentId: id, action: "report", reason }),
    });
    if (!response.ok) throw new Error("Failed to report comment");
  };

  const handlePinnedDelete = async (id: string) => {
    const response = await fetch(`/api/comments/${id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
    });
    if (!response.ok) throw new Error("Failed to delete comment");
    setPinned((prev) =>
      prev && prev.commentId === id
        ? { ...prev, comment: null, state: "missing" }
        : prev,
    );
  };

  const handlePinnedEdit = async (id: string, content: string) => {
    const response = await fetch(`/api/comments/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
    if (!response.ok) throw new Error("Failed to update comment");

    const updated = await response.json().catch(() => null);
    const nextContent =
      typeof updated?.content === "string" ? updated.content : content;
    setPinned((prev) =>
      prev && prev.commentId === id && prev.comment
        ? { ...prev, comment: { ...prev.comment, content: nextContent } }
        : prev,
    );
  };

  // Load infinite scroll preference for comments specifically
  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedInfiniteScroll = localStorage.getItem(
        COMMENTS_INFINITE_SCROLL_KEY,
      );
      if (savedInfiniteScroll !== null) {
        setInfiniteScroll(savedInfiniteScroll === "true");
      }
    }
  }, []);

  const handleInfiniteScrollToggle = (enabled: boolean) => {
    setInfiniteScroll(enabled);
    setShowBanner(true);

    // Save the preference to localStorage with comments-specific key
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(COMMENTS_INFINITE_SCROLL_KEY, enabled.toString());
      } catch (error) {
        console.error(
          "Error saving comments infinite scroll preference:",
          error,
        );
      }
    }

    // Hide banner after 2 seconds
    setTimeout(() => {
      setShowBanner(false);
    }, 2000);
  };

  return (
    <div className="min-h-screen flex flex-col">
      {/* Status Banner */}
      <StatusBanner
        show={showBanner}
        message={
          infiniteScroll
            ? "Infinite scroll activated"
            : "Infinite scroll deactivated"
        }
        type="success"
      />

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <div className="space-y-6">
          <CommentFilter
            filters={filters}
            onFilterChange={setFilters}
            infiniteScroll={infiniteScroll}
            onToggleInfiniteScroll={handleInfiniteScrollToggle}
          />

          {/*
            `?comment=<id>`: one comment pinned above the list. It keeps its
            own `#comment-<id>` anchor, so existing fragment links keep working
            next to the query-string form.
          */}
          {deepLinkCommentId && (
            <section
              aria-label="Linked comment"
              className="rounded-xl border border-purple-200/70 bg-purple-50/40 p-3 dark:border-purple-900/40 dark:bg-purple-950/10"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-purple-700 uppercase dark:text-purple-300">
                  Linked comment
                </span>
              </div>

              {pinnedState === "loading" && (
                <p className="p-2 text-sm text-gray-500 dark:text-gray-400">
                  Loading linked comment...
                </p>
              )}

              {pinnedState === "missing" && (
                <p className="p-2 text-sm text-gray-500 dark:text-gray-400">
                  This comment is no longer available — it may have been
                  deleted, hidden or moderated.
                </p>
              )}

              {pinnedComment && !pinnedHiddenByContentFilter && (
                <CommentCard
                  comment={pinnedComment}
                  index={0}
                  allowReply={false}
                  highlight
                  onReport={handlePinnedReport}
                  onDelete={handlePinnedDelete}
                  onEdit={handlePinnedEdit}
                />
              )}

              {pinnedHiddenByContentFilter && (
                <p className="p-2 text-sm text-gray-500 dark:text-gray-400">
                  This linked comment is hidden by your content filter.
                </p>
              )}
            </section>
          )}

          {/*
            The site-wide content-rating filter is applied inside `CommentList`
            and only after `useContentRatingFilter()` reports `ready`. The
            server-rendered first page (`initialComments`) therefore hydrates
            identically and is filtered immediately after mount — never during
            the SSR pass, and never in a way that would change the HTML.
          */}
          <CommentList
            filters={filters}
            infiniteScroll={infiniteScroll}
            showCommentForm={false}
            initialComments={initialComments}
            postId={deepLinkPostId ?? undefined}
          />
        </div>
      </div>

      <Footer />
    </div>
  );
}
