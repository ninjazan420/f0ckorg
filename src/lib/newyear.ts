/**
 * New Year 2027 seasonal window for f0ck.org.
 *
 * Berlin is UTC+1 in December/January (no DST):
 *  - Start: 2026-12-31 00:00:00 Europe/Berlin = 2026-12-30T23:00:00Z
 *  - End:   2027-01-02 09:00:00 Europe/Berlin = 2027-01-02T08:00:00Z
 *
 * New Year's Eve opens the celebration early so New Year already reaches
 * visitors whose local midnight comes before Berlin's.
 *
 * The homepage is statically prerendered, so the window is evaluated on the
 * client after mount. Local preview can opt in with NEXT_PUBLIC_NEWYEAR_PREVIEW=1
 * in development; production builds ignore the preview flag.
 */

export const NEW_YEAR_TIMEZONE = "Europe/Berlin";
export const NEW_YEAR_START_MS = Date.UTC(2026, 11, 30, 23, 0, 0, 0);
export const NEW_YEAR_END_MS = Date.UTC(2027, 0, 2, 8, 0, 0, 0);

/** Blog post linked from the 2027 billboard (draft until the owner publishes it). */
export const NEW_YEAR_BLOG_SLUG = "happy-2027";
export const NEW_YEAR_BLOG_HREF = `/f0ck/blog/${NEW_YEAR_BLOG_SLUG}`;

const NEW_YEAR_PREVIEW =
  process.env.NODE_ENV !== "production" &&
  process.env.NEXT_PUBLIC_NEWYEAR_PREVIEW === "1";

export function isNewYearWindow(now: number = Date.now()): boolean {
  return now >= NEW_YEAR_START_MS && now < NEW_YEAR_END_MS;
}

export function isNewYearMode(now: number = Date.now()): boolean {
  if (NEW_YEAR_PREVIEW) return true;
  return isNewYearWindow(now);
}
