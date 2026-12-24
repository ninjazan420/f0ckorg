/**
 * Canonical notification preference keys.
 *
 * ONE source of truth for notification opt-outs. Every key maps 1:1 to a
 * Notification document `type` (see `notificationTypeToSettingKey`).
 * There is intentionally NO key for pool updates: pools have no
 * subscriber/watcher model, so there is no recipient set to notify —
 * exposing a toggle for them would be dead UI. If a subscription model
 * is added later, add the key here first.
 */
export const NOTIFICATION_SETTING_KEYS = [
  "comments",
  "replies",
  "likes",
  "favorites",
  "mentions",
  "system",
  "newFollowers",
  "dms",
  "tagUpdates",
  "premiumGifts",
] as const;

export type NotificationSettingKey = (typeof NOTIFICATION_SETTING_KEYS)[number];

export type NotificationType =
  | "comment"
  | "reply"
  | "like"
  | "favorite"
  | "mention"
  | "follow"
  | "dm"
  | "tagUpdate"
  | "premiumGift"
  | "system";

export type NotificationSettings = Record<NotificationSettingKey, boolean>;

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  comments: true,
  replies: true,
  likes: true,
  favorites: true,
  mentions: true,
  system: true,
  newFollowers: true,
  dms: true,
  tagUpdates: true,
  premiumGifts: true,
};

const TYPE_TO_KEY: Record<NotificationType, NotificationSettingKey> = {
  comment: "comments",
  reply: "replies",
  like: "likes",
  favorite: "favorites",
  mention: "mentions",
  follow: "newFollowers",
  dm: "dms",
  tagUpdate: "tagUpdates",
  premiumGift: "premiumGifts",
  system: "system",
};

/** Maps a Notification document type to its preference key. Pure. */
export function notificationTypeToSettingKey(
  type: string,
): NotificationSettingKey | null {
  return (TYPE_TO_KEY as Record<string, NotificationSettingKey>)[type] ?? null;
}

/**
 * Returns true when a notification of `type` may be created for a user
 * with the given settings. Unknown types default to ALLOWED (fail-open for
 * new types); a disabled key suppresses creation. Pure.
 */
export function isNotificationTypeEnabled(
  settings: Partial<NotificationSettings> | null | undefined,
  type: string,
): boolean {
  const key = notificationTypeToSettingKey(type);
  if (!key) return true;
  const value = settings?.[key];
  // Missing key (e.g. legacy user doc without the subdocument) = enabled.
  if (value === undefined) return true;
  return value !== false;
}

/**
 * Sanitizes untrusted input (API body / localStorage) into a complete
 * settings object. Unknown keys are dropped, non-booleans fall back to
 * the provided defaults. Pure.
 */
export function sanitizeNotificationSettings(
  input: unknown,
  defaults: NotificationSettings = DEFAULT_NOTIFICATION_SETTINGS,
): NotificationSettings {
  const out: NotificationSettings = { ...defaults };
  if (!input || typeof input !== "object") return out;
  for (const key of NOTIFICATION_SETTING_KEYS) {
    const v = (input as Record<string, unknown>)[key];
    if (typeof v === "boolean") out[key] = v;
  }
  return out;
}
