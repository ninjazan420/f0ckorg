"use client";

import { useEffect, useState } from "react";
import { isNewYearMode } from "@/lib/newyear";
import styles from "./ChristmasHome.module.css";

/**
 * Temporary Advent decoration for the homepage.
 *
 * The homepage is statically prerendered, so the window is evaluated on the
 * client after mount (a server-side check would freeze at build time). It runs
 * for every Advent weekend: from Sunday 00:00 Europe/Berlin until Monday 06:00
 * Europe/Berlin, and the greeting names the Advent that is currently active.
 *
 * Remove after the season: delete this folder and the usages in HomeClient.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export const ADVENT_ORDINALS = ["first", "second", "third", "fourth"] as const;

/**
 * The four Advent Sundays of `year` at 00:00 UTC. The fourth Advent is the
 * Sunday strictly before December 25th; the others follow weekly.
 */
export function adventSundays(year: number): Date[] {
  const christmas = Date.UTC(year, 11, 25);
  const weekday = new Date(christmas).getUTCDay(); // 0 = Sunday
  const daysBack = weekday === 0 ? 7 : weekday;
  const fourth = christmas - daysBack * DAY_MS;
  return [0, 1, 2, 3].map((i) => new Date(fourth - (3 - i) * 7 * DAY_MS));
}

/**
 * Is `now` inside an Advent weekend, and which Advent is it?
 *
 * Window: Sunday 00:00 CET (Saturday 23:00 UTC) through Monday 06:00 CET
 * (Monday 05:00 UTC), so the decoration stays up for the whole Sunday and the
 * following night.
 */
export function getAdventState(now: number = Date.now()): {
  active: boolean;
  ordinal: number | null;
} {
  const when = new Date(now);
  // Check the current and the two neighbouring years so New Year's Eve works.
  for (const year of [when.getUTCFullYear() - 1, when.getUTCFullYear(), when.getUTCFullYear() + 1]) {
    const sundays = adventSundays(year);
    for (let i = 0; i < sundays.length; i++) {
      const sundayUtc = sundays[i].getTime();
      const start = sundayUtc - HOUR_MS; // Saturday 23:00 UTC = Sunday 00:00 CET
      const end = sundayUtc + DAY_MS + 5 * HOUR_MS; // Monday 05:00 UTC = 06:00 CET
      if (now >= start && now < end) {
        return { active: true, ordinal: i + 1 };
      }
    }
  }
  return { active: false, ordinal: null };
}

export function isChristmasMode(now: number = Date.now()): boolean {
  return getAdventState(now).active;
}

/* --- 7.0.0 anniversary skin --------------------------------------------- */

export type SeasonalMode =
  | "advent"
  | "anniversary"
  | "christmas"
  | "newyear"
  | null;

/**
 * 2026-12-12 00:00 Europe/Berlin. Berlin is UTC+1 in December (no DST), the
 * same fixed offset the Advent helper uses, so these are plain UTC constants.
 */
export const ANNIVERSARY_START_MS = Date.UTC(2026, 11, 11, 23, 0, 0, 0);
/** 2027-01-01 00:00 Europe/Berlin, exclusive — 2026-12-31 23:59 still counts. */
export const ANNIVERSARY_END_MS = Date.UTC(2026, 11, 31, 23, 0, 0, 0);

/**
 * Christmas Day skin (24.12. 00:00 through 26.12. 23:59 Europe/Berlin).
 * Berlin is UTC+1 in December, so the window maps to 2026-12-23T23:00Z →
 * 2026-12-26T23:00Z. It overrides Advent/anniversary while it is active.
 */
export const CHRISTMAS_DAY_START_MS = Date.UTC(2026, 11, 23, 23, 0, 0, 0);
export const CHRISTMAS_DAY_END_MS = Date.UTC(2026, 11, 26, 23, 0, 0, 0);

/**
 * Local dev preview escape hatch only (`NEXT_PUBLIC_XMAS_PREVIEW=1` in
 * development). Production builds ignore it, so the public window stays exact.
 */
const CHRISTMAS_PREVIEW =
  process.env.NODE_ENV !== "production" &&
  process.env.NEXT_PUBLIC_XMAS_PREVIEW === "1";

export function isChristmasDayMode(now: number = Date.now()): boolean {
  if (CHRISTMAS_PREVIEW) return true;
  return now >= CHRISTMAS_DAY_START_MS && now < CHRISTMAS_DAY_END_MS;
}

/**
 * Which seasonal skin belongs on the homepage at `now`.
 *
 * Christmas Day (24.–26.12.) wins over everything else. New Year follows
 * (2027-01-01 00:00 → 2027-01-02 09:00 Europe/Berlin). Outside those windows
 * Advent wins wherever its weekends match; the anniversary skin fills the
 * rest of 2026-12-12 → 2026-12-31. Everything else is `null`.
 */
export function getSeasonalState(now: number = Date.now()): {
  mode: SeasonalMode;
  adventOrdinal: number | null;
} {
  if (isChristmasDayMode(now)) {
    return { mode: "christmas", adventOrdinal: null };
  }
  if (isNewYearMode(now)) {
    return { mode: "newyear", adventOrdinal: null };
  }
  const advent = getAdventState(now);
  if (advent.active) return { mode: "advent", adventOrdinal: advent.ordinal };
  if (now >= ANNIVERSARY_START_MS && now < ANNIVERSARY_END_MS) {
    return { mode: "anniversary", adventOrdinal: null };
  }
  return { mode: null, adventOrdinal: null };
}

/** Pure mode decision (see `getSeasonalState` for the ordinal as well). */
export function getSeasonalMode(now: number = Date.now()): SeasonalMode {
  return getSeasonalState(now).mode;
}

/**
 * Mount-gated state. Returns `active: false` on the server and on the first
 * client paint, then the real value — so the static HTML never contains a
 * stale decoration and hydration always matches.
 */
export function useAdvent(intervalMs = 30_000): {
  active: boolean;
  ordinal: number | null;
} {
  const [state, setState] = useState<{ active: boolean; ordinal: number | null }>({
    active: false,
    ordinal: null,
  });

  useEffect(() => {
    const sync = () => setState(getAdventState());
    sync();
    const id = window.setInterval(sync, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);

  return state;
}

/** Convenience wrapper for components that only need the boolean. */
export function useChristmasMode(intervalMs = 30_000): boolean {
  return useAdvent(intervalMs).active;
}

/**
 * Mount-gated season. `null` on the server and on the first client paint, then
 * the real mode — same contract as `useAdvent`, so the statically prerendered
 * homepage never disagrees with the first client render.
 */
export function useSeasonalState(intervalMs = 30_000): {
  mode: SeasonalMode;
  adventOrdinal: number | null;
} {
  const [state, setState] = useState<{
    mode: SeasonalMode;
    adventOrdinal: number | null;
  }>({ mode: null, adventOrdinal: null });

  useEffect(() => {
    const sync = () => setState(getSeasonalState());
    sync();
    const id = window.setInterval(sync, intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);

  return state;
}

/** Convenience wrapper for components that only need the mode. */
export function useSeason(intervalMs = 30_000): SeasonalMode {
  return useSeasonalState(intervalMs).mode;
}

type Faller = {
  left: number;
  delay: number;
  duration: number;
  size: number;
  drift: number;
  opacity: number;
  kind: "flake" | "heart";
};

/** Fixed layout (no randomness) so there is nothing to mismatch. */
const FALLERS: Faller[] = [
  { left: 3, delay: 0, duration: 11, size: 12, drift: 18, opacity: 0.75, kind: "flake" },
  { left: 9, delay: 4.2, duration: 14, size: 8, drift: -14, opacity: 0.6, kind: "heart" },
  { left: 14, delay: 1.6, duration: 12, size: 10, drift: 22, opacity: 0.7, kind: "flake" },
  { left: 21, delay: 6.1, duration: 16, size: 7, drift: -20, opacity: 0.55, kind: "flake" },
  { left: 27, delay: 2.8, duration: 13, size: 13, drift: 12, opacity: 0.8, kind: "heart" },
  { left: 33, delay: 8.4, duration: 15, size: 9, drift: -16, opacity: 0.6, kind: "flake" },
  { left: 38, delay: 0.9, duration: 12, size: 8, drift: 20, opacity: 0.65, kind: "flake" },
  { left: 44, delay: 5.3, duration: 17, size: 11, drift: -22, opacity: 0.7, kind: "heart" },
  { left: 51, delay: 3.4, duration: 14, size: 7, drift: 16, opacity: 0.55, kind: "flake" },
  { left: 57, delay: 7.7, duration: 12, size: 12, drift: -12, opacity: 0.75, kind: "flake" },
  { left: 63, delay: 1.2, duration: 15, size: 9, drift: 24, opacity: 0.6, kind: "heart" },
  { left: 69, delay: 6.8, duration: 13, size: 8, drift: -18, opacity: 0.65, kind: "flake" },
  { left: 74, delay: 2.1, duration: 16, size: 11, drift: 14, opacity: 0.7, kind: "flake" },
  { left: 80, delay: 9.1, duration: 12, size: 7, drift: -20, opacity: 0.55, kind: "heart" },
  { left: 85, delay: 4.6, duration: 14, size: 12, drift: 18, opacity: 0.75, kind: "flake" },
  { left: 91, delay: 0.4, duration: 13, size: 9, drift: -16, opacity: 0.6, kind: "flake" },
  { left: 96, delay: 5.9, duration: 15, size: 10, drift: 20, opacity: 0.7, kind: "heart" },
];

/** Bulb positions along the wire: left %, vertical offset px, delay s. */
const BULBS: Array<[number, number, number]> = [
  [2, 10, 0],
  [13, 3, 0.35],
  [25, 0, 0.7],
  [37, 2, 1.05],
  [50, 0, 1.4],
  [63, 2, 1.75],
  [75, 1, 2.1],
  [87, 4, 2.45],
  [98, 11, 2.8],
];

export function Snowfall({
  density = "full",
}: {
  density?: "full" | "light";
} = {}) {
  // Anniversary mode reuses the same snowfall at roughly half the density.
  const fallers =
    density === "light" ? FALLERS.filter((_, i) => i % 2 === 0) : FALLERS;

  return (
    <div className={styles.snow} aria-hidden="true">
      {fallers.map((f, i) => (
        <span
          key={i}
          className={f.kind === "heart" ? styles.heart : styles.flake}
          style={{
            left: `${f.left}%`,
            width: f.kind === "heart" ? undefined : f.size,
            height: f.kind === "heart" ? undefined : f.size,
            fontSize: f.kind === "heart" ? f.size + 4 : undefined,
            opacity: f.opacity,
            animationDelay: `${f.delay}s`,
            animationDuration: `${f.duration}s`,
            ["--drift" as string]: `${f.drift}px`,
          }}
        >
          {f.kind === "heart" ? "♥" : null}
        </span>
      ))}
    </div>
  );
}

/** A warm string of lights that hugs the logo area. */
export function LightString() {
  return (
    <div className={styles.wire} aria-hidden="true">
      <span className={styles.wireLine} />
      {BULBS.map(([left, offset, delay], i) => (
        <span
          key={i}
          className={styles.bulb}
          style={{
            left: `${left}%`,
            top: offset,
            animationDelay: `${delay}s`,
          }}
        />
      ))}
    </div>
  );
}

function Candle({ side }: { side: "left" | "right" }) {
  return (
    <span
      className={`${styles.candle} ${side === "right" ? styles.candleRight : ""}`}
      aria-hidden="true"
    >
      <span className={styles.flame} />
      <span className={styles.wax} />
    </span>
  );
}

/** "happy <ordinal> f0ckdvent" — one candle on each side of the wordmark. */
export function AdventGreeting({ ordinal = 2 }: { ordinal?: number }) {
  const label = ADVENT_ORDINALS[Math.min(Math.max(ordinal, 1), 4) - 1];

  return (
    <div className={styles.greetingWrap}>
      <Candle side="left" />
      <p className={styles.greeting} aria-label={`Happy ${label} f0ckdvent`}>
        <span className={styles.greetingText}>happy {label}</span>{" "}
        <span className={styles.greetingBrand}>f0ckdvent</span>
      </p>
      <Candle side="right" />
    </div>
  );
}

/** Small festive frame for the featured-post preview. */
export const featuredCardClass = styles.featuredCard;
export const featuredBadgeClass = styles.featuredBadge;
