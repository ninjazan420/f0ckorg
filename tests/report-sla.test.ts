import { describe, it, expect } from "vitest";
import {
  HOUR_MS,
  REPORT_SLA_HOURS,
  formatReportAge,
  isPastSla,
  oldestOf,
  reportAgeHours,
  summarizeReportSla,
} from "@/lib/report-sla";

/** Fixed clock so the age math is deterministic. */
const NOW = new Date("2026-03-01T12:00:00.000Z").getTime();
const hoursAgo = (hours: number) => new Date(NOW - hours * HOUR_MS);

describe("reportAgeHours", () => {
  it("returns whole and fractional hours for Date values", () => {
    expect(reportAgeHours(hoursAgo(19), NOW)).toBe(19);
    expect(reportAgeHours(hoursAgo(19.5), NOW)).toBe(19.5);
  });

  it("accepts ISO strings and epoch millis", () => {
    expect(reportAgeHours(hoursAgo(4).toISOString(), NOW)).toBe(4);
    expect(reportAgeHours(hoursAgo(4).getTime(), NOW)).toBe(4);
  });

  it("returns null for missing or unparsable timestamps", () => {
    expect(reportAgeHours(null, NOW)).toBeNull();
    expect(reportAgeHours(undefined, NOW)).toBeNull();
    expect(reportAgeHours("", NOW)).toBeNull();
    expect(reportAgeHours("not-a-date", NOW)).toBeNull();
    expect(reportAgeHours({}, NOW)).toBeNull();
  });

  it("never returns a negative age for future timestamps", () => {
    expect(reportAgeHours(new Date(NOW + 5 * HOUR_MS), NOW)).toBe(0);
  });
});

describe("formatReportAge", () => {
  it("uses compact queue labels", () => {
    expect(formatReportAge(0.4)).toBe("<1h");
    expect(formatReportAge(19.9)).toBe("19h");
    expect(formatReportAge(47.9)).toBe("47h");
    expect(formatReportAge(48)).toBe("2d");
    expect(formatReportAge(51.5)).toBe("2d 3h");
  });

  it("renders a dash for unknown ages", () => {
    expect(formatReportAge(null)).toBe("—");
    expect(formatReportAge(undefined)).toBe("—");
    expect(formatReportAge(Number.NaN)).toBe("—");
    expect(formatReportAge(-3)).toBe("—");
  });
});

describe("isPastSla", () => {
  it("is strict about the 48h target", () => {
    expect(REPORT_SLA_HOURS).toBe(48);
    expect(isPastSla(48)).toBe(false);
    expect(isPastSla(48.1)).toBe(true);
    expect(isPastSla(null)).toBe(false);
    expect(isPastSla(undefined)).toBe(false);
  });

  it("accepts a custom SLA", () => {
    expect(isPastSla(12, 10)).toBe(true);
    expect(isPastSla(9, 10)).toBe(false);
  });
});

describe("summarizeReportSla", () => {
  it("counts reports, not posts", () => {
    const summary = summarizeReportSla(
      [hoursAgo(50), hoursAgo(30), hoursAgo(2), hoursAgo(1)],
      NOW,
    );
    expect(summary.open).toBe(4);
    expect(summary.oldestAgeHours).toBe(50);
    expect(summary.last24h).toBe(2);
    expect(summary.olderThan48h).toBe(1);
  });

  it("treats exactly 24h as fresh and exactly 48h as on time", () => {
    const summary = summarizeReportSla(
      [hoursAgo(24), hoursAgo(48)],
      NOW,
    );
    expect(summary.last24h).toBe(1);
    expect(summary.olderThan48h).toBe(0);
  });

  it("skips invalid timestamps instead of counting them as fresh", () => {
    const summary = summarizeReportSla(
      [hoursAgo(60), "garbage", null, undefined],
      NOW,
    );
    expect(summary.open).toBe(1);
    expect(summary.oldestAgeHours).toBe(60);
    expect(summary.last24h).toBe(0);
    expect(summary.olderThan48h).toBe(1);
  });

  it("returns an empty summary for an empty queue", () => {
    expect(summarizeReportSla([], NOW)).toEqual({
      open: 0,
      oldestAgeHours: null,
      last24h: 0,
      olderThan48h: 0,
    });
  });
});

describe("oldestOf", () => {
  it("returns the highest age and ignores unknowns", () => {
    expect(oldestOf(null, 12, undefined, 51.5)).toBe(51.5);
    expect(oldestOf(null, undefined)).toBeNull();
    expect(oldestOf(3)).toBe(3);
  });
});
