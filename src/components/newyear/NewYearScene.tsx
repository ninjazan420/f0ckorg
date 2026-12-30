import type { CSSProperties, JSX } from "react";
import { NewYearFerry } from "./NewYearFerry";
import { NewYearSkyGimmicks } from "./NewYearSkyGimmicks";
import styles from "./NewYearScene.module.css";

export interface NewYearSceneProps {
  /** Enables the ambient CSS animations (default: true). */
  active?: boolean;
  /** Post-countdown state: lifts brightness and saturation slightly. */
  celebrate?: boolean;
  /** Optional link target for the rooftop 2027 billboard. */
  yearHref?: string;
  className?: string;
}

type FarBuilding = {
  x: number;
  w: number;
  h: number;
  variant: 0 | 1;
  cap?: "spire" | "step";
};

type MidBuilding = {
  x: number;
  w: number;
  h: number;
  variant: 0 | 1;
  roof?: "step" | "antenna";
};

type ReflectionTone = "warm" | "cyan" | "magenta" | "violet" | "gold";

const HORIZON = 700;
const FAR_BASE = 704;
const MID_BASE = 704;

const STAR_TINTS = [
  "#f8f7ff",
  "#ffe9c4",
  "#d9f6ff",
  "#e9d5ff",
  "#fff4d6",
] as const;

/* Deterministic star layout, kept lighter in the central greeting area. */
const STARS = [
  { x: 34, y: 42, r: 1.4, d: 0.2 },
  { x: 72, y: 118, r: 1.0, d: 1.8 },
  { x: 126, y: 68, r: 1.7, d: 2.9 },
  { x: 168, y: 152, r: 0.9, d: 0.9 },
  { x: 214, y: 32, r: 1.2, d: 3.4 },
  { x: 262, y: 96, r: 0.8, d: 1.3 },
  { x: 330, y: 48, r: 1.5, d: 2.2 },
  { x: 388, y: 136, r: 1.0, d: 4.1 },
  { x: 442, y: 72, r: 0.8, d: 0.5 },
  { x: 498, y: 186, r: 0.8, d: 3.0 },
  { x: 566, y: 38, r: 1.1, d: 1.1 },
  { x: 632, y: 112, r: 0.7, d: 2.7 },
  { x: 706, y: 52, r: 1.0, d: 4.3 },
  { x: 782, y: 148, r: 0.7, d: 1.6 },
  { x: 846, y: 74, r: 1.2, d: 3.6 },
  { x: 914, y: 166, r: 0.8, d: 0.8 },
  { x: 976, y: 44, r: 1.1, d: 2.0 },
  { x: 1048, y: 128, r: 0.9, d: 3.9 },
  { x: 1108, y: 62, r: 1.5, d: 1.2 },
  { x: 1176, y: 214, r: 0.8, d: 2.5 },
  { x: 1322, y: 42, r: 1.4, d: 0.4 },
  { x: 1396, y: 102, r: 0.9, d: 3.2 },
  { x: 1376, y: 238, r: 1.1, d: 1.9 },
  { x: 1308, y: 190, r: 0.7, d: 4.5 },
  { x: 96, y: 248, r: 1.0, d: 2.8 },
  { x: 184, y: 306, r: 0.8, d: 1.5 },
  { x: 306, y: 238, r: 1.1, d: 4.0 },
  { x: 402, y: 330, r: 0.7, d: 0.7 },
  { x: 1032, y: 304, r: 0.9, d: 3.3 },
  { x: 1136, y: 374, r: 0.8, d: 2.1 },
  { x: 1286, y: 332, r: 1.2, d: 0.3 },
  { x: 1418, y: 356, r: 0.8, d: 1.7 },
];

const SPARKLE_STARS = [
  { x: 112, y: 104, s: 1.05, d: 0.4 },
  { x: 1062, y: 80, s: 0.9, d: 2.2 },
  { x: 250, y: 284, s: 1.25, d: 3.6 },
  { x: 1326, y: 266, s: 0.85, d: 1.4 },
];

const LANTERNS = [
  { x: 118, y: 318, s: 1.0, delay: -1.5, dur: 11 },
  { x: 262, y: 232, s: 0.55, delay: -4.2, dur: 14 },
  { x: 292, y: 430, s: 0.72, delay: -7.1, dur: 12 },
  { x: 404, y: 352, s: 0.62, delay: -2.8, dur: 15 },
  { x: 56, y: 372, s: 0.5, delay: -5.5, dur: 16 },
  { x: 984, y: 456, s: 0.52, delay: -6.3, dur: 13 },
  { x: 1084, y: 326, s: 0.86, delay: -3.4, dur: 12 },
  { x: 1226, y: 404, s: 0.7, delay: -8.6, dur: 15 },
  { x: 1352, y: 286, s: 0.96, delay: -0.7, dur: 11 },
];

const FAR_BUILDINGS: FarBuilding[] = [
  { x: -12, w: 78, h: 154, variant: 0, cap: "spire" },
  { x: 60, w: 52, h: 96, variant: 1 },
  { x: 106, w: 88, h: 182, variant: 0, cap: "step" },
  { x: 188, w: 48, h: 112, variant: 1 },
  { x: 232, w: 74, h: 82, variant: 0 },
  { x: 300, w: 56, h: 64, variant: 1 },
  { x: 350, w: 86, h: 94, variant: 0, cap: "spire" },
  { x: 430, w: 54, h: 60, variant: 1 },
  { x: 478, w: 76, h: 78, variant: 0 },
  { x: 548, w: 62, h: 50, variant: 1 },
  { x: 604, w: 94, h: 68, variant: 0 },
  { x: 692, w: 66, h: 44, variant: 1 },
  { x: 752, w: 86, h: 56, variant: 0 },
  { x: 832, w: 64, h: 72, variant: 1 },
  { x: 890, w: 92, h: 90, variant: 0, cap: "step" },
  { x: 976, w: 54, h: 62, variant: 1 },
  { x: 1024, w: 66, h: 88, variant: 0 },
  { x: 1084, w: 86, h: 116, variant: 1, cap: "spire" },
  { x: 1164, w: 56, h: 92, variant: 0 },
  { x: 1214, w: 96, h: 176, variant: 1, cap: "step" },
  { x: 1304, w: 58, h: 136, variant: 0 },
  { x: 1356, w: 100, h: 164, variant: 1 },
];

const MID_BUILDINGS: MidBuilding[] = [
  { x: -24, w: 120, h: 214, variant: 0, roof: "step" },
  { x: 104, w: 72, h: 136, variant: 1 },
  { x: 188, w: 104, h: 238, variant: 0, roof: "step" },
  { x: 300, w: 68, h: 112, variant: 1 },
  { x: 376, w: 86, h: 86, variant: 0 },
  { x: 470, w: 58, h: 62, variant: 1 },
  { x: 536, w: 112, h: 80, variant: 0 },
  { x: 656, w: 74, h: 52, variant: 1 },
  { x: 738, w: 92, h: 64, variant: 0 },
  { x: 838, w: 62, h: 92, variant: 1 },
  { x: 908, w: 102, h: 150, variant: 0, roof: "step" },
  { x: 1018, w: 80, h: 106, variant: 1 },
  { x: 1106, w: 124, h: 226, variant: 0, roof: "step" },
  { x: 1238, w: 88, h: 154, variant: 1 },
  { x: 1334, w: 104, h: 192, variant: 0, roof: "antenna" },
];

const FLICKER_WINDOWS = [
  { x: 123, y: 538, w: 4.5, h: 6, c: "#ffd98a", delay: -0.6 },
  { x: 167, y: 590, w: 4, h: 5.5, c: "#8be9ff", delay: -2.4 },
  { x: 357, y: 574, w: 4.5, h: 6, c: "#ffd98a", delay: -4.1 },
  { x: 1236, y: 548, w: 4, h: 6, c: "#8be9ff", delay: -1.3 },
  { x: 1380, y: 560, w: 4.5, h: 6, c: "#ffd98a", delay: -3.2 },
  { x: 222, y: 500, w: 5.5, h: 7.5, c: "#ffd98a", delay: -2.0 },
  { x: 326, y: 610, w: 5, h: 7, c: "#8be9ff", delay: -5.0 },
  { x: 926, y: 582, w: 5.5, h: 7.5, c: "#ffd98a", delay: -0.9 },
  { x: 1136, y: 504, w: 5.5, h: 7.5, c: "#ffd98a", delay: -3.7 },
  { x: 1262, y: 578, w: 5, h: 7, c: "#8be9ff", delay: -5.8 },
  { x: 1362, y: 542, w: 5.5, h: 7.5, c: "#ffd98a", delay: -1.8 },
];

const REFLECTIONS: Array<{
  x: number;
  y: number;
  w: number;
  h: number;
  tone: ReflectionTone;
}> = [
  { x: 48, y: 704, w: 34, h: 104, tone: "warm" },
  { x: 138, y: 706, w: 54, h: 96, tone: "violet" },
  { x: 226, y: 704, w: 42, h: 118, tone: "warm" },
  { x: 356, y: 705, w: 26, h: 78, tone: "cyan" },
  { x: 464, y: 704, w: 22, h: 90, tone: "gold" },
  { x: 554, y: 706, w: 46, h: 66, tone: "magenta" },
  { x: 694, y: 704, w: 74, h: 92, tone: "violet" },
  { x: 832, y: 704, w: 26, h: 114, tone: "gold" },
  { x: 950, y: 705, w: 28, h: 86, tone: "cyan" },
  { x: 1050, y: 704, w: 58, h: 112, tone: "violet" },
  { x: 1166, y: 704, w: 40, h: 122, tone: "warm" },
  { x: 1284, y: 706, w: 56, h: 94, tone: "magenta" },
  { x: 1380, y: 704, w: 32, h: 106, tone: "warm" },
];

const REFLECTION_FILL: Record<ReflectionTone, string> = {
  warm: "url(#ny-refWarm)",
  cyan: "url(#ny-refCyan)",
  magenta: "url(#ny-refMagenta)",
  violet: "url(#ny-refViolet)",
  gold: "url(#ny-refGold)",
};

const WAVES_A = [
  { x: 56, y: 726, len: 82, c: "#ffd48a", o: 0.38 },
  { x: 214, y: 745, len: 64, c: "#ffd48a", o: 0.3 },
  { x: 372, y: 722, len: 54, c: "#7fe7ff", o: 0.34 },
  { x: 502, y: 760, len: 96, c: "#c4b5fd", o: 0.28 },
  { x: 668, y: 734, len: 110, c: "#ffd48a", o: 0.3 },
  { x: 842, y: 756, len: 72, c: "#7fe7ff", o: 0.3 },
  { x: 1012, y: 728, len: 84, c: "#f0abfc", o: 0.32 },
  { x: 1214, y: 748, len: 78, c: "#ffd48a", o: 0.34 },
  { x: 1338, y: 722, len: 58, c: "#f0abfc", o: 0.3 },
];

const WAVES_B = [
  { x: 128, y: 764, len: 72, c: "#c4b5fd", o: 0.24 },
  { x: 282, y: 782, len: 58, c: "#ffd48a", o: 0.22 },
  { x: 448, y: 794, len: 88, c: "#7fe7ff", o: 0.22 },
  { x: 592, y: 770, len: 64, c: "#ffd48a", o: 0.24 },
  { x: 748, y: 800, len: 96, c: "#f0abfc", o: 0.2 },
  { x: 934, y: 774, len: 78, c: "#ffd48a", o: 0.24 },
  { x: 1104, y: 792, len: 68, c: "#c4b5fd", o: 0.24 },
  { x: 1284, y: 770, len: 76, c: "#ffd48a", o: 0.26 },
];

const SWAG_BULB_POINTS = [
  { x: 18, y: 702 },
  { x: 62, y: 731 },
  { x: 108, y: 747 },
  { x: 152, y: 753 },
  { x: 194, y: 750 },
  { x: 236, y: 739 },
  { x: 276, y: 730 },
  { x: 316, y: 725 },
  { x: 354, y: 725 },
];

const SWAG_BULB_COLORS = [
  "#ffe3a3",
  "#7fe7ff",
  "#ffd27a",
  "#f0abfc",
  "#ffe3a3",
  "#a5f3fc",
  "#ffc46b",
  "#c4b5fd",
  "#ffe9b8",
];

function WaterTower({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="#080920">
      <path
        d="M-8 0 L-2 -22 M10 0 L4 -22 M-12 -4 L12 -18 M14 -4 L-10 -18"
        fill="none"
        stroke="#080920"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <rect x="-14" y="-50" width="28" height="30" rx="2.5" />
      <path d="M-18 -48 L0 -66 L18 -48 Z" />
      <rect x="-12" y="-22" width="24" height="3" rx="1.5" />
      <path
        d="M-14 -48 H14 M-9 -47 L0 -60 L9 -47"
        fill="none"
        stroke="#8b7fe8"
        strokeOpacity="0.32"
        strokeWidth="1"
      />
    </g>
  );
}

function Planter({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <rect
        x="0"
        y="826"
        width="156"
        height="34"
        rx="8"
        fill="#070818"
        stroke="#3b2f7a"
        strokeOpacity="0.4"
      />
      <path
        d="M10 828 Q8 806 34 810 Q44 790 70 806 Q94 794 112 814 Q138 806 148 828 Z"
        fill="#080a1e"
      />
      <g fill="#ffd58a" filter="url(#ny-softGlow)">
        <circle cx="28" cy="820" r="1.8" />
        <circle cx="54" cy="812" r="1.5" />
        <circle cx="78" cy="818" r="1.9" />
        <circle cx="104" cy="808" r="1.5" />
        <circle cx="128" cy="820" r="1.8" />
      </g>
    </g>
  );
}

function Billboard({ href }: { href?: string }) {
  const art = (
    <>
      <rect x="1026" y="588" width="4" height="12" fill="#060716" />
      <rect x="1088" y="588" width="4" height="12" fill="#060716" />
      <rect x="1014" y="544" width="88" height="46" rx="4" fill="#080a20" />
      <rect x="1018" y="548" width="80" height="38" rx="2" fill="url(#ny-billboard)" />
      <path d="M1020 584 L1062 550 L1078 550 L1036 584 Z" fill="#fff" opacity="0.08" />
      <text
        x="1058"
        y="575"
        textAnchor="middle"
        fontSize="21"
        fontWeight="800"
        letterSpacing="1.2"
        fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif"
        fill="#f8fbff"
        filter="url(#ny-textGlow)"
      >
        2027
      </text>
      <rect
        x="1014"
        y="544"
        width="88"
        height="46"
        rx="4"
        fill="none"
        stroke="url(#ny-billboardStroke)"
        strokeWidth="1.2"
      />
      {href ? (
        <g className={styles.billboardHint}>
          <circle cx="1092" cy="554" r="7.4" fill="#090b22" stroke="#fde68a" strokeWidth="1.2" />
          <path
            d="M1089 557 L1095 551 M1091 551 H1095 V555"
            fill="none"
            stroke="#fde68a"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ) : null}
    </>
  );

  if (!href) return <g>{art}</g>;

  return (
    <a
      href={href}
      className={styles.billboardLink}
      aria-label="Read happy 2027 on the f0ck blog"
    >
      <title>happy 2027 — read the blog</title>
      {art}
    </a>
  );
}

export function NewYearScene({
  active = true,
  celebrate = false,
  yearHref,
  className,
}: NewYearSceneProps): JSX.Element {
  const rootClassName = [
    styles.scene,
    active ? "" : styles.isPaused,
    celebrate ? styles.celebrate : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClassName}>
      <div className={styles.art}>
        <div className={styles.sky} />

        <div className={styles.aurora}>
          <span className={`${styles.ribbon} ${styles.ribbonA}`} />
          <span className={`${styles.ribbon} ${styles.ribbonB}`} />
          <span className={`${styles.ribbon} ${styles.ribbonC}`} />
        </div>

        <div className={styles.moon}>
          <span className={styles.moonHalo} />
          <span className={styles.moonBody} />
        </div>

        <svg
          className={styles.svg}
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMax slice"
          focusable="false"
        >
          <defs>
            <radialGradient id="ny-horizonGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#f472b6" stopOpacity="0.42" />
              <stop offset="42%" stopColor="#8b5cf6" stopOpacity="0.3" />
              <stop offset="100%" stopColor="#312e81" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="ny-hazeWarm" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.32" />
              <stop offset="46%" stopColor="#f97316" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="ny-hazeCool" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.28" />
              <stop offset="46%" stopColor="#6366f1" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="ny-cloud" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#c4b5fd" stopOpacity="0" />
              <stop offset="0.55" stopColor="#a78bfa" stopOpacity="0.3" />
              <stop offset="1" stopColor="#f0abfc" stopOpacity="0" />
            </linearGradient>

            <pattern
              id="ny-winFarA"
              width="14"
              height="18"
              patternUnits="userSpaceOnUse"
            >
              <rect width="14" height="18" fill="#13123a" />
              <rect x="2" y="3" width="3" height="4" rx="0.6" fill="#ffd07a" fillOpacity="0.68" />
              <rect x="8.5" y="3" width="3" height="4" rx="0.6" fill="#8be9ff" fillOpacity="0.34" />
              <rect x="2" y="11" width="3" height="4" rx="0.6" fill="#ffd07a" fillOpacity="0.18" />
              <rect x="8.5" y="11" width="3" height="4" rx="0.6" fill="#c4b5fd" fillOpacity="0.32" />
            </pattern>
            <pattern
              id="ny-winFarB"
              width="14"
              height="18"
              patternUnits="userSpaceOnUse"
            >
              <rect width="14" height="18" fill="#101033" />
              <rect x="2" y="3" width="3" height="4" rx="0.6" fill="#8be9ff" fillOpacity="0.42" />
              <rect x="8.5" y="3" width="3" height="4" rx="0.6" fill="#ffd07a" fillOpacity="0.58" />
              <rect x="2" y="11" width="3" height="4" rx="0.6" fill="#ffd07a" fillOpacity="0.14" />
              <rect x="8.5" y="11" width="3" height="4" rx="0.6" fill="#f0abfc" fillOpacity="0.3" />
            </pattern>
            <pattern
              id="ny-winMidA"
              width="22"
              height="26"
              patternUnits="userSpaceOnUse"
            >
              <rect width="22" height="26" fill="#090a22" />
              <rect x="3" y="4" width="5" height="7" rx="1" fill="#ffc76b" fillOpacity="0.9" />
              <rect x="13" y="4" width="5" height="7" rx="1" fill="#7fe7ff" fillOpacity="0.55" />
              <rect x="3" y="16" width="5" height="6" rx="1" fill="#ffc76b" fillOpacity="0.26" />
              <rect x="13" y="16" width="5" height="6" rx="1" fill="#c084fc" fillOpacity="0.5" />
            </pattern>
            <pattern
              id="ny-winMidB"
              width="22"
              height="26"
              patternUnits="userSpaceOnUse"
            >
              <rect width="22" height="26" fill="#07081c" />
              <rect x="3" y="4" width="5" height="7" rx="1" fill="#7fe7ff" fillOpacity="0.46" />
              <rect x="13" y="4" width="5" height="7" rx="1" fill="#ffc76b" fillOpacity="0.88" />
              <rect x="3" y="16" width="5" height="6" rx="1" fill="#c084fc" fillOpacity="0.36" />
              <rect x="13" y="16" width="5" height="6" rx="1" fill="#ffc76b" fillOpacity="0.22" />
            </pattern>

            <linearGradient id="ny-billboard" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#0ea5e9" stopOpacity="0.85" />
              <stop offset="0.5" stopColor="#7c3aed" stopOpacity="0.9" />
              <stop offset="1" stopColor="#db2777" stopOpacity="0.85" />
            </linearGradient>
            <linearGradient id="ny-billboardStroke" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#67e8f9" />
              <stop offset="0.5" stopColor="#e879f9" />
              <stop offset="1" stopColor="#fde68a" />
            </linearGradient>
            <linearGradient id="ny-neonEdge" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#22d3ee" stopOpacity="0" />
              <stop offset="0.25" stopColor="#22d3ee" stopOpacity="0.85" />
              <stop offset="0.55" stopColor="#a78bfa" stopOpacity="0.85" />
              <stop offset="0.8" stopColor="#f0abfc" stopOpacity="0.85" />
              <stop offset="1" stopColor="#f0abfc" stopOpacity="0" />
            </linearGradient>

            <linearGradient id="ny-rim" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ffe2a0" stopOpacity="0.9" />
              <stop offset="0.42" stopColor="#e879f9" stopOpacity="0.42" />
              <stop offset="1" stopColor="#8b5cf6" stopOpacity="0.16" />
            </linearGradient>
            <radialGradient id="ny-sparkGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#fffbe8" stopOpacity="0.95" />
              <stop offset="0.28" stopColor="#ffe08a" stopOpacity="0.6" />
              <stop offset="0.6" stopColor="#ffb347" stopOpacity="0.2" />
              <stop offset="1" stopColor="#ffb347" stopOpacity="0" />
            </radialGradient>

            <linearGradient id="ny-river" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#3a2470" />
              <stop offset="0.08" stopColor="#24175a" />
              <stop offset="0.32" stopColor="#12113d" />
              <stop offset="0.7" stopColor="#07081d" />
              <stop offset="1" stopColor="#03040d" />
            </linearGradient>
            <linearGradient id="ny-refWarm" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ffd58a" stopOpacity="0.85" />
              <stop offset="0.35" stopColor="#ffb347" stopOpacity="0.38" />
              <stop offset="1" stopColor="#ff8a3d" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ny-refCyan" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#8ff0ff" stopOpacity="0.78" />
              <stop offset="0.35" stopColor="#38bdf8" stopOpacity="0.32" />
              <stop offset="1" stopColor="#0ea5e9" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ny-refMagenta" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f9a8d4" stopOpacity="0.74" />
              <stop offset="0.35" stopColor="#ec4899" stopOpacity="0.3" />
              <stop offset="1" stopColor="#be185d" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ny-refViolet" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#c4b5fd" stopOpacity="0.7" />
              <stop offset="0.35" stopColor="#8b5cf6" stopOpacity="0.28" />
              <stop offset="1" stopColor="#6d28d9" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ny-refGold" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff0b8" stopOpacity="0.78" />
              <stop offset="0.35" stopColor="#fbbf24" stopOpacity="0.3" />
              <stop offset="1" stopColor="#d97706" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="ny-horizonLine" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#a78bfa" stopOpacity="0" />
              <stop offset="0.18" stopColor="#67e8f9" stopOpacity="0.55" />
              <stop offset="0.5" stopColor="#fde68a" stopOpacity="0.75" />
              <stop offset="0.82" stopColor="#f0abfc" stopOpacity="0.55" />
              <stop offset="1" stopColor="#a78bfa" stopOpacity="0" />
            </linearGradient>

            <pattern
              id="ny-rippleCut"
              width="160"
              height="15"
              patternUnits="userSpaceOnUse"
            >
              <rect x="10" y="3" width="96" height="2.8" rx="1.4" fill="#000" fillOpacity="0.64" />
              <rect x="74" y="9" width="58" height="2.2" rx="1.1" fill="#000" fillOpacity="0.48" />
              <rect x="0" y="12.5" width="30" height="1.6" rx="0.8" fill="#000" fillOpacity="0.3" />
            </pattern>
            <mask
              id="ny-reflectionMask"
              maskUnits="userSpaceOnUse"
              x="0"
              y="700"
              width="1440"
              height="160"
            >
              <rect x="0" y="700" width="1440" height="160" fill="#fff" />
              <rect x="0" y="704" width="1440" height="156" fill="url(#ny-rippleCut)" />
            </mask>

            <radialGradient id="ny-lantern" cx="50%" cy="45%" r="60%">
              <stop offset="0" stopColor="#fff8cc" />
              <stop offset="0.45" stopColor="#ffd166" />
              <stop offset="1" stopColor="#e8642e" />
            </radialGradient>
            <radialGradient id="ny-lanternHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#ffb45e" stopOpacity="0.42" />
              <stop offset="0.55" stopColor="#fb923c" stopOpacity="0.16" />
              <stop offset="1" stopColor="#fb923c" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="ny-paperLantern" cx="45%" cy="40%" r="65%">
              <stop offset="0" stopColor="#ffe9a8" />
              <stop offset="0.55" stopColor="#fbbf24" />
              <stop offset="1" stopColor="#d97706" />
            </radialGradient>

            <linearGradient id="ny-terrace" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#0c0b26" />
              <stop offset="0.28" stopColor="#070818" />
              <stop offset="1" stopColor="#02030a" />
            </linearGradient>
            <linearGradient id="ny-edge" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#8b5cf6" stopOpacity="0.2" />
              <stop offset="0.25" stopColor="#67e8f9" stopOpacity="0.75" />
              <stop offset="0.5" stopColor="#fde68a" stopOpacity="0.9" />
              <stop offset="0.75" stopColor="#f0abfc" stopOpacity="0.75" />
              <stop offset="1" stopColor="#8b5cf6" stopOpacity="0.2" />
            </linearGradient>

            <filter id="ny-softGlow" x="-150%" y="-150%" width="400%" height="400%">
              <feGaussianBlur stdDeviation="2.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="ny-textGlow" x="-40%" y="-60%" width="180%" height="220%">
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="ny-blurRef" x="-30%" y="-10%" width="160%" height="120%">
              <feGaussianBlur stdDeviation="7" />
            </filter>
          </defs>

          {/* ----------------------------- Stars ----------------------------- */}
          <g>
            {STARS.map((star, i) => (
              <circle
                key={`star-${i}`}
                className={styles.star}
                cx={star.x}
                cy={star.y}
                r={star.r}
                fill={STAR_TINTS[i % STAR_TINTS.length]}
                fillOpacity={0.55 + (i % 4) * 0.15}
                style={
                  {
                    animationDelay: `${star.d}s`,
                    animationDuration: `${3.6 + (i % 5) * 0.8}s`,
                  } satisfies CSSProperties
                }
              />
            ))}
            {SPARKLE_STARS.map((sparkle, i) => (
              <g
                key={`sparkle-${i}`}
                transform={`translate(${sparkle.x} ${sparkle.y}) scale(${sparkle.s})`}
                className={styles.sparkle}
                style={{ animationDelay: `${sparkle.d}s` }}
              >
                <path
                  d="M0 -8 Q1 -1 8 0 Q1 1 0 8 Q-1 1 -8 0 Q-1 -1 0 -8 Z"
                  fill="#fff7e0"
                />
              </g>
            ))}
          </g>

          {/* -------------------------- Sky lanterns ------------------------- */}
          <g>
            {LANTERNS.map((lantern, i) => (
              <g
                key={`lantern-${i}`}
                transform={`translate(${lantern.x} ${lantern.y}) scale(${lantern.s})`}
              >
                <g
                  className={i % 3 === 0 ? styles.lantern : undefined}
                  style={{
                    animationDelay: `${lantern.delay}s`,
                    animationDuration: `${lantern.dur}s`,
                  }}
                >
                  <ellipse rx="34" ry="28" fill="url(#ny-lanternHalo)" />
                  <path
                    d="M-8 2 Q-11 -8 0 -12 Q11 -8 8 2 Q5 11 0 12 Q-5 11 -8 2 Z"
                    fill="url(#ny-lantern)"
                  />
                  <ellipse cy="-3" rx="4" ry="3" fill="#fff3b0" fillOpacity="0.9" />
                  <path
                    d="M0 12 V18"
                    stroke="#ffb45e"
                    strokeOpacity="0.55"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                  />
                </g>
              </g>
            ))}
          </g>

          {/* ---------------- Hot-air balloons, meteors, sky bits ------------ */}
          <NewYearSkyGimmicks />

          {/* ---------------------- Horizon haze and clouds ------------------ */}
          <g>
            <ellipse cx="720" cy="668" rx="780" ry="190" fill="url(#ny-horizonGlow)" />
            <ellipse cx="214" cy="664" rx="340" ry="120" fill="url(#ny-hazeWarm)" />
            <ellipse cx="1228" cy="660" rx="330" ry="125" fill="url(#ny-hazeCool)" />
            <path
              d="M0 604 C 170 582 320 616 500 598 C 670 582 820 612 1000 596 C 1160 584 1310 606 1440 594 L1440 650 L0 650 Z"
              fill="url(#ny-cloud)"
              opacity="0.4"
            />
            <path
              d="M0 650 C 220 632 410 656 640 642 C 900 626 1130 654 1440 634 L1440 678 L0 678 Z"
              fill="url(#ny-cloud)"
              opacity="0.28"
            />
          </g>

          {/* ------------------------ Distant skyline ------------------------ */}
          <g>
            {FAR_BUILDINGS.map((building, i) => {
              const top = FAR_BASE - building.h;
              return (
                <g key={`far-${i}`}>
                  <rect
                    x={building.x}
                    y={top}
                    width={building.w}
                    height={building.h + 4}
                    fill={`url(#${building.variant === 0 ? "ny-winFarA" : "ny-winFarB"})`}
                    opacity={0.86 + (i % 3) * 0.06}
                  />
                  {building.cap === "spire" && (
                    <>
                      <path
                        d={`M${building.x + building.w / 2 - 4} ${top} L${building.x + building.w / 2} ${top - 26} L${building.x + building.w / 2 + 4} ${top} Z`}
                        fill="#121138"
                      />
                      <circle
                        className={styles.beacon}
                        cx={building.x + building.w / 2}
                        cy={top - 27}
                        r="1.8"
                        fill="#ff8fa8"
                        style={{ animationDelay: `${(i % 5) * 0.6}s` }}
                      />
                    </>
                  )}
                  {building.cap === "step" && (
                    <>
                      <rect
                        x={building.x + 8}
                        y={top - 9}
                        width={building.w - 16}
                        height="10"
                        fill="#13123a"
                      />
                      <rect
                        x={building.x + building.w * 0.3}
                        y={top - 17}
                        width={building.w * 0.4}
                        height="9"
                        fill="#15143f"
                      />
                    </>
                  )}
                </g>
              );
            })}
          </g>

          {/* -------------------------- Mid skyline -------------------------- */}
          <g>
            {MID_BUILDINGS.map((building, i) => {
              const top = MID_BASE - building.h;
              return (
                <g key={`mid-${i}`}>
                  <rect
                    x={building.x}
                    y={top}
                    width={building.w}
                    height={building.h + 4}
                    fill={`url(#${building.variant === 0 ? "ny-winMidA" : "ny-winMidB"})`}
                  />
                  {building.roof === "step" ? (
                    <>
                      <rect
                        x={building.x - 3}
                        y={top - 7}
                        width={building.w + 6}
                        height="9"
                        rx="1"
                        fill="#14133d"
                      />
                      <rect
                        x={building.x + building.w * 0.18}
                        y={top - 18}
                        width={building.w * 0.64}
                        height="12"
                        rx="1.5"
                        fill="#161543"
                      />
                    </>
                  ) : building.roof === "antenna" ? (
                    <>
                      <rect
                        x={building.x - 2}
                        y={top - 4}
                        width={building.w + 4}
                        height="5"
                        rx="1"
                        fill="#121139"
                      />
                      <path
                        d={`M${building.x + 22} ${top - 4} V${top - 72} M${building.x + 10} ${top - 52} H${building.x + 34}`}
                        fill="none"
                        stroke="#0d0d2b"
                        strokeWidth="2.2"
                      />
                      <circle
                        className={styles.beacon}
                        cx={building.x + 22}
                        cy={top - 74}
                        r="2.4"
                        fill="#ffb86b"
                        filter="url(#ny-softGlow)"
                        style={{ animationDelay: `${(i % 4) * 0.5}s` }}
                      />
                    </>
                  ) : (
                    <rect
                      x={building.x - 2}
                      y={top - 4}
                      width={building.w + 4}
                      height="5"
                      rx="1"
                      fill="#121139"
                    />
                  )}
                </g>
              );
            })}
          </g>

          {/* rooftop neon trims, antenna, beacon and water towers */}
          <g>
            <rect x="-24" y="489" width="120" height="2" fill="url(#ny-neonEdge)" opacity="0.7" />
            <rect x="188" y="465" width="104" height="2" fill="url(#ny-neonEdge)" opacity="0.65" />
            <rect x="908" y="553" width="102" height="2" fill="url(#ny-neonEdge)" opacity="0.7" />
            <rect x="1106" y="477" width="124" height="2" fill="url(#ny-neonEdge)" opacity="0.75" />
            <path
              d="M74 490 V434 M62 452 H86 M67 470 H81"
              fill="none"
              stroke="#0c0c2c"
              strokeWidth="2.2"
            />
            <circle
              className={styles.beacon}
              cx="74"
              cy="432"
              r="2.3"
              fill="#ff8fa8"
              filter="url(#ny-softGlow)"
              style={{ animationDelay: "0.8s" }}
            />
            <WaterTower x={240} y={466} />
            <WaterTower x={1168} y={478} />
          </g>

          {/* neon sign (left) and rooftop billboard (right) */}
          <g>
            <rect
              x="306"
              y="556"
              width="56"
              height="36"
              rx="5"
              fill="#07081c"
              stroke="#2b2160"
              strokeWidth="1"
            />
            <rect x="314" y="564" width="26" height="4" rx="2" fill="#22d3ee" filter="url(#ny-softGlow)" />
            <rect x="314" y="572" width="38" height="4" rx="2" fill="#e879f9" filter="url(#ny-softGlow)" />
            <rect x="314" y="580" width="18" height="4" rx="2" fill="#fde68a" filter="url(#ny-softGlow)" />

            <rect x="1026" y="588" width="4" height="12" fill="#060716" />
            <rect x="1088" y="588" width="4" height="12" fill="#060716" />
            <Billboard href={yearHref} />
          </g>

          {/* flickering windows layered over the patterns */}
          <g>
            {FLICKER_WINDOWS.map((window, i) => (
              <rect
                key={`flicker-${i}`}
                className={styles.windowFlicker}
                x={window.x}
                y={window.y}
                width={window.w}
                height={window.h}
                rx="1"
                fill={window.c}
                style={{ animationDelay: `${window.delay}s` }}
              />
            ))}
          </g>

          {/* ----------------------------- Bridge ---------------------------- */}
          <g>
            <path
              d="M336 692 Q404 642 475 588 Q716 692 957 588 Q1028 642 1104 692"
              fill="none"
              stroke="#9d8df0"
              strokeOpacity="0.5"
              strokeWidth="1.6"
            />
            <rect x="336" y="691" width="768" height="6" rx="3" fill="#070816" />
            <path d="M340 692 H1100" stroke="#ffd58a" strokeOpacity="0.35" strokeWidth="1" />
            <g fill="#070817">
              <rect x="465" y="588" width="7" height="112" />
              <rect x="483" y="600" width="6" height="100" />
              <rect x="465" y="612" width="24" height="4" />
              <rect x="465" y="654" width="24" height="4" />
              <rect x="948" y="588" width="7" height="112" />
              <rect x="966" y="600" width="6" height="100" />
              <rect x="948" y="612" width="24" height="4" />
              <rect x="948" y="654" width="24" height="4" />
            </g>
            <path
              d="M382 652 V692 M430 618 V692 M542 613 V692 M610 630 V692 M677 639 V692 M716 640 V692 M755 639 V692 M822 630 V692 M890 613 V692 M1004 615 V692 M1049 648 V692"
              fill="none"
              stroke="#9d8df0"
              strokeOpacity="0.28"
              strokeWidth="0.9"
            />
            <g fill="#ffe2a0" filter="url(#ny-softGlow)">
              {[370, 420, 528, 600, 676, 760, 836, 904, 1000, 1062].map((x, i) => (
                <circle key={`bridge-light-${i}`} cx={x} cy="690" r="1.7" />
              ))}
              <circle cx="475" cy="586" r="2.2" />
              <circle cx="957" cy="586" r="2.2" />
            </g>
          </g>

          {/* ------------------------------ River ---------------------------- */}
          <g>
            <rect x="0" y={HORIZON} width="1440" height={900 - HORIZON + 4} fill="url(#ny-river)" />
            <rect x="0" y={HORIZON} width="1440" height="1.5" fill="url(#ny-horizonLine)" opacity="0.75" />
            <g filter="url(#ny-blurRef)" mask="url(#ny-reflectionMask)" opacity="0.86">
              {REFLECTIONS.map((reflection, i) => (
                <rect
                  key={`reflection-${i}`}
                  x={reflection.x}
                  y={reflection.y}
                  width={reflection.w}
                  height={reflection.h}
                  rx={reflection.w / 2}
                  fill={REFLECTION_FILL[reflection.tone]}
                />
              ))}
            </g>
            <g className={styles.shimmer} fill="none" strokeLinecap="round">
              {WAVES_A.map((wave, i) => (
                <path
                  key={`wave-a-${i}`}
                  d={`M${wave.x} ${wave.y} h${wave.len}`}
                  stroke={wave.c}
                  strokeOpacity={wave.o}
                  strokeWidth="1.5"
                />
              ))}
            </g>
            <g className={styles.shimmerSlow} fill="none" strokeLinecap="round">
              {WAVES_B.map((wave, i) => (
                <path
                  key={`wave-b-${i}`}
                  d={`M${wave.x} ${wave.y} h${wave.len}`}
                  stroke={wave.c}
                  strokeOpacity={wave.o}
                  strokeWidth="1.4"
                />
              ))}
            </g>
          </g>

          {/* ------------------- Pixel ferry on the river --------------------- */}
          <NewYearFerry />

          {/* ----------------------- Terrace foreground ---------------------- */}
          <g>
            <path
              d="M0 858 C 220 846 460 838 720 838 C 980 838 1220 846 1440 858 L1440 902 L0 902 Z"
              fill="url(#ny-terrace)"
            />
            <path
              d="M420 843 L250 902 M560 840 L494 902 M700 838 L694 902 M800 839 L840 902 M930 841 L1036 902 M1080 844 L1226 902"
              fill="none"
              stroke="#7c6bd6"
              strokeOpacity="0.13"
              strokeWidth="1.2"
            />
            <path
              d="M0 858 C 220 846 460 838 720 838 C 980 838 1220 846 1440 858"
              fill="none"
              stroke="url(#ny-edge)"
              strokeWidth="2"
              opacity="0.72"
            />
            <path
              d="M0 864 C 220 852 460 844 720 844 C 980 844 1220 852 1440 864"
              fill="none"
              stroke="#9b8cff"
              strokeOpacity="0.16"
              strokeWidth="1"
            />
            <Planter x={34} />
            <Planter x={1250} />
            <ellipse cx="712" cy="872" rx="130" ry="26" fill="url(#ny-sparkGlow)" opacity="0.25" />
          </g>

          {/* light poles and swag wires */}
          <g fill="none" strokeLinecap="round">
            <path d="M398 734 V860" stroke="#060715" strokeWidth="5" />
            <path d="M1042 734 V860" stroke="#060715" strokeWidth="5" />
            <path
              d="M-20 662 C 40 744 140 768 220 744 C 292 722 350 718 398 734"
              stroke="#080919"
              strokeWidth="2.4"
            />
            <path
              d="M-20 662 C 40 744 140 768 220 744 C 292 722 350 718 398 734"
              stroke="#a78bfa"
              strokeOpacity="0.2"
              strokeWidth="0.8"
            />
            <path
              d="M1460 662 C 1400 744 1300 768 1220 744 C 1148 722 1090 718 1042 734"
              stroke="#080919"
              strokeWidth="2.4"
            />
            <path
              d="M1460 662 C 1400 744 1300 768 1220 744 C 1148 722 1090 718 1042 734"
              stroke="#a78bfa"
              strokeOpacity="0.2"
              strokeWidth="0.8"
            />
          </g>
          <g fill="#0a0a22" stroke="url(#ny-rim)" strokeWidth="1">
            <circle cx="398" cy="732" r="4.5" />
            <circle cx="1042" cy="732" r="4.5" />
          </g>

          {/* hanging paper lanterns */}
          {[132, 1308].map((x) => (
            <g key={`paper-lantern-${x}`} transform={`translate(${x} 752)`}>
              <path d="M0 0 V8" stroke="#080919" strokeWidth="1.6" />
              <ellipse
                cx="0"
                cy="21"
                rx="12.5"
                ry="14"
                fill="url(#ny-paperLantern)"
                filter="url(#ny-softGlow)"
              />
              <path
                d="M-12.5 21 Q-6 17 0 21 Q6 25 12.5 21 M-10.5 13 Q0 9 10.5 13"
                fill="none"
                stroke="#b45309"
                strokeOpacity="0.35"
                strokeWidth="0.9"
              />
              <rect x="-6" y="34" width="12" height="3.5" rx="1.2" fill="#3a1a10" />
              <path
                d="M0 37.5 V46"
                stroke="#ffcf7a"
                strokeOpacity="0.55"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </g>
          ))}

          {/* string light bulbs */}
          <g>
            {(["left", "right"] as const).map((side) =>
              SWAG_BULB_POINTS.map((point, i) => {
                const x = side === "left" ? point.x : 1440 - point.x;
                const colorIndex =
                  (i + (side === "right" ? 3 : 0)) % SWAG_BULB_COLORS.length;
                const delay =
                  side === "left" ? -(i * 0.37) : -((SWAG_BULB_POINTS.length - i) * 0.41 + 0.3);
                return (
                  <g
                    key={`bulb-${side}-${i}`}
                    className={styles.bulb}
                    style={{
                      animationDelay: `${delay}s`,
                      animationDuration: `${2.8 + (i % 4) * 0.35}s`,
                    }}
                  >
                    <circle
                      cx={x}
                      cy={point.y}
                      r="8.5"
                      fill={SWAG_BULB_COLORS[colorIndex]}
                      fillOpacity="0.16"
                    />
                    <circle cx={x} cy={point.y} r="2.9" fill={SWAG_BULB_COLORS[colorIndex]} />
                  </g>
                );
              })
            )}
          </g>

          {/* --------------------- Partygoers on the terrace ---------------- */}
          {/* phone at arm's length */}
          <g
            transform="translate(432 868) scale(0.98)"
            fill="#050612"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-13 -54 L-3 -54 L-4 -28 L-6 -3 L-16 -3 L-14 -28 Z" />
            <path d="M1 -54 L11 -54 L12 -28 L16 -3 L6 -3 L5 -28 Z" />
            <path d="M-17 -3 C-17 -5 -6 -5 -5 -3 L-2 1 L-18 1 Z" />
            <path d="M5 -3 C8 -5 14 -5 16 -3 L21 1 L4 1 Z" />
            <path d="M-17 -98 Q0 -105 16 -97 L20 -82 L16 -53 Q0 -48 -15 -54 L-21 -81 Z" />
            <circle cx="1" cy="-108" r="10.5" />
            <path d="M-10 -109 Q-11 -121 2 -121 Q14 -121 14 -109 Q8 -115 0 -113 Q-6 -111 -10 -104 Z" />
            <path d="M-17 -95 Q-27 -83 -27 -68 L-24 -56 L-18 -57 L-20 -69 Q-20 -79 -12 -88 Z" />
            <path d="M13 -96 Q26 -99 32 -108 L36 -124 L43 -122 L39 -102 Q31 -88 17 -82 Z" />
            <g transform="rotate(8 37.5 -132)">
              <rect x="33" y="-141" width="9" height="17" rx="2.2" />
              <rect
                x="35.3"
                y="-138.5"
                width="4.4"
                height="11"
                rx="1"
                fill="#7dd3fc"
                fillOpacity="0.58"
                stroke="none"
              />
            </g>
          </g>

          {/* couple, left partner with raised glass */}
          <g
            transform="translate(522 868) scale(0.97)"
            fill="#050612"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-7 -48 L2 -48 L1 -25 L0 -3 L-10 -3 L-8 -25 Z" />
            <path d="M4 -48 L12 -48 L13 -25 L16 -3 L7 -3 L5 -25 Z" />
            <path d="M-11 -3 C-11 -5 0 -5 1 -3 L3 1 L-11 1 Z" />
            <path d="M6 -3 C8 -5 13 -5 15 -3 L19 1 L5 1 Z" />
            <path d="M-12 -67 C-14 -58 -22 -46 -23 -37 C-13 -32 13 -32 23 -37 C21 -47 15 -59 12 -67 Z" />
            <path d="M-13 -96 Q0 -102 13 -96 L16 -81 L12 -65 Q0 -61 -12 -65 L-16 -81 Z" />
            <circle cx="3" cy="-119" r="5.4" />
            <circle cx="0" cy="-106" r="9.6" />
            <path d="M-10 -108 Q-11 -119 0 -119 Q11 -118 10 -109 Q4 -114 -2 -112 Q-7 -109 -10 -103 Z" />
            <path d="M-13 -94 Q-25 -99 -32 -111 L-36 -123 L-43 -121 L-40 -103 Q-35 -87 -18 -82 Z" />
            <path d="M13 -93 Q26 -92 35 -84 L44 -76 L40 -69 L28 -78 Q19 -85 9 -86 Z" />
            <path
              d="M-47 -140 L-35 -140 Q-35 -132 -41 -130 Q-47 -132 -47 -140 Z"
              fill="#bfe9ff"
              fillOpacity="0.62"
              stroke="none"
            />
            <path
              d="M-41 -130 V-123 M-45 -123 H-37"
              fill="none"
              stroke="#dbeafe"
              strokeOpacity="0.5"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          </g>

          {/* couple, right partner with bottle */}
          <g
            transform="translate(580 868) scale(1.03)"
            fill="#050612"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-12 -56 L-2 -56 L-4 -28 L-6 -3 L-17 -3 L-14 -28 Z" />
            <path d="M2 -56 L13 -56 L15 -28 L19 -3 L8 -3 L6 -28 Z" />
            <path d="M-18 -3 C-18 -5 -7 -5 -5 -3 L-2 1 L-20 1 Z" />
            <path d="M7 -3 C10 -5 17 -5 19 -3 L24 1 L6 1 Z" />
            <path d="M-17 -101 Q0 -107 17 -100 L21 -84 L16 -54 Q0 -49 -16 -55 L-21 -82 Z" />
            <circle cx="0" cy="-111" r="10" />
            <path d="M-11 -113 Q-10 -124 1 -123 Q13 -123 12 -111 Q6 -117 -1 -115 Q-6 -112 -11 -106 Z" />
            <path d="M-15 -97 Q-26 -93 -35 -83 L-40 -73 L-34 -69 L-28 -79 Q-21 -86 -11 -88 Z" />
            <path d="M16 -98 Q30 -101 37 -113 L43 -129 L50 -126 L45 -106 Q38 -89 21 -84 Z" />
            <g transform="rotate(14 47 -131)">
              <path d="M45 -150 L53 -150 L53 -140 Q57 -137 57 -132 L57 -124 L41 -124 L41 -132 Q41 -137 45 -140 Z" />
              <path
                d="M43.5 -143 V-127"
                fill="none"
                stroke="#67e8f9"
                strokeOpacity="0.4"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            </g>
          </g>

          {/* friend with a beanie and a sparkler */}
          <g
            transform="translate(648 868) scale(0.94)"
            fill="#050612"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-11 -47 L-1 -47 L-2 -23 L-4 -3 L-14 -3 L-12 -23 Z" />
            <path d="M2 -47 L12 -47 L13 -23 L16 -3 L6 -3 L5 -23 Z" />
            <path d="M-15 -3 C-15 -5 -5 -5 -3 -3 L0 1 L-16 1 Z" />
            <path d="M5 -3 C8 -5 13 -5 15 -3 L19 1 L4 1 Z" />
            <path d="M-19 -87 Q0 -94 19 -87 L22 -69 L18 -45 Q0 -39 -17 -46 L-22 -67 Z" />
            <path
              d="M-20 -68 Q0 -61 21 -68 M-19 -56 Q0 -49 19 -56"
              fill="none"
              stroke="#7c6bd6"
              strokeOpacity="0.25"
              strokeWidth="1.1"
            />
            <circle cx="1" cy="-98" r="9.8" />
            <path d="M-10 -100 Q-10 -113 1 -113 Q13 -113 13 -100 Q1 -105 -10 -100 Z" />
            <circle cx="1" cy="-115" r="3.6" />
            <path d="M-19 -85 Q-25 -73 -18 -64 L-10 -62 L-8 -68 L-14 -71 Q-18 -77 -13 -84 Z" />
            <path d="M-12 -73 L-2 -73 L-4 -58 L-10 -58 Z" />
            <path
              d="M-11 -69 H-4"
              fill="none"
              stroke="#7dd3fc"
              strokeOpacity="0.5"
              strokeWidth="1.2"
            />
            <path d="M18 -87 Q32 -91 41 -102 L50 -121 L56 -118 L49 -96 Q38 -80 21 -76 Z" />
            <path
              d="M52 -120 L64 -147"
              fill="none"
              stroke="#f3d7a1"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <g className={styles.sparkler}>
              <circle cx="65" cy="-150" r="27" fill="url(#ny-sparkGlow)" stroke="none" />
              <path
                d="M65 -167 V-181 M76 -161 L85 -171 M81 -150 H94 M76 -139 L85 -129 M65 -133 V-121 M54 -139 L45 -129 M49 -150 H36 M54 -161 L45 -171"
                fill="none"
                stroke="#ffe9a8"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
              <path
                d="M65 -160 V-172 M72 -155 L80 -162 M74 -150 H83 M72 -145 L80 -138 M65 -140 V-131 M58 -145 L50 -138 M56 -150 H47 M58 -155 L50 -162"
                fill="none"
                stroke="#fffbe8"
                strokeOpacity="0.85"
                strokeWidth="1.1"
                strokeLinecap="round"
              />
              <circle cx="65" cy="-150" r="3.2" fill="#fffdf2" stroke="none" />
              <circle cx="85" cy="-139" r="1.5" fill="#ffe08a" stroke="none" />
              <circle cx="83" cy="-163" r="1.3" fill="#ffd166" stroke="none" />
              <circle cx="46" cy="-139" r="1.2" fill="#ffe08a" stroke="none" />
            </g>
          </g>

          {/* friend with an afro, both arms raised */}
          <g
            transform="translate(768 868)"
            fill="#050612"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-13 -53 L-2 -53 L-4 -27 L-6 -3 L-17 -3 L-15 -27 Z" />
            <path d="M2 -53 L13 -53 L15 -27 L19 -3 L8 -3 L6 -27 Z" />
            <path d="M-19 -3 C-19 -5 -7 -5 -5 -3 L-2 1 L-21 1 Z" />
            <path d="M7 -3 C10 -5 17 -5 19 -3 L24 1 L6 1 Z" />
            <path d="M-18 -99 Q0 -105 18 -98 L22 -82 L17 -52 Q0 -47 -16 -53 L-22 -81 Z" />
            <circle cx="0" cy="-115" r="12.5" />
            <circle cx="-9.5" cy="-109" r="8" />
            <circle cx="9.5" cy="-109" r="8" />
            <circle cx="0" cy="-106.5" r="9.8" />
            <path d="M-10 -109 Q-10 -119 0 -118 Q10 -118 10 -109 Q4 -115 -3 -113 Q-8 -111 -10 -106 Z" />
            <path d="M-16 -96 Q-28 -100 -34 -112 L-40 -129 L-47 -126 L-42 -104 Q-36 -88 -21 -82 Z" />
            <path d="M16 -96 Q28 -100 34 -112 L40 -130 L47 -127 L42 -104 Q36 -88 21 -82 Z" />
          </g>

          {/* friend in a hijab, raising a glass */}
          <g
            transform="translate(822 868) scale(0.97)"
            fill="#050612"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-11 -49 L-2 -49 L-3 -25 L-5 -3 L-15 -3 L-13 -25 Z" />
            <path d="M2 -49 L11 -49 L12 -25 L15 -3 L5 -3 L4 -25 Z" />
            <path d="M-16 -3 C-16 -5 -6 -5 -4 -3 L-1 1 L-18 1 Z" />
            <path d="M5 -3 C8 -5 13 -5 15 -3 L19 1 L4 1 Z" />
            <path d="M-16 -93 Q0 -98 16 -93 L21 -73 L17 -43 Q0 -38 -17 -44 L-21 -73 Z" />
            <circle cx="0" cy="-104" r="9.5" />
            <path d="M-12 -108 Q-12 -120 0 -120 Q12 -120 13 -107 Q14 -97 22 -89 Q11 -85 2 -89 Q-10 -84 -22 -89 Q-14 -97 -12 -108 Z" />
            <path
              d="M-5 -110 Q-7 -101 0 -96 Q7 -101 6 -110"
              fill="none"
              stroke="#8b7fe8"
              strokeOpacity="0.35"
              strokeWidth="1"
              strokeLinecap="round"
            />
            <path d="M-16 -90 Q-27 -82 -32 -71 L-34 -62 L-28 -60 L-25 -70 Q-21 -78 -11 -82 Z" />
            <path d="M15 -91 Q27 -96 34 -108 L38 -121 L45 -119 L41 -102 Q35 -87 20 -81 Z" />
            <path
              d="M36 -140 L48 -140 Q48 -132 42 -130 Q36 -132 36 -140 Z"
              fill="#bfe9ff"
              fillOpacity="0.62"
              stroke="none"
            />
            <path
              d="M42 -130 V-123 M38 -123 H46"
              fill="none"
              stroke="#dbeafe"
              strokeOpacity="0.5"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          </g>

          {/* tall friend in a cap, arm around a friend */}
          <g
            transform="translate(884 868) scale(1.03)"
            fill="#050612"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-12 -58 L-2 -58 L-4 -29 L-6 -3 L-17 -3 L-14 -29 Z" />
            <path d="M2 -58 L13 -58 L15 -29 L19 -3 L8 -3 L6 -29 Z" />
            <path d="M-19 -3 C-19 -5 -7 -5 -5 -3 L-2 1 L-21 1 Z" />
            <path d="M7 -3 C10 -5 17 -5 19 -3 L24 1 L6 1 Z" />
            <path d="M-19 -104 Q0 -110 19 -103 L23 -86 L18 -55 Q0 -50 -17 -56 L-23 -84 Z" />
            <circle cx="-1" cy="-116" r="10" />
            <path d="M-13 -119 Q-13 -129 -1 -129 Q11 -129 11 -119 Z" />
            <path d="M-13 -119 Q-25 -119 -29 -114 Q-17 -111 -8 -115 Z" />
            <path
              d="M-13 -118 Q-1 -123 11 -118"
              fill="none"
              stroke="#8b7fe8"
              strokeOpacity="0.3"
              strokeWidth="1"
            />
            <path
              d="M-13 -83 Q0 -75 14 -83"
              fill="none"
              stroke="#7c6bd6"
              strokeOpacity="0.22"
              strokeWidth="1.1"
            />
            <path d="M-17 -101 Q-30 -93 -38 -82 L-42 -73 L-36 -70 L-31 -80 Q-24 -88 -13 -92 Z" />
            <path d="M18 -101 Q31 -102 39 -113 L46 -130 L53 -127 L47 -108 Q39 -92 22 -87 Z" />
            <circle cx="51" cy="-127" r="5" />
          </g>

          {/* dog watching the group */}
          <g
            transform="translate(942 868) scale(0.9)"
            fill="#070817"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-11 -30 L-5 -30 L-4 -14 L-6 -1 L-11 -1 Z" />
            <path d="M16 -32 L23 -32 L23 -16 L21 -1 L17 -1 Z" />
            <path d="M-24 -37 Q-22 -48 -8 -49 L22 -47 Q31 -45 30 -34 Q28 -24 18 -23 Q2 -20 -12 -25 Q-22 -27 -24 -37 Z" />
            <path d="M-18 -32 L-11 -32 L-11 -17 L-13 -1 L-19 -1 L-17 -17 Z" />
            <path d="M15 -34 L23 -34 L22 -18 L25 -1 L19 -1 L16 -18 Z" />
            <path d="M27 -44 Q39 -46 38 -64 Q37 -70 33 -65 Q32 -53 23 -49 Z" />
            <path d="M-37 -57 L-35 -66 L-30 -57 Z" />
            <path d="M-31 -57 L-29 -68 L-23 -57 Z" />
            <path d="M-22 -42 Q-24 -56 -32 -58 L-39 -58 Q-42 -52 -39 -46 L-47 -43 L-39 -40 Q-34 -34 -24 -36 Z" />
            <path
              d="M-27 -39 Q-22 -35 -17 -38"
              fill="none"
              stroke="#ffd58a"
              strokeOpacity="0.7"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <circle cx="-22" cy="-34.5" r="2" fill="#ffe2a0" stroke="none" />
          </g>

          {/* friend with braids, mid-dance */}
          <g
            transform="translate(992 868) scale(0.98)"
            fill="#050612"
            stroke="url(#ny-rim)"
            strokeWidth="0.9"
            strokeLinejoin="round"
          >
            <path d="M-8 -52 L2 -50 L-9 -27 L-19 -4 L-28 -5 L-17 -28 Z" />
            <path d="M5 -51 L14 -53 L14 -28 L17 -4 L8 -4 L5 -28 Z" />
            <path d="M-29 -5 C-29 -7 -20 -7 -17 -5 L-14 -1 L-31 -1 Z" />
            <path d="M7 -4 C10 -6 16 -6 18 -4 L23 0 L6 0 Z" />
            <path d="M-17 -97 Q0 -103 17 -97 L20 -82 L16 -52 Q0 -47 -16 -53 L-20 -81 Z" />
            <circle cx="0" cy="-107" r="9.6" />
            <path d="M-10 -109 Q-10 -120 0 -120 Q11 -119 11 -109 Q4 -115 -3 -113 Q-8 -110 -10 -105 Z" />
            <path
              d="M-8 -113 Q-19 -103 -17 -88 Q-16 -78 -23 -69"
              fill="none"
              stroke="#050612"
              strokeWidth="4.2"
              strokeLinecap="round"
            />
            <path
              d="M8 -113 Q19 -104 19 -90 Q19 -80 25 -73"
              fill="none"
              stroke="#050612"
              strokeWidth="4.2"
              strokeLinecap="round"
            />
            <circle cx="-23" cy="-68" r="2.2" fill="#ffd58a" stroke="none" />
            <circle cx="25" cy="-72" r="2.2" fill="#ffd58a" stroke="none" />
            <path d="M-16 -94 Q-29 -99 -35 -111 L-39 -127 L-46 -125 L-42 -104 Q-36 -88 -21 -82 Z" />
            <path d="M16 -94 Q27 -95 33 -101 L38 -109 L44 -105 L38 -94 Q31 -85 20 -82 Z" />
          </g>
        </svg>

        <div className={styles.waterSheen} />
        <div className={styles.calm} />
      </div>

      <div className={styles.vignette} />
    </div>
  );
}
