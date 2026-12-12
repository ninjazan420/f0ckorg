import mongoose from "mongoose";
import Post from "@/models/Post";
import Comment from "@/models/Comment";

/**
 * Uploader report signal (7.0.0, WS-G).
 *
 * `computeSpamScore` accepts a `recentReports` count. The reports themselves
 * live in the embedded arrays `Post.reports[]` / `Comment.reports[]`
 * (`{ user, reason, createdAt }`), so the count is "reports received on the
 * uploader's own posts and comments inside the window".
 *
 * Bounded on purpose: both queries run with a `limit`, the sum is clamped to
 * `REPORT_COUNT_CAP`, and callers treat a failure as "no signal" — the upload
 * path must never fail because a report count could not be read.
 */

/** Reports older than this do not influence the upload spam score. */
export const REPORT_WINDOW_DAYS = 30;
/** Hard cap: 10 reports already max out the weight in `computeSpamScore`. */
export const REPORT_COUNT_CAP = 10;

/** Coerces any input to 0..cap. Pure, used by the score and by the counter. */
export function clampRecentReports(
  value: unknown,
  cap: number = REPORT_COUNT_CAP,
): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(Math.floor(parsed), Math.max(0, cap));
}

/** Start of the reporting window. */
export function reportWindowStart(
  now: number = Date.now(),
  days: number = REPORT_WINDOW_DAYS,
): Date {
  const safeDays = Number.isFinite(days) && days > 0 ? days : REPORT_WINDOW_DAYS;
  return new Date(now - safeDays * 24 * 60 * 60 * 1000);
}

export interface RecentReportOptions {
  /** Maximum counted reports (default `REPORT_COUNT_CAP`). */
  cap?: number;
  /** Fixed "now" for tests/callers that need a deterministic window. */
  now?: number;
}

/**
 * Number of reports (capped) on the user's posts and comments inside the
 * window. Counts *documents with a recent report*, which is what the spam
 * heuristic needs and keeps both queries index-bounded.
 */
export async function countRecentReportsForUser(
  userId: string | mongoose.Types.ObjectId,
  options: RecentReportOptions = {},
): Promise<number> {
  if (!userId || !mongoose.isValidObjectId(userId)) return 0;

  const cap = Math.max(1, clampRecentReports(options.cap ?? REPORT_COUNT_CAP));
  const since = reportWindowStart(options.now);
  const filter = {
    author: userId,
    "reports.createdAt": { $gte: since },
  } as const;

  const [postReports, commentReports] = await Promise.all([
    Post.countDocuments(filter, { limit: cap }),
    Comment.countDocuments(filter, { limit: cap }),
  ]);

  return clampRecentReports(postReports + commentReports, cap);
}
