"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import { CommentCard } from "./CommentCard";
import { EmojiPicker } from "@/components/EmojiPicker";
import { GifSelector } from "@/components/GifSelector";
import Image from "next/image";
import { useSession } from "next-auth/react";
import { commentSocket } from "@/lib/websocket/commentSocket";
import { Bold, Italic, Underline, Strikethrough, Link, Eye, EyeOff } from "lucide-react";
import { parseCommentFormatting } from "@/lib/commentFormatting";
import { CommentGifImage } from "@/components/CommentGifImage";
import { useTagBlacklist } from "@/hooks/useTagBlacklist";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { filterHidden } from "@/lib/tag-blacklist";

interface UserSuggestion {
  id: string;
  username: string;
  name: string;
  avatar: string | null;
}

interface CommentListProps {
  postId?: string;
  initialPage?: number;
  limit?: number;
  status?: "pending" | "reported" | "all" | "approved";
  showModActions?: boolean;
  hideDuplicateButtons?: boolean;
  filters?: {
    username: string;
    searchText: string;
    dateFrom: string;
    dateTo: string;
    minLikes: number;
  };
  infiniteScroll?: boolean;
  showPostPreview?: boolean;
  showCommentForm?: boolean;
  /**
   * Serverseitig gerenderte erste Seite (Default-Filter). Wird als
   * Startzustand benutzt, damit die HTML-Antwort bereits echte Kommentare
   * enthält; der Client-Fetch für Filter/Pagination bleibt unverändert.
   */
  initialComments?: any[];
  /**
   * True wenn Kommentare moderativ geschlossen sind. Blendets NUR Formular
   * und Reply-Buttons (für Nicht-Staff) aus — die Liste bleibt immer sichtbar
   * (read-only). Admin-/Mod-Kommentare gehören zum Inhalt dazu.
   */
  commentsDisabled?: boolean;
}

function FormattingToolbar({
  textareaRef,
  value,
  onChange,
}: {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (val: string) => void;
}) {
  const wrapSelection = (prefix: string, suffix: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart || 0;
    const end = textarea.selectionEnd || 0;
    const selected = value.substring(start, end);
    const replacement = selected
      ? `${prefix}${selected}${suffix}`
      : `${prefix}${suffix}`;
    const newValue =
      value.substring(0, start) + replacement + value.substring(end);
    onChange(newValue);
    setTimeout(() => {
      if (textarea) {
        textarea.focus();
        const cursorPos =
          start +
          prefix.length +
          (selected ? selected.length + suffix.length : 0);
        textarea.setSelectionRange(
          start + prefix.length,
          start + prefix.length + (selected ? selected.length : 0),
        );
      }
    }, 0);
  };

  const handleBold = () => wrapSelection("**", "**");
  const handleItalic = () => wrapSelection("*", "*");
  const handleUnderline = () => wrapSelection("__", "__");
  const handleStrikethrough = () => wrapSelection("~~", "~~");
  const handleLink = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart || 0;
    const end = textarea.selectionEnd || 0;
    const selected = value.substring(start, end);
    const url = prompt("Enter URL:");
    if (!url) return;
    const text = selected || "link text";
    const replacement = `[${text}](${url})`;
    const newValue =
      value.substring(0, start) + replacement + value.substring(end);
    onChange(newValue);
  };

  return (
    <div className="flex items-center gap-1 p-1.5 border border-b-0 border-gray-300 dark:border-gray-600 rounded-t-lg bg-gray-50 dark:bg-gray-800/50">
      <button
        type="button"
        onClick={handleBold}
        className="p-1.5 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-400 transition-colors"
        title="Bold"
      >
        <Bold className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={handleItalic}
        className="p-1.5 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-400 transition-colors"
        title="Italic"
      >
        <Italic className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={handleUnderline}
        className="p-1.5 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-400 transition-colors"
        title="Underline"
      >
        <Underline className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={handleStrikethrough}
        className="p-1.5 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-400 transition-colors"
        title="Strikethrough"
      >
        <Strikethrough className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={handleLink}
        className="p-1.5 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-600 dark:text-gray-400 transition-colors"
        title="Link"
      >
        <Link className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function CommentList({
  postId,
  initialPage = 1,
  limit = 10,
  status = "approved",
  showModActions = false,
  hideDuplicateButtons = false,
  filters,
  infiniteScroll = false,
  showPostPreview = true,
  showCommentForm = true,
  commentsDisabled = false,
  initialComments,
}: CommentListProps) {
  const { data: session } = useSession();
  // Personal tag blacklist - only affects the rendered list, never the
  // pagination state or the API calls.
  const { hiddenTags } = useTagBlacklist();
  // Site-wide content-rating filter. Applied after mount (`ready`) only, so
  // the first client render stays byte-identical to the server-rendered page.
  const { ready: contentFilterReady, isVisible: isContentRatingVisible } =
    useContentRatingFilter();
  // The blacklist is client-only (localStorage/account): keep the first
  // client render identical to the server-rendered comments, then filter.
  const [blacklistReady, setBlacklistReady] = useState(false);
  useEffect(() => {
    setBlacklistReady(true);
  }, []);
  const initialCount = initialComments?.length ?? 0;
  const [comments, setComments] = useState<any[]>(initialComments ?? []);
  const [loading, setLoading] = useState(initialCount === 0);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(initialPage);
  const [hasMore, setHasMore] = useState(true);
  const [newComment, setNewComment] = useState("");
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showGifSelector, setShowGifSelector] = useState(false);
  const [selectedGif, setSelectedGif] = useState<{
    url: string;
    source: string;
  } | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const loaderRef = useRef<HTMLDivElement>(null);
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);

  const [mentionSuggestions, setMentionSuggestions] = useState<
    UserSuggestion[]
  >([]);
  const [showMentionSuggestions, setShowMentionSuggestions] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionSelectedIndex, setMentionSelectedIndex] = useState(0);
  const [isMentionSearching, setIsMentionSearching] = useState(false);

  const handleEmojiSelect = (emoji: string) => {
    const textarea = commentTextareaRef.current;
    if (textarea) {
      const start = textarea.selectionStart ?? newComment.length;
      const end = textarea.selectionEnd ?? newComment.length;
      const next =
        newComment.slice(0, start) + emoji + newComment.slice(end);
      setNewComment(next);
      const caret = start + emoji.length;
      requestAnimationFrame(() => {
        textarea.focus();
        try {
          textarea.setSelectionRange(caret, caret);
        } catch {
          /* selection is best-effort */
        }
      });
    } else {
      setNewComment((prev) => prev + emoji);
    }
    setShowEmojiPicker(false);
  };

  const handleGifSelect = (gifData: {
    url: string;
    id: string;
    source: string;
  }) => {
    setSelectedGif({ url: gifData.url, source: gifData.source });
    setShowGifSelector(false);
  };

  const fetchComments = useCallback(
    async (pageNum: number) => {
      try {
        setLoading(true);
        setError(null);

        const params = new URLSearchParams({
          page: pageNum.toString(),
          limit: limit.toString(),
          ...(postId && { postId }),
          ...(filters?.username && { username: filters.username }),
          ...(filters?.searchText && { searchText: filters.searchText }),
          ...(filters?.dateFrom && { dateFrom: filters.dateFrom }),
          ...(filters?.dateTo && { dateTo: filters.dateTo }),
          ...(filters?.minLikes &&
            filters.minLikes > 0 && { minLikes: filters.minLikes.toString() }),
          ...(session?.user?.role &&
            ["moderator", "admin"].includes(session.user.role) && {
              status: "all",
            }),
        });

        const response = await fetch(`/api/comments?${params}`);
        if (!response.ok) throw new Error("Failed to fetch comments");

        const data = await response.json();

        const processedComments = data.comments.map((comment: any) => ({
          ...comment,
          id: String(comment._id || comment.id),
        }));

        if (pageNum === 1) {
          setComments(processedComments);
        } else {
          setComments((prev) => [...prev, ...processedComments]);
        }

        setHasMore(data.pagination.current < data.pagination.pages);
      } catch (err) {
        setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        setLoading(false);
      }
    },
    [postId, filters, limit, session],
  );

  useEffect(() => {
    fetchComments(initialPage);
  }, [fetchComments, initialPage]);

  useEffect(() => {
    if (!postId) return;

    const socketId = `comments-${postId}`;
    commentSocket.unsubscribe(socketId);

    const handleCommentUpdate = (update: any) => {
      if (!update || typeof update !== "object") return;

      if (update.type === "new" && update.data) {
        setComments((prev) => [update.data, ...prev]);
      } else if (update.type === "update" && update.data && update.commentId) {
        setComments((prev) =>
          prev.map((comment) =>
            comment.id === update.commentId
              ? { ...comment, ...update.data }
              : comment,
          ),
        );
      } else if (update.type === "delete" && update.commentId) {
        setComments((prev) =>
          prev.filter((comment) => comment.id !== update.commentId),
        );
      }
    };

    commentSocket.subscribe(socketId, postId, handleCommentUpdate);

    return () => {
      commentSocket.unsubscribe(socketId);
    };
  }, [postId]);

  const handleLoadMore = () => {
    if (!loading && hasMore) {
      setPage((prev) => {
        const nextPage = prev + 1;
        fetchComments(nextPage);
        return nextPage;
      });
    }
  };

  const handleReport = async (commentId: string, reason: string) => {
    try {
      const response = await fetch("/api/comments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commentId, action: "report", reason }),
      });

      if (!response.ok) throw new Error("Failed to report comment");
    } catch (error) {
      console.error("Error reporting comment:", error);
      throw error;
    }
  };

  const handleDelete = async (commentId: string) => {
    if (!commentId) return Promise.reject(new Error("Comment ID is required"));

    try {
      const response = await fetch(`/api/comments/${commentId}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
      });

      if (!response.ok) {
        return Promise.reject(
          new Error(`Failed to delete comment: ${response.status}`),
        );
      }

      setComments((prev) => prev.filter((comment) => comment.id !== commentId));
    } catch (error) {
      console.error("Error deleting comment:", error);
      throw error;
    }
  };

  /**
   * Edit handler for the list. Staff (moderator/admin) are allowed by the API
   * to edit ANY comment — including anonymous/ad comments that have no author
   * — so the list must not restrict this to the viewer's own comments. The
   * server is the authority; this only keeps the rendered thread in sync.
   */
  const handleEdit = async (commentId: string, content: string) => {
    if (!commentId) throw new Error("Comment ID is required");

    const response = await fetch(`/api/comments/${commentId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });

    if (!response.ok) {
      throw new Error(`Failed to update comment: ${response.status}`);
    }

    const updated = await response.json().catch(() => null);
    const nextContent =
      typeof updated?.content === "string" ? updated.content : content;

    setComments((prev) =>
      prev.map((comment) =>
        comment.id === commentId || comment._id === commentId
          ? { ...comment, content: nextContent }
          : comment,
      ),
    );
  };

  const handleModDelete = async (commentId: string) => {
    if (!commentId) return Promise.reject(new Error("Comment ID is required"));

    try {
      const response = await fetch(`/api/comments/${commentId}/modDelete`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
      });

      if (!response.ok)
        throw new Error("Failed to delete comment as moderator");

      setComments((prev) => prev.filter((comment) => comment.id !== commentId));
    } catch (error) {
      console.error("Error deleting comment as moderator:", error);
      throw error;
    }
  };

  const handleReply = async (
    parentId: string,
    content: string,
  ): Promise<any> => {
    if (!content.trim())
      return Promise.reject(new Error("Reply content cannot be empty"));

    try {
      const effectiveIsAnonymous = !session?.user ? true : isAnonymous;
      const parentComment = comments.find((c) => c.id === parentId);
      const targetPostId =
        postId || parentComment?.post?.id || parentComment?.post?._id;

      if (!targetPostId) throw new Error("Cannot determine post ID for reply");

      const response = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content,
          postId: targetPostId,
          replyTo: parentId,
          isAnonymous: effectiveIsAnonymous,
        }),
      });

      if (!response.ok) throw new Error("Failed to post reply");

      const savedReply = await response.json();
      setComments((prev) => [savedReply, ...prev]);
    } catch (error) {
      console.error("Error posting reply:", error);
      throw error;
    }
  };

  const handleSubmitComment = async () => {
    if ((!newComment.trim() && !selectedGif) || loading) return;
    setLoading(true);

    try {
      let finalContent = newComment;
      if (selectedGif) {
        finalContent = finalContent.trim() + ` [GIF:${selectedGif.url}] `;
      }

      const response = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: finalContent, postId, isAnonymous }),
      });

      if (!response.ok) throw new Error("Failed to post comment");

      const savedComment = await response.json();
      const processedComment = {
        ...savedComment,
        id: savedComment._id || savedComment.id,
      };

      setComments((prev) => [processedComment, ...prev]);
      setNewComment("");
      setSelectedGif(null);
      setShowPreview(false);
    } catch (error) {
      console.error("Error posting comment:", error);
      alert("Failed to post comment. Please try again later.");
    } finally {
      setLoading(false);
    }
  };

  const handleCommentTextareaChange = (
    e: React.ChangeEvent<HTMLTextAreaElement>,
  ) => {
    const value = e.target.value;
    const cursorPosition = e.target.selectionStart;
    setNewComment(value);

    const textBeforeCursor = value.substring(0, cursorPosition);
    const lastAtSymbolIndex = textBeforeCursor.lastIndexOf("@");

    if (lastAtSymbolIndex !== -1) {
      const query = textBeforeCursor.substring(lastAtSymbolIndex + 1);
      if (!query.includes(" ")) {
        setMentionQuery(query);
        setShowMentionSuggestions(true);
        setMentionSelectedIndex(0);
        return;
      }
    }

    setShowMentionSuggestions(false);
  };

  const selectMentionSuggestion = (user: UserSuggestion) => {
    if (!commentTextareaRef.current) return;

    const cursorPosition = commentTextareaRef.current.selectionStart;
    const textBeforeCursor = newComment.substring(0, cursorPosition);
    const textAfterCursor = newComment.substring(cursorPosition);
    const lastAtSymbolIndex = textBeforeCursor.lastIndexOf("@");

    const newText =
      textBeforeCursor.substring(0, lastAtSymbolIndex) +
      `@${user.username} ` +
      textAfterCursor;

    setNewComment(newText);
    setShowMentionSuggestions(false);

    setTimeout(() => {
      if (commentTextareaRef.current) {
        commentTextareaRef.current.focus();
        const newCursorPos = lastAtSymbolIndex + user.username.length + 2;
        commentTextareaRef.current.setSelectionRange(
          newCursorPos,
          newCursorPos,
        );
      }
    }, 0);
  };

  const handleCommentKeyDown = (e: React.KeyboardEvent) => {
    // Ctrl/Cmd+Enter posts; plain Enter always inserts a newline.
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleSubmitComment();
      return;
    }
    // Only hijack Enter/Tab/Escape for mentions while a query is active
    // and suggestions exist — otherwise the user can't write multi-line
    // comments starting with "@".
    if (
      showMentionSuggestions &&
      mentionSuggestions.length > 0 &&
      mentionQuery.length > 0
    ) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionSelectedIndex(
          (prev) => (prev + 1) % mentionSuggestions.length,
        );
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionSelectedIndex(
          (prev) =>
            (prev - 1 + mentionSuggestions.length) % mentionSuggestions.length,
        );
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        selectMentionSuggestion(mentionSuggestions[mentionSelectedIndex]);
      } else if (e.key === "Escape") {
        setShowMentionSuggestions(false);
      }
    }
  };

  useEffect(() => {
    if (!showMentionSuggestions || mentionQuery.length < 1) {
      setMentionSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      setIsMentionSearching(true);
      try {
        const response = await fetch(
          `/api/users/search?q=${encodeURIComponent(mentionQuery)}&limit=5`,
        );
        if (response.ok) {
          const data = await response.json();
          setMentionSuggestions(data);
          setMentionSelectedIndex(0);
        }
      } catch (error) {
        console.error("Error fetching mention suggestions:", error);
      } finally {
        setIsMentionSearching(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [mentionQuery, showMentionSuggestions]);

  useEffect(() => {
    if (typeof window !== "undefined" && comments.length > 0) {
      const hash = window.location.hash;
      if (hash && hash.startsWith("#comment-")) {
        const commentId = hash.substring("#comment-".length);
        const targetComment = comments.find(
          (comment) => comment.id === commentId || comment._id === commentId,
        );

        if (targetComment) {
          setTimeout(() => {
            const element = document.getElementById(`comment-${commentId}`);
            if (element) {
              element.scrollIntoView({ behavior: "smooth", block: "center" });
            }
          }, 500);
        } else if (hasMore) {
          setPage((prevPage) => prevPage + 1);
          fetchComments(page + 1);
        }
      }
    }
  }, [comments, hasMore, fetchComments, page]);

  // Filter-Reset. Unverändertes Verhalten bei echten Filterwechseln; die
  // serverseitig gerenderte erste Seite wird beim ersten Mount (und bei einem
  // reinen Session-Update, das `fetchComments` neu erzeugt) NICHT geleert —
  // sonst würde der bereits sichtbare Inhalt kurz verschwinden. Der
  // Client-Fetch selbst läuft unverändert weiter (Effect oben).
  // `postId` ist Teil des Keys, damit ein Wechsel des Deep-Link-Postfilters
  // (`/comments?post=<id>`) wieder auf Seite 1 beginnt.
  const filtersKey = JSON.stringify([filters ?? null, postId ?? null]);
  const appliedFiltersKeyRef = useRef<string | null>(null);

  useEffect(() => {
    const previousKey = appliedFiltersKeyRef.current;
    appliedFiltersKeyRef.current = filtersKey;

    if (previousKey === filtersKey) return;
    if (previousKey === null && initialCount > 0) return;

    setPage(1);
    setComments([]);
    fetchComments(1);
  }, [filtersKey, fetchComments, initialCount]);

  const isLoggedIn = !!session?.user;
  // Staff darf auf geschlossenen Threads weiter kommentieren/antworten
  // (Admin-/Mod-Kommentare gehören zum Inhalt, z. B. Werbeinhalt dazu).
  const isStaff =
    !!session?.user?.role &&
    ["moderator", "admin"].includes(session.user.role);
  const allowReply = !commentsDisabled || isStaff;

  // Render-time mute filter: comments carrying a hidden tag are not shown.
  // `comments`, `hasMore` and the page state stay untouched, so pagination
  // and the API results are unchanged.
  const visibleComments = blacklistReady
    ? filterHidden(
        comments,
        (comment) => comment?.tags ?? comment?.post?.tags,
        hiddenTags,
      )
    : comments;

  /**
   * Content-rating filter: a comment inherits the rating of its parent post
   * (`comment.post.contentRating` from `/api/comments`). A comment whose post
   * is gone has no rating and counts as `safe`, so it is never dropped.
   *
   * Render-time only — `comments`, `page` and `hasMore` stay untouched, so
   * "load more" keeps paging through the unfiltered API result. Staff
   * (moderator/admin) always see everything they moderate.
   */
  const renderedComments =
    contentFilterReady && !isStaff
      ? visibleComments.filter((comment) =>
          isContentRatingVisible(comment?.post?.contentRating),
        )
      : visibleComments;

  // Everything the API returned is present, but every comment is hidden by a
  // filter — say so instead of pretending the thread is empty.
  const allCommentsFilteredOut =
    !loading && comments.length > 0 && renderedComments.length === 0;

  if (error) {
    return (
      <div className="p-4 text-red-500 bg-red-50 dark:bg-red-900/20 rounded-lg">
        Error: {error}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {showCommentForm && postId && (
        <div className="bg-white/80 dark:bg-[#16161a]/80 backdrop-blur-md border border-gray-200/80 dark:border-white/10 rounded-xl shadow-sm p-3 sm:p-4 mb-4 overflow-visible">
          <div className="relative z-20">
            <FormattingToolbar
              textareaRef={commentTextareaRef}
              value={newComment}
              onChange={setNewComment}
            />
            <textarea
              ref={commentTextareaRef}
              value={newComment}
              onChange={handleCommentTextareaChange}
              onKeyDown={handleCommentKeyDown}
              onBlur={() =>
                setTimeout(() => setShowMentionSuggestions(false), 200)
              }
              placeholder={
                isLoggedIn
                  ? "Write a comment... (use @ to mention users)"
                  : "Write a comment... No account needed! Use @ to mention users"
              }
              maxLength={500}
              rows={3}
              className="w-full bg-transparent border border-gray-300 dark:border-gray-600 rounded-b-lg p-2 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 resize-none rounded-t-none"
            />
            <p className="mt-1 text-[11px] text-gray-400 dark:text-gray-400">
              Enter = new line • Ctrl+Enter = post
            </p>
            {!isLoggedIn && (
              <p className="mt-1 text-xs text-purple-600 dark:text-purple-400">
                💬 You can comment anonymously - no account required!
              </p>
            )}
            {showMentionSuggestions &&
              (mentionQuery.length > 0 || isMentionSearching) && (
                <div className="absolute z-50 bottom-full left-0 mb-2 w-full max-w-xs sm:w-64 bg-white dark:bg-gray-800 rounded-lg shadow-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                  <div className="p-2 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between bg-gray-50 dark:bg-gray-900/50">
                    <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                      @ Mentions
                    </span>
                    {isMentionSearching && (
                      <span className="text-xs text-purple-500">
                        Searching...
                      </span>
                    )}
                  </div>
                  <div className="max-h-48 overflow-y-auto">
                    {mentionSuggestions.length > 0 ? (
                      mentionSuggestions.map((user, index) => (
                        <button
                          key={user.id}
                          type="button"
                          onClick={() => selectMentionSuggestion(user)}
                          onMouseEnter={() => setMentionSelectedIndex(index)}
                          className={`w-full flex items-center gap-3 p-2 text-left transition-colors ${
                            index === mentionSelectedIndex
                              ? "bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                              : "hover:bg-gray-50 dark:hover:bg-gray-700/50 text-gray-700 dark:text-gray-300"
                          }`}
                        >
                          {user.avatar ? (
                            <div className="relative w-8 h-8 rounded-full overflow-hidden border border-gray-200 dark:border-gray-600">
                              <Image
                                src={user.avatar}
                                alt={user.username}
                                fill
                                className="object-cover"
                                unoptimized
                              />
                            </div>
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-purple-100 dark:bg-purple-900/50 flex items-center justify-center text-purple-600 dark:text-purple-400 text-xs font-bold">
                              {user.username.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="flex flex-col min-w-0">
                            <span className="text-sm font-medium truncate">
                              @{user.username}
                            </span>
                            {user.name && (
                              <span className="text-xs text-gray-500 dark:text-gray-400 truncate">
                                {user.name}
                              </span>
                            )}
                          </div>
                        </button>
                      ))
                    ) : !isMentionSearching ? (
                      <div className="p-4 text-center text-sm text-gray-500 dark:text-gray-400">
                        No users found
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
          </div>
          {showPreview && (
            <div className="mt-2 p-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50 text-sm break-words overflow-hidden whitespace-pre-wrap">
              {newComment ? (
                parseCommentFormatting(newComment, "preview")
              ) : (
                <span className="text-gray-400">Nothing to preview</span>
              )}
            </div>
          )}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mt-2 gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                ref={emojiButtonRef}
                type="button"
                onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 text-sm"
                title="Add emoji"
              >
                😊
              </button>
              <button
                type="button"
                onClick={() => setShowGifSelector(!showGifSelector)}
                className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 text-sm"
                title="Add GIF"
              >
                GIF
              </button>
              <button
                type="button"
                onClick={() => setShowPreview(!showPreview)}
                className="text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 text-sm flex items-center gap-1"
                title="Toggle preview"
              >
                {showPreview ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span className="hidden sm:inline">
                  {showPreview ? "Hide" : "Preview"}
                </span>
              </button>
              {isLoggedIn && (
                <label className="inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    className="sr-only peer"
                    checked={isAnonymous}
                    onChange={(e) => setIsAnonymous(e.target.checked)}
                  />
                  <div className="relative w-9 h-5 bg-gray-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-purple-300 dark:peer-focus:ring-purple-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-purple-600"></div>
                  <span className="ms-2 text-xs text-gray-500 dark:text-gray-400">
                    Post Anonymously
                  </span>
                </label>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-400">
                {newComment.length}/500
              </span>
              <button
                onClick={handleSubmitComment}
                disabled={(!newComment.trim() && !selectedGif) || loading}
                className="px-3 py-1.5 text-sm font-medium bg-purple-500 text-white rounded-lg hover:bg-purple-600 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? "Posting..." : "Post Comment"}
              </button>
            </div>
          </div>
          {showEmojiPicker && (
            <div className="mt-2">
              <EmojiPicker
                onSelect={handleEmojiSelect}
                onClose={() => setShowEmojiPicker(false)}
                anchorRef={emojiButtonRef}
              />
            </div>
          )}
          {showGifSelector && (
            <div className="mt-2">
              <GifSelector
                onSelect={(gifData: {
                  url: string;
                  id: string;
                  source: string;
                }) => {
                  setSelectedGif(gifData);
                  setShowGifSelector(false);
                }}
                onClose={() => setShowGifSelector(false)}
              />
            </div>
          )}
          {selectedGif && (
            <div className="mt-2 max-w-[240px]">
              <CommentGifImage
                src={selectedGif.url}
                alt="Selected GIF preview"
                eager
              />
              <div className="mt-1.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedGif(null)}
                  aria-label="Remove selected GIF"
                  className="px-2 py-1 text-xs rounded-lg text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-white/10 hover:bg-gray-100 dark:hover:bg-white/10 hover:text-red-500 transition-colors"
                >
                  Remove GIF ×
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="space-y-3">
        {renderedComments.map((comment, index) => (
          <CommentCard
            key={`comment-${comment.id || "comment"}-${index}`}
            comment={comment}
            index={index}
            postId={postId}
            onReport={handleReport}
            onDelete={handleDelete}
            onReply={allowReply ? handleReply : undefined}
            allowReply={allowReply}
            onModDelete={showModActions ? handleModDelete : undefined}
            onEdit={handleEdit}
            showPostPreview={showPostPreview}
          />
        ))}
      </div>

      {loading && (
        <div className="p-4 text-center text-gray-500 text-sm">
          Loading comments...
        </div>
      )}

      {!loading && hasMore && (
        <button
          onClick={handleLoadMore}
          className="w-full py-2 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
        >
          Load more comments
        </button>
      )}

      {!loading && !hasMore && comments.length > 0 && !allCommentsFilteredOut && (
        <div className="p-4 text-center text-gray-500 text-sm">
          No more comments to load
        </div>
      )}

      {allCommentsFilteredOut && (
        <div className="p-4 text-center text-gray-500 text-sm">
          All comments here are hidden by your content filter.
        </div>
      )}

      {!loading && comments.length === 0 && (
        <div className="p-4 text-center text-gray-500 text-sm">
          No comments yet. Be the first!
        </div>
      )}
    </div>
  );
}
