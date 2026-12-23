import { describe, expect, it } from "vitest";
import {
  adventSundays,
  getAdventState,
  getSeasonalMode,
  getSeasonalState,
} from "@/components/christmas/ChristmasHome";

/**
 * The homepage runs two seasonal skins:
 *  - Advent (Sunday 00:00 → Monday 06:00 Europe/Berlin), which has priority;
 *  - 7.0.0 anniversary (2026-12-12 00:00 → 2026-12-31 23:59 Europe/Berlin).
 *
 * Europe/Berlin is UTC+1 in December (no DST), so these checks pin the Berlin
 * wall clock with explicit offsets — a UTC-only implementation would open the
 * skin an hour late and would fail the "not UTC" case below.
 */

const at = (iso: string): number => new Date(iso).getTime();

describe("getSeasonalMode — anniversary window", () => {
  it("opens exactly at 2026-12-12 00:00 Europe/Berlin", () => {
    expect(getSeasonalMode(at("2026-12-11T23:59:59.999+01:00"))).toBeNull();
    expect(getSeasonalMode(at("2026-12-12T00:00:00+01:00"))).toBe("anniversary");
    expect(getSeasonalMode(at("2026-12-12T00:00:01+01:00"))).toBe("anniversary");
  });

  it("stays active through 2026-12-31 23:59 Europe/Berlin", () => {
    expect(getSeasonalMode(at("2026-12-31T00:00:00+01:00"))).toBe("anniversary");
    expect(getSeasonalMode(at("2026-12-31T23:59:00+01:00"))).toBe("anniversary");
    expect(getSeasonalMode(at("2026-12-31T23:59:59.999+01:00"))).toBe("anniversary");
  });

  it("is closed from 2027-01-01 00:00 Europe/Berlin", () => {
    expect(getSeasonalMode(at("2027-01-01T00:00:00+01:00"))).toBeNull();
    expect(getSeasonalMode(at("2027-01-01T12:00:00+01:00"))).toBeNull();
    expect(getSeasonalMode(at("2027-06-15T12:00:00+02:00"))).toBeNull();
  });

  it("is closed before the window", () => {
    expect(getSeasonalMode(at("2026-11-30T23:59:59+01:00"))).toBeNull();
    expect(getSeasonalMode(at("2026-12-01T12:00:00+01:00"))).toBeNull();
    expect(getSeasonalMode(at("2026-12-11T22:00:00+01:00"))).toBeNull();
  });

  it("covers christmas day with the Christmas Day skin", () => {
    expect(getSeasonalMode(at("2026-12-25T12:00:00+01:00"))).toBe("christmas");
  });
});

describe("getSeasonalMode - Christmas Day window (24.–26.12.)", () => {
  it("opens exactly at 2026-12-24 00:00 Europe/Berlin", () => {
    expect(getSeasonalMode(at("2026-12-23T23:59:59.999+01:00"))).toBe("anniversary");
    expect(getSeasonalMode(at("2026-12-24T00:00:00+01:00"))).toBe("christmas");
    expect(getSeasonalMode(at("2026-12-24T00:00:01+01:00"))).toBe("christmas");
  });

  it("stays active through 2026-12-26 23:59 Europe/Berlin", () => {
    expect(getSeasonalMode(at("2026-12-25T00:00:00+01:00"))).toBe("christmas");
    expect(getSeasonalMode(at("2026-12-26T12:00:00+01:00"))).toBe("christmas");
    expect(getSeasonalMode(at("2026-12-26T23:59:59.999+01:00"))).toBe("christmas");
  });

  it("closes at 2026-12-27 00:00 Europe/Berlin (anniversary resumes)", () => {
    expect(getSeasonalMode(at("2026-12-27T00:00:00+01:00"))).toBe("anniversary");
    expect(getSeasonalMode(at("2026-12-27T00:00:01+01:00"))).toBe("anniversary");
  });

  it("overrides Advent if the window overlaps and reports christmas state", () => {
    expect(getSeasonalState(at("2026-12-24T12:00:00+01:00"))).toEqual({
      mode: "christmas",
      adventOrdinal: null,
    });
  });
});

describe("getSeasonalMode — Advent precedence", () => {
  // 2026 Advent Sundays: Nov 29, Dec 6, Dec 13, Dec 20.
  it("knows the 2026 Advent Sundays", () => {
    const sundays = adventSundays(2026).map((d) => d.toISOString().slice(0, 10));
    expect(sundays).toEqual([
      "2026-11-29",
      "2026-12-06",
      "2026-12-13",
      "2026-12-20",
    ]);
  });

  it("gives Advent priority inside its window", () => {
    const thirdAdvent = at("2026-12-13T00:00:00+01:00");
    expect(getAdventState(thirdAdvent)).toEqual({ active: true, ordinal: 3 });
    expect(getSeasonalMode(thirdAdvent)).toBe("advent");
    // Monday 05:59 CET is still the Sunday night.
    expect(getSeasonalMode(at("2026-12-14T05:59:00+01:00"))).toBe("advent");
  });

  it("falls back to the anniversary skin when Advent ends", () => {
    // Monday 06:00 CET is the exclusive end of the Advent window.
    expect(getAdventState(at("2026-12-14T06:00:00+01:00")).active).toBe(false);
    expect(getSeasonalMode(at("2026-12-14T06:00:00+01:00"))).toBe("anniversary");
  });

  it("stays Advent on the first Advent Sunday and drops the skin afterwards", () => {
    expect(getSeasonalMode(at("2026-11-29T12:00:00+01:00"))).toBe("advent");
    // Nov 30 06:00 CET — Advent is over and the anniversary window has not
    // opened yet.
    expect(getSeasonalMode(at("2026-11-30T06:00:00+01:00"))).toBeNull();
  });

  it("reports the ordinal together with the mode", () => {
    expect(getSeasonalState(at("2026-12-20T12:00:00+01:00"))).toEqual({
      mode: "advent",
      adventOrdinal: 4,
    });
    expect(getSeasonalState(at("2026-12-16T12:00:00+01:00"))).toEqual({
      mode: "anniversary",
      adventOrdinal: null,
    });
    expect(getSeasonalState(at("2026-12-01T12:00:00+01:00"))).toEqual({
      mode: null,
      adventOrdinal: null,
    });
  });
});

describe("getSeasonalMode — timezone boundaries", () => {
  it("uses the Berlin date, not the UTC date", () => {
    // 00:30 in Berlin is still the previous day in UTC: a UTC-date check would
    // open the skin one hour (and one UTC day) too late.
    const localMidnight = at("2026-12-12T00:30:00+01:00");
    expect(new Date(localMidnight).getUTCDate()).toBe(11);
    expect(new Date(localMidnight).getUTCHours()).toBe(23);
    expect(getSeasonalMode(localMidnight)).toBe("anniversary");
  });

  it("closes on the Berlin new year, not the UTC one", () => {
    // 2026-12-31T23:30Z is already 2027-01-01 00:30 in Berlin.
    expect(getSeasonalMode(at("2026-12-31T23:30:00Z"))).toBeNull();
    // 2026-12-31T22:30Z is 2026-12-31 23:30 in Berlin -> still active.
    expect(getSeasonalMode(at("2026-12-31T22:30:00Z"))).toBe("anniversary");
  });

  it("does not leak into the following year's Advent", () => {
    // First Advent 2027 is not in the anniversary window.
    expect(getSeasonalMode(at("2027-11-28T12:00:00+01:00"))).toBe("advent");
  });
});
