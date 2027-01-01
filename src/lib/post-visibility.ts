/**
 * Post visibility rules for uploader privacy settings.
 *
 * `isProfilePrivate` controls the profile page (bio, counters, uploads tab,
 * visitors). It must NOT remove the uploader's public posts from the global
 * feed/search - those posts are still public content and safe posts belong in
 * the index. Only an explicit `showUploads: false` hides uploads everywhere.
 * The owner and moderators still see their own hidden uploads.
 */

export type UploadPrivacy = {
  showUploads?: boolean | null;
} | null | undefined;

/** Mongo filter matching every author who explicitly hides their uploads. */
export const HIDDEN_UPLOADS_AUTHOR_FILTER = {
  "privacySettings.showUploads": false,
} as const;

export function isUploaderHiddenFromPosts(privacy: UploadPrivacy): boolean {
  return privacy?.showUploads === false;
}

export function isUploaderBlockedForViewer(
  privacy: UploadPrivacy,
  options: { isOwn?: boolean; isMod?: boolean } = {},
): boolean {
  if (options.isOwn || options.isMod) return false;
  return isUploaderHiddenFromPosts(privacy);
}
