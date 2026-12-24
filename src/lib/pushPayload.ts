/**
 * Builds the Web Push payload for a Notification document.
 *
 * Pure functions only: a notification (as stored by NotificationService) goes
 * in, a small JSON-serializable payload comes out. Everything the browser
 * shows is derived from the notification itself - no extra DB lookups, no
 * extra content, and every value that ends up in a URL path is constrained to
 * a safe character set so a poisoned `data` field can never produce an
 * absolute/external link.
 */

export const PUSH_ICON = "/logos/1.png";
export const PUSH_BADGE = "/logos/1.png";
export const PUSH_FALLBACK_URL = "/notifications";

/** Content previews stay short enough for a two-line notification. */
const MAX_BODY_LENGTH = 100;

export interface PushNotificationPayload {
  title: string;
  body: string;
  icon: string;
  badge: string;
  /** Internal path the notification click opens. Always starts with a "/". */
  url: string;
  /** Coalescing key: a newer notification replaces an older same-tag one. */
  tag: string;
}

/** Minimal shape of a Notification document (only what push needs). */
export interface NotificationLike {
  type?: string;
  content?: string;
  relatedModel?: string;
  relatedId?: unknown;
  data?: Record<string, unknown> | null;
}

const ACTOR_TITLES: Record<string, string> = {
  comment: "New comment",
  reply: "New reply",
  like: "New like",
  favorite: "New favorite",
  mention: "New mention",
  follow: "New follower",
  dm: "New message",
};

/**
 * Notification types that deep-link to a comment inside a post. Keeps the
 * `#comment-<id>` anchor logic in one place.
 */
const COMMENT_ANCHORED_TYPES = new Set(["comment", "reply", "mention"]);

/** Collapses whitespace and trims a preview to `MAX_BODY_LENGTH`. */
export function previewNotificationText(value: unknown): string {
  if (typeof value !== "string") return "";
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  if (collapsed.length <= MAX_BODY_LENGTH) return collapsed;
  return `${collapsed.slice(0, MAX_BODY_LENGTH - 1).trimEnd()}…`;
}

/**
 * Path segments (post id, comment id, username, conversation id) must be
 * URL-safe. Anything else is dropped rather than escaped, so a weird id
 * degrades to the safe `/notifications` link instead of an open redirect.
 */
function safeSegment(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(trimmed)) return null;
  return trimmed;
}

/** Blog slugs are lowercase alphanumeric with dashes, up to 200 chars. */
function safeBlogSlug(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const slug = value.trim();
  return /^[a-z0-9-]{1,200}$/.test(slug) ? slug : null;
}

/** Defense in depth: only same-origin internal paths may be opened. */
function toInternalPath(path: string): string {
  return path.startsWith("/") && !path.startsWith("//")
    ? path
    : PUSH_FALLBACK_URL;
}

/**
 * Where a click on the notification lands. Mirrors the link logic of the
 * NotificationBell (canonical `data.postId` first, never the Mongo `_id`).
 */
export function buildPushUrl(notification: NotificationLike): string {
  const type = notification.type ?? "";
  const data = (notification.data ?? {}) as Record<string, unknown>;

  switch (type) {
    case "follow": {
      const username = safeSegment(data.followerUsername ?? data.actorUsername);
      return username ? `/user/${username}` : PUSH_FALLBACK_URL;
    }
    case "dm": {
      const conversationId = safeSegment(data.conversationId);
      return conversationId
        ? `/messages?c=${conversationId}`
        : PUSH_FALLBACK_URL;
    }
    case "tagUpdate": {
      const postId = safeSegment(data.postId);
      return postId ? `/post/${postId}` : PUSH_FALLBACK_URL;
    }
    case "blog": {
      const slug = safeBlogSlug(data.blogSlug ?? data.slug);
      return slug ? `/f0ck/blog/${slug}` : "/f0ck/blog";
    }
    case "premiumGift": {
      return "/account#section-premium-points";
    }
    default: {
      const postId = safeSegment(data.postId);
      if (!postId) return PUSH_FALLBACK_URL;
      if (!COMMENT_ANCHORED_TYPES.has(type)) return `/post/${postId}`;
      const commentId = safeSegment(data.commentId);
      return commentId
        ? `/post/${postId}#comment-${commentId}`
        : `/post/${postId}`;
    }
  }
}

function buildTexts(notification: NotificationLike): {
  title: string;
  body: string;
} {
  const type = notification.type ?? "";
  const data = (notification.data ?? {}) as Record<string, unknown>;
  const actor =
    typeof data.actorName === "string" && data.actorName.trim()
      ? data.actorName.trim()
      : null;

  const contentPreview =
    previewNotificationText(data.commentContent) ||
    previewNotificationText(data.messagePreview) ||
    previewNotificationText(notification.content);

  // Follows read better as "@user started following you".
  if (type === "follow") {
    const username = safeSegment(data.followerUsername ?? data.actorUsername);
    return {
      title: actor ? `New follower from ${actor}` : "New follower",
      body: username ? `@${username} started following you` : contentPreview,
    };
  }

  const base = ACTOR_TITLES[type];
  if (base) {
    return {
      title: actor ? `${base} from ${actor}` : base,
      body: contentPreview,
    };
  }

  if (type === "tagUpdate") {
    return { title: "New post in your tags", body: contentPreview };
  }

  if (type === "premiumGift") {
    return {
      title: "Premium gift",
      body: previewNotificationText(notification.content) || "You have a Premium gift update",
    };
  }

  if (type === "blog") {
    const blogTitle =
      typeof data.blogTitle === "string" ? data.blogTitle.trim() : "";
    return {
      title: blogTitle ? `New on the blog: ${blogTitle}`.slice(0, 120) : "New blog post",
      body:
        previewNotificationText(data.blogExcerpt) ||
        "Read the new post on the f0ck blog",
    };
  }

  // Unknown/system types: the stored content IS the message. It becomes the
  // title, and the body stays empty instead of repeating the same sentence.
  const fallback =
    typeof notification.content === "string"
      ? notification.content.trim().slice(0, 120)
      : "";

  return {
    title: fallback || "New notification",
    body: "",
  };
}

/**
 * Coalescing key. A new comment on the same post replaces the pending
 * notification instead of stacking up five of them in the tray.
 */
function buildTag(notification: NotificationLike): string {
  const type = notification.type ?? "notification";
  const data = (notification.data ?? {}) as Record<string, unknown>;
  const target =
    safeSegment(data.commentId) ??
    safeSegment(data.conversationId) ??
    safeSegment(data.postId) ??
    safeSegment(data.followerUsername) ??
    safeSegment(data.giftId) ??
    safeBlogSlug(data.blogSlug) ??
    "";
  return `f0ck:${type}:${target}`.slice(0, 120);
}

/** Builds the full payload for one Notification document. */
export function buildPushPayload(
  notification: NotificationLike,
): PushNotificationPayload {
  const { title, body } = buildTexts(notification);

  return {
    title,
    body,
    icon: PUSH_ICON,
    badge: PUSH_BADGE,
    url: toInternalPath(buildPushUrl(notification)),
    tag: buildTag(notification),
  };
}
