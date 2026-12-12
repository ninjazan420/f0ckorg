export interface UploadSpamSignals {
  /** Account created less than 24h ago. */
  newAccount?: boolean;
  /** Registration e-mail domain is a known disposable provider. */
  disposableEmail?: boolean;
  /** Same/near-duplicate image already exists. */
  duplicate?: boolean;
  /** Hash matches an active blocklist entry. */
  blocklisted?: boolean;
  /** Number of URLs in the title/description/tags. */
  linkCount?: number;
  /** File under ~24 KB (often a tracking pixel or junk). */
  tinyFile?: boolean;
  /** Upload has no tags at all. */
  noTags?: boolean;
  /** Reports received by the uploader in the last 30 days. */
  recentReports?: number;
}

export interface UploadSpamScore {
  score: number;
  reasons: string[];
}

/**
 * Pure heuristic, 0..100. Blocklisted content is 100; everything else is
 * additive and clamped. The score is advisory: it is stored on the post and
 * shown in the moderation queue, it never auto-deletes.
 */
export function computeSpamScore(signals: UploadSpamSignals): UploadSpamScore {
  const reasons: string[] = [];
  let score = 0;

  const add = (points: number, reason: string) => {
    score += points;
    reasons.push(reason);
  };

  if (signals.blocklisted) add(100, "blocklisted hash");
  if (signals.duplicate) add(35, "near-duplicate image");
  if (signals.disposableEmail) add(40, "disposable e-mail domain");
  if (signals.newAccount) add(10, "account younger than 24h");
  if (signals.noTags) add(5, "upload without tags");
  if (signals.tinyFile) add(5, "suspiciously small file");

  const links = Math.max(0, signals.linkCount ?? 0);
  if (links > 3) add(Math.min(30, (links - 3) * 5), `${links} links`);

  const reports = Math.max(0, signals.recentReports ?? 0);
  if (reports > 0) add(Math.min(25, reports * 5), `${reports} recent reports`);

  return { score: Math.min(100, score), reasons };
}

/** Convenience for the upload path: hash bands are stored next to the hash. */
export function spamMeta(score: UploadSpamScore) {
  return {
    spamScore: score.score,
    spamReasons: score.reasons,
  };
}
