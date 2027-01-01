"use client";

import { useState, ReactElement, useEffect, useRef } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { useSession } from "next-auth/react";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import { EmojiPicker } from "@/components/EmojiPicker";
import { GifSelector } from "@/components/GifSelector";
import { getImageUrlWithCacheBuster, safeUrl } from "@/lib/utils";
import { PremiumAvatar } from "@/components/PremiumAvatar";
import { PremiumUsername } from "@/components/PremiumUsername";
import {
  AtSign,
  User as UserIcon,
  Loader2,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Link2,
  Eye,
  EyeOff,
} from "lucide-react";
import { ReportModal } from "@/components/ReportModal";
import { ReactionBar } from "@/components/ReactionBar";
import { parseCommentFormatting } from "@/lib/commentFormatting";
import { CommentGifImage } from "@/components/CommentGifImage";
import { RoleBadge } from "@/components/RoleBadge";
import {
  buildCommentPermalink,
  postCommentPath,
} from "@/lib/comment-permalink";

const DEFAULT_AVATAR = "/images/defaultavatar.png";

interface UserSuggestion {
  id: string;
  username: string;
  name: string;
  avatar: string | null;
}

interface CommentProps {
  data: {
    id: string;
    content: string;
    author: {
      id: string;
      username: string;
      avatar: string | null;
      role?: "user" | "premium" | "moderator" | "admin" | "banned";
      premium?: {
        isActive?: boolean;
        nicknameStyle?: {
          type: "solid" | "gradient" | "animated";
          value: string | string[];
        } | null;
        avatarFrame?: "glow" | "fire" | "ice" | "emerald" | "neon" | "gold" | "rainbow" | null;
      } | boolean | null;
    };
    post: {
      id: string;
      title: string;
      numericId?: string;
      imageUrl?: string;
      videoUrl?: string;
      thumbnailUrl?: string;
      type?: "image" | "video" | "gif";
      nsfw?: boolean;
      /** Rating of the parent post — drives the content-rating blur. */
      contentRating?: string;
      meta?: {
        isVideo?: boolean;
      };
    };
    status: "pending" | "approved" | "rejected";
    replyTo?: {
      id: string;
      author: {
        username: string;
      };
      content: string;
    };
    createdAt: string;
    reports?: Array<{
      user: string;
      reason: string;
      createdAt: string;
    }>;
  };
  onReport?: (id: string, reason: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onReply?: (id: string, content: string) => Promise<void>;
  onModDelete?: (id: string) => Promise<void>;
  /**
   * Optional edit handler owned by the list. Staff (moderator/admin) may edit
   * every comment — including anonymous/ad comments with no author — so the
   * list keeps its own copy of the thread in sync after an edit.
   */
  onEdit?: (id: string, content: string) => Promise<void> | void;
  showPostPreview?: boolean;
  /**
   * False → Reply-Button (und Reply-Box) werden ausgeblendet statt als
   * toter Button zu scheitern (Server antwortet 403 bei geschlossenen
   * Kommentaren für Nicht-Staff).
   */
  allowReply?: boolean;
  /**
   * Deep link without a `#comment-<id>` fragment (`/comments?comment=<id>`):
   * the comment is highlighted right away, because the id travels in the
   * query string and the hash check below would never match.
   */
  highlight?: boolean;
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
    <div className="flex items-center gap-1 p-1.5 border border-b-0 border-gray-300 dark:border-gray-600 rounded-t-lg bg-gray-50 dark:bg-gray-800/50 flex-wrap">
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
        <Link2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

/**
 * Click-to-reveal wrapper for comment media on a filtered-out post rating.
 *
 * The media itself is blurred and made non-interactive; the overlay button is
 * the only way to see it. Mirrors the post grid: same rating rule everywhere,
 * never a silent reveal.
 */
function RevealableMedia({
  blurred,
  onReveal,
  children,
}: {
  blurred: boolean;
  onReveal: () => void;
  children: ReactNode;
}) {
  if (!blurred) return <>{children}</>;

  return (
    <div className="relative overflow-hidden rounded-lg">
      <div
        className="pointer-events-none select-none blur-2xl scale-110"
        aria-hidden="true"
      >
        {children}
      </div>
      <button
        type="button"
        onClick={onReveal}
        className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 bg-black/50 text-white text-[11px] font-medium backdrop-blur-sm transition-colors hover:bg-black/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-400"
      >
        <Eye className="w-4 h-4" />
        <span>Click to reveal</span>
      </button>
    </div>
  );
}

export function Comment({
  data,
  onReport,
  onDelete,
  onReply,
  onModDelete,
  onEdit,
  showPostPreview = true,
  allowReply = true,
  highlight = false,
}: CommentProps) {
  const { data: session } = useSession();
  // Site-wide content-rating filter: media of a comment whose parent post
  // rating is filtered out stays blurred behind a click-to-reveal overlay.
  const { ready: contentFilterReady, isBlurred } = useContentRatingFilter();
  const [mediaRevealed, setMediaRevealed] = useState(false);
  const [showReplyBox, setShowReplyBox] = useState(false);
  const [replyText, setReplyText] = useState("");

  const [suggestions, setSuggestions] = useState<UserSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const replyEmojiButtonRef = useRef<HTMLButtonElement>(null);

  const [showGifSelector, setShowGifSelector] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showReportDialog, setShowReportDialog] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState("");
  const [displayedContent, setDisplayedContent] = useState(data.content);
  const [showEditPreview, setShowEditPreview] = useState(false);
  const [selectedGif, setSelectedGif] = useState<{
    url: string;
    source: string;
  } | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [isHighlighted, setIsHighlighted] = useState(false);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [showReplyPreview, setShowReplyPreview] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  const author = data.author || {
    id: "",
    username: "Anonymous",
    avatar: null,
    role: "user",
  };

  // Deterministic locale/timezone so SSR HTML and client hydration always
  // match (prevents React #418 text mismatches on /comments for crawlers).
  const formattedDate = (() => {
    const date = new Date(data.createdAt);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("en-US", { timeZone: "UTC" });
  })();

  // Canonical permalink for the copy button (`/comment/<id>`, falling back to
  // the post anchor). The timestamp link keeps its in-context anchor.
  const permalinkPath = buildCommentPermalink({
    postId: data.post?.id || data.post?.numericId,
    commentId: data.id,
  });
  const timestampHref =
    postCommentPath({
      postId: data.post?.id || data.post?.numericId,
      commentId: data.id,
    }) ?? `#comment-${data.id}`;

  const handleCopyPermalink = async () => {
    const absoluteUrl =
      typeof window !== "undefined" && permalinkPath.startsWith("/")
        ? `${window.location.origin}${permalinkPath}`
        : permalinkPath;

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(absoluteUrl);
      } else {
        // Insecure contexts / older browsers: the value is short and internal,
        // so the classic temporary-textarea copy is enough.
        const textarea = document.createElement("textarea");
        textarea.value = absoluteUrl;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 2000);
    } catch (error) {
      console.warn("Could not copy the comment link:", error);
    }
  };

  const getUserUrl = (username: string) => {
    if (username === "Anonymous") return "";
    return `/user/${username.toLowerCase()}`;
  };

  const getRoleBadge = (role?: string, premium?: unknown) => {
    const isPremium =
      premium === true ||
      (typeof premium === "object" &&
        premium !== null &&
        (premium as { isActive?: boolean }).isActive === true);
    // Centralized priority (banned > admin > moderator > premium);
    // regular members show no badge in comments (unchanged visual behavior).
    if (!role && !isPremium) return null;
    return <RoleBadge role={role} premium={isPremium} hideMember />;
  };

  useEffect(() => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash;
      if (hash === `#comment-${data.id}`) {
        setIsHighlighted(true);
        setTimeout(() => {
          const element = document.getElementById(`comment-${data.id}`);
          if (element) {
            element.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }, 500);
        setTimeout(() => {
          setIsHighlighted(false);
        }, 4000);
      }
    }
  }, [data.id]);

  // `highlight` (query-string deep link, no fragment) is applied straight as a
  // class below instead of via state: no effect, no fade, no extra render.

  const handleStartEdit = () => {
    setEditText(data.content);
    setIsEditing(true);
    setShowEditPreview(false);
  };

  const handleSaveEdit = async () => {
    if (!editText.trim() || isSubmitting) return;
    if (!data.id) {
      alert("Error updating comment: Invalid ID");
      setIsEditing(false);
      return;
    }

    try {
      setIsSubmitting(true);
      if (onEdit) {
        // The list owns the request (and its own copy of the thread), so an
        // edit of someone else's / an anonymous comment stays in sync.
        await onEdit(data.id, editText);
      } else {
        const response = await fetch(`/api/comments/${data.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: editText }),
        });

        if (!response.ok) {
          throw new Error(`Failed to update comment: ${response.status}`);
        }
      }

      setDisplayedContent(editText);
      setIsEditing(false);
    } catch (error) {
      console.error("Error updating comment:", error);
      alert("Error updating comment. Please try again later.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReply = async () => {
    if ((!replyText.trim() && !selectedGif) || !onReply || isSubmitting) return;

    try {
      setIsSubmitting(true);
      let finalContent = replyText || "";
      if (selectedGif) {
        if (finalContent.trim()) {
          finalContent = finalContent.trim() + ` [GIF:${selectedGif.url}]`;
        } else {
          finalContent = `[GIF:${selectedGif.url}]`;
        }
      }

      await onReply(data.id, finalContent);
      setReplyText("");
      setSelectedGif(null);
      setShowPreview(false);
      setShowReplyPreview(false);
      setShowReplyBox(false);
    } catch (error) {
      console.error("Error posting reply:", error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!onDelete || isSubmitting) return;
    if (!data.id) return;

    try {
      setIsSubmitting(true);
      await onDelete(data.id);
    } catch (error) {
      console.error("Error deleting comment:", error);
      alert("Error deleting comment. Please try again later.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEmojiSelect = (emoji: string) => {
    const textarea = textareaRef.current;
    if (textarea) {
      const start = textarea.selectionStart ?? replyText.length;
      const end = textarea.selectionEnd ?? replyText.length;
      const next = replyText.slice(0, start) + emoji + replyText.slice(end);
      setReplyText(next);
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
      setReplyText((prev) => prev + emoji);
    }
    setShowEmojiPicker(false);
  };

  const handleEmojiSelectEdit = (emoji: string) => {
    const textarea = editTextareaRef.current;
    if (textarea) {
      const start = textarea.selectionStart ?? editText.length;
      const end = textarea.selectionEnd ?? editText.length;
      const next = editText.slice(0, start) + emoji + editText.slice(end);
      setEditText(next);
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
      setEditText((prev) => prev + emoji);
    }
  };

  const handleGifSelect = (gifData: {
    url: string;
    id: string;
    source: string;
  }) => {
    setSelectedGif({ url: gifData.url, source: gifData.source });
    setShowPreview(true);
    setShowGifSelector(false);
  };

  const canModerate =
    session?.user?.role && ["moderator", "admin"].includes(session.user.role);
  // A comment inherits the rating of its parent post. A comment whose post is
  // gone has no rating at all — treat it as safe so it is never dropped.
  const commentRating = data.post?.contentRating ?? "safe";
  // Staff see everything they moderate, unblurred and unfiltered.
  const mediaBlurred =
    contentFilterReady && !canModerate && isBlurred(commentRating);
  // Anonymous visitors can never reveal restricted media before signing in.
  const mediaHidden =
    mediaBlurred &&
    (!mediaRevealed || (!session?.user && commentRating !== "safe"));
  const isAuthor =
    session?.user?.id && author.id && session.user.id === author.id;
  const isPending = data.status === "pending";
  const isRejected = data.status === "rejected";

  useEffect(() => {
    if (!showSuggestions || mentionQuery.length < 1) {
      setSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const response = await fetch(
          `/api/users/search?q=${encodeURIComponent(mentionQuery)}&limit=5`,
        );
        if (response.ok) {
          const data = await response.json();
          setSuggestions(data);
          setSelectedIndex(0);
        }
      } catch (error) {
        console.error("Error fetching user suggestions:", error);
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [mentionQuery, showSuggestions]);

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    const cursorPosition = e.target.selectionStart;
    setReplyText(value);

    const textBeforeCursor = value.substring(0, cursorPosition);
    const lastAtSymbolIndex = textBeforeCursor.lastIndexOf("@");

    if (lastAtSymbolIndex !== -1) {
      const query = textBeforeCursor.substring(lastAtSymbolIndex + 1);
      if (!query.includes(" ")) {
        setMentionQuery(query);
        setShowSuggestions(true);
        return;
      }
    }

    setShowSuggestions(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Ctrl/Cmd+Enter posts the reply; plain Enter stays a newline.
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      handleReply();
      return;
    }
    if (
      showSuggestions &&
      suggestions.length > 0 &&
      mentionQuery.length > 0
    ) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % suggestions.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex(
          (prev) => (prev - 1 + suggestions.length) % suggestions.length,
        );
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        selectSuggestion(suggestions[selectedIndex]);
      } else if (e.key === "Escape") {
        setShowSuggestions(false);
      }
    }
  };

  const selectSuggestion = (user: UserSuggestion) => {
    if (!textareaRef.current) return;

    const cursorPosition = textareaRef.current.selectionStart;
    const textBeforeCursor = replyText.substring(0, cursorPosition);
    const textAfterCursor = replyText.substring(cursorPosition);
    const lastAtSymbolIndex = textBeforeCursor.lastIndexOf("@");

    const newReplyText =
      textBeforeCursor.substring(0, lastAtSymbolIndex) +
      `@${user.username} ` +
      textAfterCursor;

    setReplyText(newReplyText);
    setShowSuggestions(false);

    setTimeout(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        const newCursorPos = lastAtSymbolIndex + user.username.length + 2;
        textareaRef.current.setSelectionRange(newCursorPos, newCursorPos);
      }
    }, 0);
  };

  if (isRejected && !canModerate) return null;

  const renderContent = (text: string) => {
    if (!text) return null;

    const gifRegex = /\[GIF:(https?:\/\/[^\]]+)\]/gi;
    const urlRegex =
      /(https?:\/\/[^\s]+\.(gif|png|jpg|jpeg|webp|bmp))(?:\?[^\s]*)?/gi;
    const mentionRegex = /@([a-zA-Z0-9_]+)/g;
    const normalUrlRegex =
      /(https?:\/\/[^\s]+)(?!\.(gif|png|jpg|jpeg|webp|bmp))/gi;

    const textWithLineBreaks = text.replace(/<br\s*\/?>/gi, "\n");

    const gifMatches = Array.from(textWithLineBreaks.matchAll(gifRegex) || []);
    const urlMatches: string[] = textWithLineBreaks.match(urlRegex) || [];
    const mentionMatches = Array.from(
      textWithLineBreaks.matchAll(mentionRegex) || [],
    );
    const normalUrlMatches = Array.from(
      textWithLineBreaks.matchAll(normalUrlRegex) || [],
    );

    if (
      gifMatches.length === 0 &&
      urlMatches.length === 0 &&
      mentionMatches.length === 0 &&
      normalUrlMatches.length === 0
    ) {
      return (
        <span className="whitespace-pre-wrap break-words">
          {parseCommentFormatting(textWithLineBreaks)}
        </span>
      );
    }

    let processedText = textWithLineBreaks;
    processedText = processedText.replace(gifRegex, "\n[gif-media]\n");

    const tempProcessedText = processedText;
    urlMatches.forEach((url) => {
      if (
        !gifMatches.some((match) => match[1] === url) &&
        tempProcessedText.includes(url)
      ) {
        processedText = processedText.replaceAll(url, "\n[url-media]\n");
      }
    });

    mentionMatches.forEach((match) => {
      const fullMatch = match[0];
      processedText = processedText.replaceAll(
        fullMatch,
        `\n[mention:${match[1]}]\n`,
      );
    });

    normalUrlMatches.forEach((match) => {
      const url = match[0];
      if (!gifMatches.some((m) => m[1] === url) && !urlMatches.includes(url)) {
        processedText = processedText.replaceAll(
          url,
          `\n[normal-url:${url}]\n`,
        );
      }
    });

    const textParts = processedText.split("\n");
    const result: ReactElement[] = [];
    let gifIndex = 0;
    let urlIndex = 0;
    let mentionIndex = 0;

    textParts.forEach((part, index) => {
      if (part === "[gif-media]" && gifIndex < gifMatches.length) {
        const gifUrl = gifMatches[gifIndex][1];
        result.push(
          <div key={`gif-${index}`} className="my-2 max-w-full">
            <RevealableMedia
              blurred={mediaHidden}
              onReveal={() => setMediaRevealed(true)}
            >
              <CommentGifImage src={gifUrl} alt="GIF attached to comment" />
            </RevealableMedia>
          </div>,
        );
        gifIndex++;
      } else if (part === "[url-media]" && urlIndex < urlMatches.length) {
        const url = urlMatches[urlIndex];
        const mediaUrl = safeUrl(url);
        result.push(
          <div key={`url-${index}`} className="my-2 max-w-full">
            <RevealableMedia
              blurred={mediaHidden}
              onReveal={() => setMediaRevealed(true)}
            >
              {mediaUrl ? (
                <a
                  href={mediaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open attached image: ${mediaUrl}`}
                >
                  <CommentGifImage
                    src={mediaUrl}
                    alt="Image attached to comment"
                  />
                </a>
              ) : (
                <span className="break-all text-xs text-gray-500">
                  {url}
                </span>
              )}
            </RevealableMedia>
          </div>,
        );
        urlIndex++;
      } else if (part.startsWith("[mention:") && part.endsWith("]")) {
        const username = part.substring(9, part.length - 1);
        // The parser only produces [A-Za-z0-9_] names; encoding keeps the
        // value inert even if that ever changes.
        const mentionHref = `/user/${encodeURIComponent(username)}`;
        result.push(
          <a
            key={`mention-${index}`}
            href={mentionHref}
            className="text-purple-600 dark:text-purple-400 font-medium hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            @{username}
          </a>,
        );
        mentionIndex++;
      } else if (part.startsWith("[normal-url:") && part.endsWith("]")) {
        const url = part.substring(12, part.length - 1);
        const linkUrl = safeUrl(url);
        result.push(
          linkUrl ? (
            <a
              key={`normal-url-${index}`}
              href={linkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 dark:text-blue-400 hover:underline break-all"
            >
              {linkUrl}
            </a>
          ) : (
            <span
              key={`normal-url-${index}`}
              className="break-all text-gray-500"
            >
              {url}
            </span>
          ),
        );
      } else if (part.trim() === "") {
        // Preserve blank lines: consecutive newlines must stay visible.
        result.push(<br key={`br-${index}`} />);
      } else if (part.trim() !== "") {
        result.push(
          <span
            key={`text-${index}`}
            className="whitespace-pre-wrap break-words"
          >
            {parseCommentFormatting(part, `text-${index}`)}
          </span>,
        );
      }
    });

    return <>{result}</>;
  };

  const handleStartReply = () => {
    setShowReplyBox(true);
  };

  return (
    <div
      id={`comment-${data.id}`}
      className={`p-3 rounded-xl shadow-xs mb-3 transition-colors ${
        isRejected
          ? "bg-red-50/80 border border-red-200 dark:bg-red-950/10 dark:border-red-900/30"
          : isPending
            ? "bg-yellow-50/80 border border-yellow-200 dark:bg-yellow-950/10 dark:border-yellow-900/30"
            : isHighlighted || highlight
              ? "bg-purple-50/50 dark:bg-purple-900/20 border border-purple-300 dark:border-purple-700"
              : "bg-white/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800"
      }`}
    >
      {data.replyTo && (
        <div className="mb-2 text-sm text-gray-500 dark:text-gray-400">
          <span className="mr-1">↳</span>
          Reply to{" "}
          <span className="font-medium text-gray-700 dark:text-gray-300">
            {data.replyTo.author?.username || "Anonymous"}
          </span>
          {data.replyTo.content && (
            <span className="ml-1 text-xs text-gray-400 dark:text-gray-400 truncate">
              —{" "}
              {data.replyTo.content.length > 60
                ? data.replyTo.content.substring(0, 60) + "..."
                : data.replyTo.content}
            </span>
          )}
        </div>
      )}

      <div className="flex items-start gap-3">
        {author.username === "Anonymous" ? (
          <div className="flex-shrink-0">
            <PremiumAvatar
              src={
                author.avatar ? getImageUrlWithCacheBuster(author.avatar) : null
              }
              alt={author.username}
              size={32}
              isPremium={["premium", "admin", "moderator"].includes(author.role || "")}
              frame={(author.premium as any)?.avatarFrame || null}
            />
          </div>
        ) : (
          <Link href={getUserUrl(author.username)} className="flex-shrink-0">
            <PremiumAvatar
              src={
                author.avatar ? getImageUrlWithCacheBuster(author.avatar) : null
              }
              alt={author.username}
              size={32}
              isPremium={["premium", "admin", "moderator"].includes(author.role || "")}
              frame={(author.premium as any)?.avatarFrame || null}
            />
          </Link>
        )}

        <div className="flex-grow min-w-0 overflow-hidden">
          <div className="flex items-center flex-wrap gap-2">
            {author.username === "Anonymous" ? (
              <span className="font-semibold text-sm text-gray-900 dark:text-gray-100">
                {author.username}
              </span>
            ) : (
              <Link
                href={getUserUrl(author.username)}
                className="font-semibold text-sm text-gray-900 dark:text-gray-100 hover:underline"
              >
                <PremiumUsername
                  username={author.username}
                  isPremium={["premium", "admin", "moderator"].includes(author.role || "")}
                  nicknameStyle={(author.premium as any)?.nicknameStyle || null}
                  font={(author.premium as any)?.font || null}
                />
              </Link>
            )}
            {getRoleBadge(author.role, (author as any).premium)}
            <Link
              href={timestampHref}
              className="text-xs text-gray-500 hover:text-purple-500"
            >
              {formattedDate}
            </Link>
            <button
              type="button"
              onClick={handleCopyPermalink}
              aria-label={
                linkCopied ? "Comment link copied" : "Copy link to this comment"
              }
              title={linkCopied ? "Copied" : "Copy link"}
              className="text-xs text-gray-500 hover:text-purple-500 transition-colors"
            >
              {linkCopied ? "Copied" : "Copy link"}
            </button>
            {data.status === "pending" && (
              <span className="px-1.5 py-0.5 text-[10px] rounded bg-yellow-500/20 text-yellow-700 dark:text-yellow-300 border border-yellow-500/30">
                Pending
              </span>
            )}
          </div>

          {isEditing ? (
            <div className="space-y-2 mt-1">
              <FormattingToolbar
                textareaRef={editTextareaRef}
                value={editText}
                onChange={setEditText}
              />
              {showEditPreview ? (
                <div className="min-h-[80px] p-2 rounded-lg rounded-t-none border border-gray-200 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50 text-sm break-words overflow-hidden whitespace-pre-wrap">
                  {editText ? (
                    renderContent(editText)
                  ) : (
                    <span className="text-gray-400">Nothing to preview</span>
                  )}
                </div>
              ) : (
                <textarea
                  ref={editTextareaRef}
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  className="w-full p-2 rounded-lg rounded-t-none border border-gray-200 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50 resize-none text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                  rows={3}
                  placeholder="Edit your comment..."
                />
              )}
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-500">
                    {editText.length}/500
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowEditPreview(!showEditPreview)}
                    className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
                    title="Toggle preview"
                  >
                    {showEditPreview ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                    className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
                    title="Add emoji"
                  >
                    😊
                  </button>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setIsEditing(false);
                      setEditText(displayedContent);
                    }}
                    className="px-2 py-1 text-xs rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveEdit}
                    disabled={isSubmitting || !editText.trim()}
                    className="px-3 py-1 text-xs rounded-lg bg-purple-500 text-white hover:bg-purple-600 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSubmitting ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>
              {showEmojiPicker && (
                <div className="mt-1">
                  <EmojiPicker
                    onSelect={handleEmojiSelectEdit}
                    onClose={() => setShowEmojiPicker(false)}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="text-sm mt-1 text-gray-800 dark:text-gray-200 break-words overflow-hidden">
              {renderContent(displayedContent)}
            </div>
          )}

          {showPostPreview && data.post && data.post.title && (
            <div className="mt-2 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              {(data.post.thumbnailUrl || data.post.imageUrl) &&
                (mediaHidden ? (
                  <button
                    type="button"
                    onClick={() => setMediaRevealed(true)}
                    aria-label="Reveal comment media"
                    className="relative flex-shrink-0 w-10 h-10 rounded overflow-hidden group"
                  >
                    <Image
                      src={getImageUrlWithCacheBuster(
                        data.post.thumbnailUrl || data.post.imageUrl || "",
                      )}
                      alt={data.post.title}
                      width={40}
                      height={40}
                      className="object-cover w-full h-full blur-md scale-110"
                      unoptimized
                    />
                    <span className="absolute inset-0 z-10 flex items-center justify-center bg-black/40 text-white backdrop-blur-sm">
                      <Eye className="w-3.5 h-3.5" />
                    </span>
                  </button>
                ) : (
                  <Link
                    href={
                      data.post.id
                        ? `/post/${String(data.post.id)}`
                        : `/post/${String(data.post.numericId)}`
                    }
                    className="relative flex-shrink-0 w-10 h-10 rounded overflow-hidden group"
                  >
                    <Image
                      src={getImageUrlWithCacheBuster(
                        data.post.thumbnailUrl || data.post.imageUrl || "",
                      )}
                      alt={data.post.title}
                      width={40}
                      height={40}
                      className={`object-cover w-full h-full ${
                        data.post.nsfw ? "blur-md" : ""
                      }`}
                      unoptimized
                    />
                    {data.post.nsfw && (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="text-[7px] font-bold text-white px-1 py-0.5 bg-red-500/80 rounded">
                          NSFW
                        </span>
                      </div>
                    )}
                  </Link>
                ))}
              <span className="mr-1">💬</span>
              Comment on:{" "}
              <Link
                href={
                  data.post.id
                    ? `/post/${String(data.post.id)}`
                    : `/post/${String(data.post.numericId)}`
                }
                className="text-purple-600 dark:text-purple-400 hover:underline font-medium"
              >
                {data.post.title}
              </Link>
            </div>
          )}

          {!isEditing && (
            <div className="mt-1 flex items-center gap-3 flex-wrap">
              {allowReply && onReply && (
                <button
                  onClick={handleStartReply}
                  className="text-xs text-gray-500 hover:text-purple-500 transition-colors"
                >
                  Reply
                </button>
              )}
              {!isAuthor && (
                <button
                  onClick={() => setShowReportDialog(true)}
                  className="text-xs text-gray-500 hover:text-red-500 transition-colors"
                >
                  Report
                </button>
              )}
              {session && (
                <>
                  {(isAuthor || canModerate) && (
                    <button
                      onClick={handleDelete}
                      className="text-xs text-gray-500 hover:text-red-500 transition-colors"
                      disabled={isSubmitting}
                    >
                      Delete
                    </button>
                  )}
                  {(isAuthor || canModerate) && (
                    <button
                      onClick={handleStartEdit}
                      className="text-xs text-gray-500 hover:text-blue-500 transition-colors"
                      title={
                        !isAuthor && canModerate
                          ? "Edit this comment as staff"
                          : undefined
                      }
                    >
                      Edit
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {!isEditing && data.id && (
            <div className="mt-1.5">
              {/* Anonymous reactions - no account needed */}
              <ReactionBar
                targetType="comment"
                targetId={data.id}
                compact
              />
            </div>
          )}

          {showReplyBox && allowReply && (
            <div className="mt-3 relative z-10">
              <FormattingToolbar
                textareaRef={textareaRef}
                value={replyText}
                onChange={setReplyText}
              />
              {showReplyPreview ? (
                <div className="min-h-[60px] p-2 rounded-lg rounded-t-none border border-gray-200 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50 text-sm break-words overflow-hidden whitespace-pre-wrap">
                  {replyText ? (
                    renderContent(replyText)
                  ) : (
                    <span className="text-gray-400">Nothing to preview</span>
                  )}
                </div>
              ) : (
                <textarea
                  ref={textareaRef}
                  value={replyText}
                  onChange={handleTextareaChange}
                  onKeyDown={handleKeyDown}
                  onBlur={() =>
                    setTimeout(() => setShowSuggestions(false), 200)
                  }
                  placeholder="Write a reply... (Enter = new line, Ctrl+Enter = send)"
                  className="w-full p-2 rounded-lg rounded-t-none border border-gray-200 dark:border-gray-700 bg-white/50 dark:bg-gray-800/50 resize-none text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                  rows={3}
                  name="reply"
                />
              )}

              {showSuggestions && (mentionQuery.length > 0 || isSearching) && (
                <div className="absolute z-50 bottom-full left-0 mb-2 w-full max-w-xs sm:w-64 bg-white dark:bg-gray-800 rounded-lg shadow-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                  <div className="p-2 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between bg-gray-50 dark:bg-gray-900/50">
                    <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <AtSign className="w-3 h-3" /> Mentions
                    </span>
                    {isSearching && (
                      <Loader2 className="w-3 h-3 animate-spin text-purple-500" />
                    )}
                  </div>
                  <div className="max-h-48 overflow-y-auto">
                    {suggestions.length > 0 ? (
                      suggestions.map((user, index) => (
                        <button
                          key={user.id}
                          type="button"
                          onClick={() => selectSuggestion(user)}
                          onMouseEnter={() => setSelectedIndex(index)}
                          className={`w-full flex items-center gap-3 p-2 text-left transition-colors ${
                            index === selectedIndex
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
                            <div className="w-8 h-8 rounded-full bg-purple-100 dark:bg-purple-900/50 flex items-center justify-center text-purple-600 dark:text-purple-400">
                              <UserIcon className="w-4 h-4" />
                            </div>
                          )}
                          <div className="flex flex-col min-w-0">
                            <span className="text-sm font-medium truncate">
                              @{user.username}
                            </span>
                            <span className="text-xs text-gray-500 dark:text-gray-400 truncate">
                              {user.name}
                            </span>
                          </div>
                        </button>
                      ))
                    ) : !isSearching ? (
                      <div className="p-4 text-center text-sm text-gray-500 dark:text-gray-400">
                        No users found
                      </div>
                    ) : null}
                  </div>
                </div>
              )}

              {selectedGif && showPreview && (
                <div className="mt-2 p-2 border border-gray-200 dark:border-white/10 bg-white/20 dark:bg-white/5 rounded-lg">
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedGif(null);
                        setShowPreview(false);
                      }}
                      aria-label="Remove selected GIF"
                      className="absolute top-2 right-2 z-10 bg-black/70 text-white rounded-full w-6 h-6 flex items-center justify-center hover:bg-black/90 transition-colors"
                    >
                      ×
                    </button>
                    <div className="my-2 max-w-[320px]">
                      <CommentGifImage
                        src={selectedGif.url}
                        alt="Selected GIF preview"
                        eager
                      />
                    </div>
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400 mt-1 text-center">
                    This GIF will be sent with your comment.
                  </div>
                </div>
              )}

              <div className="mt-2 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-gray-500">
                    {replyText.length}/500
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowReplyPreview(!showReplyPreview)}
                    className="p-1.5 rounded hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
                    title="Toggle preview"
                  >
                    {showReplyPreview ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowGifSelector(!showGifSelector);
                      setShowEmojiPicker(false);
                    }}
                    className="px-2 py-1 text-xs rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                  >
                    🎨 GIF
                  </button>
                  {showGifSelector && (
                    <GifSelector
                      onSelect={handleGifSelect}
                      onClose={() => setShowGifSelector(false)}
                    />
                  )}
                  <button
                    ref={replyEmojiButtonRef}
                    type="button"
                    onClick={() => {
                      setShowEmojiPicker(!showEmojiPicker);
                      setShowGifSelector(false);
                    }}
                    className="px-2 py-1 text-xs rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                  >
                    😊 Emoji
                  </button>
                  {showEmojiPicker && (
                    <EmojiPicker
                      onSelect={handleEmojiSelect}
                      onClose={() => setShowEmojiPicker(false)}
                      anchorRef={replyEmojiButtonRef}
                    />
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      setShowReplyBox(false);
                      setReplyText("");
                      setSelectedGif(null);
                      setShowReplyPreview(false);
                    }}
                    className="px-3 py-1 text-xs rounded-lg text-gray-600 hover:text-gray-700 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleReply}
                    disabled={
                      (!replyText.trim() && !selectedGif) || isSubmitting
                    }
                    className="px-3 py-1 text-xs rounded-lg bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSubmitting ? "Posting..." : "Reply"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {showReportDialog && (
            <ReportModal
              isOpen={showReportDialog}
              onClose={() => setShowReportDialog(false)}
              targetId={data.id}
              targetType="comment"
              targetTitle={displayedContent}
            />
          )}
        </div>
      </div>
    </div>
  );
}
