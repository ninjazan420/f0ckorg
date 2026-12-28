/**
 * Pure post-title cleaner shared by metadata, JSON-LD, sitemaps and the
 * visible post heading. Returns a human-readable title derived from tags and
 * uploader when the stored title looks like a filename/URL/id; otherwise the
 * stored title is kept unchanged.
 */
export function cleanPostTitle(params: {
  title?: string;
  tags?: string[];
  authorName?: string;
  postId: string | number;
  isVideo?: boolean;
}): string {
  const rawTitle = (params.title || "").trim();
  const looksLikeFilename =
    /\.\w{2,5}$/.test(rawTitle) || /_/.test(rawTitle);
  const looksLikeUrl = /\b[a-z0-9-]+\.[a-z]{2,}\b/i.test(rawTitle);
  const looksLikeId = /^\S+\s+\d{6,}$/.test(rawTitle);
  const hasDigits = /\d/.test(rawTitle);
  const isCamelCase = /^[A-Z][a-z]+[A-Z]/.test(rawTitle);
  const tooLong = rawTitle.length > 60;
  const isBadTitle =
    !rawTitle ||
    looksLikeFilename ||
    looksLikeUrl ||
    looksLikeId ||
    hasDigits ||
    isCamelCase ||
    tooLong;
  const tagLabel = params.tags?.slice(0, 3).join(", ");
  const authorLabel = params.authorName ? `by ${params.authorName}` : undefined;
  if (isBadTitle) {
    const cleaned = [tagLabel, authorLabel].filter(Boolean).join(" ");
    if (cleaned) return cleaned;
    return params.isVideo
      ? `Video #${params.postId}`
      : `Image #${params.postId}`;
  }
  return rawTitle;
}
