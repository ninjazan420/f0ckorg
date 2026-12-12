/**
 * Report queue SLA helpers.
 *
 * Pure functions only (no mongoose, no Next.js) so the moderation API, the
 * dashboard and the unit tests all use the same age math.
 *
 * Reports live in embedded arrays (`reports[].createdAt`) on posts and
 * comments; every value here is derived from those timestamps.
 */

export const HOUR_MS = 60 * 60 * 1000;

/** A report older than this is considered overdue for the moderation queue. */
export const REPORT_SLA_HOURS = 48;

export interface ReportSlaSummary {
  /** Number of reports counted (one entry per report, not per post). */
  open: number;
  /** Age of the oldest report in hours, or `null` when there are none. */
  oldestAgeHours: number | null;
  /** Reports created within the last 24 hours. */
  last24h: number;
  /** Reports older than `REPORT_SLA_HOURS` (48h by default). */
  olderThan48h: number;
}

/** Accepts Date, ISO string, epoch millis or a mongoose Date. */
function toTime(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? null : time;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const time = new Date(value).getTime();
    return Number.isNaN(time) ? null : time;
  }
  if (value && typeof value === "object") {
    // MongoDB `$date` wrappers / mongoose values that expose toISOString.
    const maybe = value as { toISOString?: () => string };
    if (typeof maybe.toISOString === "function") {
      const time = new Date(maybe.toISOString()).getTime();
      return Number.isNaN(time) ? null : time;
    }
  }
  return null;
}

/**
 * Age of a single report in hours (one decimal), never negative. Returns
 * `null` for missing/invalid timestamps so the UI can show a dash instead of
 * pretending the report is brand new.
 */
export function reportAgeHours(
  createdAt: unknown,
  now: number = Date.now(),
): number | null {
  const time = toTime(createdAt);
  if (time === null) return null;
  const hours = Math.max(0, now - time) / HOUR_MS;
  return Math.round(hours * 10) / 10;
}

/** Compact queue label: `<1h`, `19h`, `3d 4h`. */
export function formatReportAge(hours: number | null | undefined): string {
  if (hours === null || hours === undefined) return "—";
  if (!Number.isFinite(hours) || hours < 0) return "—";
  if (hours < 1) return "<1h";
  if (hours < 48) return `${Math.floor(hours)}h`;
  const days = Math.floor(hours / 24);
  const rest = Math.floor(hours % 24);
  return rest === 0 ? `${days}d` : `${days}d ${rest}h`;
}

/** True when a report of this age has missed the queue SLA. */
export function isPastSla(
  hours: number | null | undefined,
  slaHours: number = REPORT_SLA_HOURS,
): boolean {
  return typeof hours === "number" && Number.isFinite(hours) && hours > slaHours;
}

/**
 * Summarises a list of report timestamps. Invalid entries are skipped instead
 * of being counted as fresh, so a broken document cannot hide a stale report.
 */
export function summarizeReportSla(
  reportDates: readonly unknown[],
  now: number = Date.now(),
  slaHours: number = REPORT_SLA_HOURS,
): ReportSlaSummary {
  let open = 0;
  let oldest: number | null = null;
  let last24h = 0;
  let olderThan48h = 0;

  for (const value of reportDates ?? []) {
    const time = toTime(value);
    if (time === null) continue;
    open += 1;
    if (oldest === null || time < oldest) oldest = time;

    const hours = Math.max(0, now - time) / HOUR_MS;
    if (hours <= 24) last24h += 1;
    if (hours > slaHours) olderThan48h += 1;
  }

  return {
    open,
    oldestAgeHours:
      oldest === null
        ? null
        : Math.round((Math.max(0, now - oldest) / HOUR_MS) * 10) / 10,
    last24h,
    olderThan48h,
  };
}

/** Picks the older of two ages (used to merge post + comment queues). */
export function oldestOf(...ages: (number | null | undefined)[]): number | null {
  let result: number | null = null;
  for (const age of ages) {
    if (typeof age !== "number" || !Number.isFinite(age)) continue;
    if (result === null || age > result) result = age;
  }
  return result;
}
