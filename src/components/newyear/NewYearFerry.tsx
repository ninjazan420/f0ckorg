import type { CSSProperties, JSX } from "react";
import styles from "./NewYearFerry.module.css";

export interface NewYearFerryProps {
  className?: string;
}

/*
 * 16-bit pixel ferry for the New Year 2027 river scene.
 *
 * Rendered as an SVG <g> meant to sit inside the scene's 1440x900 viewBox,
 * between the river group and the terrace foreground. The artwork is drawn
 * in local user units (roughly x -30..303, y -2..134) and placed with
 * transform="translate(0 694)" so the waterline (local y=110) lands at
 * scene y=804: hull between 780..806, funnels peeking over the horizon.
 *
 * Layer stack:
 *   .cross (translateX crossing) > translate(0 694) >
 *     .reflect (shadow + reflection bars) + wake blocks
 *     .bob (hull, cabins, LED ticker, funnels, pilothouse, smoke)
 *     waterline foam + bow wave + spray (in front of the hull)
 */

const BASE_Y = 694;

/* Stepped hull silhouette: stern left, raised bow + spur right. */
const HULL_PATH =
  "M10 86 H250 V82 H264 V78 H276 V84 H286 V90 H292 V98 H288 V104 H280 V112 H24 V108 H10 V100 H4 V92 H10 Z";

/* LED ticker: 44-char unit, forced to 352u (8u per char) via textLength so
   the 4x repeat and the CSS scroll distance (-352px) loop seamlessly. */
const TICKER_UNIT = "HAPPY 2027 ★ FROHES NEUES JAHR ★ f0ck.org ♥ ";
const TICKER_REPEAT = 4;
const TICKER_PERIOD = 352;
const TICKER_LENGTH = TICKER_PERIOD * TICKER_REPEAT;
const TICKER_TEXT = TICKER_UNIT.repeat(TICKER_REPEAT);

const BULB_COLORS = ["#ffd54a", "#5fe8ff", "#ff7ad9", "#ffb347"] as const;
const BULB_XS = [36, 50, 64, 78, 92, 106, 120, 134, 148, 162, 176, 190, 204, 218, 231, 243];

const PORTHOLE_XS = [48, 76, 104, 132, 160, 188, 216];
const RIVET_XS = [62, 90, 118, 146, 174, 202, 230];

type WindowTone = "warm" | "amber" | "cool";

const UPPER_WINDOWS: ReadonlyArray<{ x: number; tone: WindowTone }> = [
  { x: 64, tone: "warm" },
  { x: 86, tone: "amber" },
  { x: 108, tone: "cool" },
  { x: 130, tone: "warm" },
  { x: 152, tone: "amber" },
  { x: 174, tone: "warm" },
];

const WINDOW_GLASS: Record<WindowTone, { glass: string; highlight: string }> = {
  warm: { glass: "#ffd76a", highlight: "#fff6cc" },
  amber: { glass: "#ffbf5c", highlight: "#fff0bc" },
  cool: { glass: "#a8ecff", highlight: "#f0fcff" },
};

const ROOF_RAIL_POSTS = [54, 66, 78, 90, 102, 114, 126, 138, 150, 162, 174, 186, 197];

const SMOKE_STACKS = [
  { x: 86, y: 4, phase: 0 },
  { x: 122, y: 4, phase: 0.55 },
];
const PUFF_COUNT = 3;
const PUFF_SPACING = 1.1;

type PixelBlock = { x: number; y: number; w: number; h: number; c: string; o: number };

/* Blocky reflection bars below the waterline (navy hull, warm windows, teal). */
const REFLECT_BARS: ReadonlyArray<PixelBlock> = [
  { x: 34, y: 114.6, w: 88, h: 4, c: "#ffd06a", o: 0.32 },
  { x: 130, y: 114.6, w: 52, h: 4, c: "#24b3a6", o: 0.28 },
  { x: 190, y: 114.6, w: 56, h: 4, c: "#ffcf62", o: 0.28 },
  { x: 56, y: 119.4, w: 42, h: 3, c: "#f0aa4a", o: 0.24 },
  { x: 104, y: 119.4, w: 68, h: 3, c: "#1f9f97", o: 0.22 },
  { x: 180, y: 119.4, w: 38, h: 3, c: "#ffd06a", o: 0.2 },
  { x: 42, y: 123.2, w: 28, h: 2.6, c: "#ffd06a", o: 0.18 },
  { x: 80, y: 123.2, w: 46, h: 2.6, c: "#16306e", o: 0.5 },
  { x: 138, y: 123.2, w: 32, h: 2.6, c: "#ffcf62", o: 0.16 },
  { x: 186, y: 123.2, w: 46, h: 2.6, c: "#16306e", o: 0.45 },
  { x: 66, y: 127, w: 36, h: 2.2, c: "#16306e", o: 0.4 },
  { x: 114, y: 127, w: 28, h: 2.2, c: "#1fb3a6", o: 0.18 },
  { x: 156, y: 127, w: 38, h: 2.2, c: "#16306e", o: 0.38 },
  { x: 92, y: 130.4, w: 26, h: 2, c: "#ffcf62", o: 0.13 },
  { x: 130, y: 130.4, w: 46, h: 2, c: "#16306e", o: 0.3 },
  { x: 188, y: 130.4, w: 20, h: 2, c: "#ffcf62", o: 0.13 },
];

/* Foam chunks trailing off the stern (ferry travels to the right). */
const WAKE_BLOCKS: ReadonlyArray<PixelBlock> = [
  { x: -30, y: 108.6, w: 12, h: 3, c: "#8fe9ff", o: 0.55 },
  { x: -24, y: 111.8, w: 10, h: 2.4, c: "#cdefff", o: 0.62 },
  { x: -17, y: 106, w: 8, h: 2.8, c: "#e8fbff", o: 0.8 },
  { x: -12, y: 110.2, w: 14, h: 2.8, c: "#7fe7ff", o: 0.5 },
  { x: -5, y: 113.4, w: 10, h: 2.2, c: "#cdefff", o: 0.48 },
  { x: -21, y: 104.6, w: 5, h: 2.2, c: "#e8fbff", o: 0.7 },
  { x: -8, y: 107, w: 6, h: 1.8, c: "#bff1ff", o: 0.6 },
];

/* Waterline foam dashes (drawn in front of the hull bottom). */
const FOAM_DASHES = Array.from({ length: 12 }, (_, i) => ({
  x: 16 + i * 23 + (i % 3) * 3,
  y: 108.2 + (i % 3) * 0.9,
  w: 14 - (i % 4) * 2.5,
  h: 2 + (i % 2) * 0.7,
  c: i % 3 === 0 ? "#e8fbff" : i % 3 === 1 ? "#8fe9ff" : "#cdefff",
  o: 0.42 + (i % 3) * 0.16,
}));

/* Bow spray droplets. */
const SPRAY_DOTS = [
  { x: 296, y: 100.4, s: 2.6 },
  { x: 301, y: 96.2, s: 2 },
  { x: 290.6, y: 97.6, s: 2.2 },
];

function delay(seconds: number): CSSProperties {
  return { animationDelay: `${seconds.toFixed(2)}s` };
}

/* Chunky pixel cloud shape shared by every smoke puff. */
function PuffShapes(): JSX.Element {
  return (
    <>
      <rect x="-6" y="-4" width="12" height="8" fill="#c9d3f2" />
      <rect x="-11" y="-1" width="6" height="5" fill="#c9d3f2" />
      <rect x="4" y="-6" width="8" height="6" fill="#c9d3f2" />
      <rect x="-2" y="-7" width="8" height="5" fill="#e6ecff" />
      <rect x="-8" y="1.4" width="12" height="2.6" fill="#9aa6d0" />
    </>
  );
}

export function NewYearFerry({ className }: NewYearFerryProps): JSX.Element {
  const rootClassName = [styles.ferry, className ?? ""].filter(Boolean).join(" ");

  return (
    <g className={rootClassName} shapeRendering="crispEdges">
      <defs>
        <clipPath id="ny-ferry-hull-clip">
          <path d={HULL_PATH} />
        </clipPath>
        <clipPath id="ny-ferry-led-clip">
          <rect x="44" y="64" width="192" height="15" />
        </clipPath>
        {/* Repeating LED ink gradient: period matches the ticker scroll. */}
        <linearGradient
          id="ny-ferry-led-ink"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="0"
          x2={TICKER_PERIOD}
          y2="0"
          spreadMethod="repeat"
        >
          <stop offset="0" stopColor="#ffd23f" />
          <stop offset="0.24" stopColor="#ffb21f" />
          <stop offset="0.38" stopColor="#3fe8ff" />
          <stop offset="0.52" stopColor="#5fd8ff" />
          <stop offset="0.66" stopColor="#ff5ecf" />
          <stop offset="0.8" stopColor="#ff8ae0" />
          <stop offset="1" stopColor="#ffd23f" />
        </linearGradient>
        {/* LED matrix grid + scanlines laid over the lit pixels. */}
        <pattern id="ny-ferry-led-scan" width="4" height="3" patternUnits="userSpaceOnUse">
          <rect x="0" y="2" width="4" height="1" fill="#020710" fillOpacity="0.42" />
          <rect x="3" y="0" width="1" height="3" fill="#020710" fillOpacity="0.2" />
        </pattern>
        <linearGradient id="ny-ferry-led-sheen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.16" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.03" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <filter id="ny-ferry-led-glow" x="-2%" y="-80%" width="104%" height="260%">
          <feGaussianBlur stdDeviation="1.2" result="glow" />
          <feMerge>
            <feMergeNode in="glow" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <g className={styles.cross}>
        <g transform={`translate(0 ${BASE_Y})`}>
          {/* ================= Water behind: shadow + reflection ========== */}
          <g className={styles.reflect}>
            <rect x="12" y="109" width="276" height="5" fill="#030514" opacity="0.5" />
            <rect x="30" y="114" width="244" height="4" fill="#030514" opacity="0.36" />
            <rect x="60" y="118" width="184" height="3.4" fill="#030514" opacity="0.26" />
            {REFLECT_BARS.map((bar, i) => (
              <rect
                key={`ny-ferry-reflect-${i}`}
                x={bar.x}
                y={bar.y}
                width={bar.w}
                height={bar.h}
                fill={bar.c}
                opacity={bar.o}
              />
            ))}
          </g>

          {/* Trailing wake behind the stern */}
          <g>
            {WAKE_BLOCKS.map((blk, i) => (
              <rect
                key={`ny-ferry-wake-${i}`}
                className={i % 2 === 0 ? styles.wakeBit : undefined}
                style={i % 2 === 0 ? delay(-i * 0.23) : undefined}
                x={blk.x}
                y={blk.y}
                width={blk.w}
                height={blk.h}
                fill={blk.c}
                opacity={blk.o}
              />
            ))}
          </g>

          {/* ====================== The ferry ============================== */}
          <g className={styles.bob}>
            {/* ---------------------- Funnel smoke ------------------------- */}
            <g>
              {SMOKE_STACKS.map((stack, stackIndex) =>
                Array.from({ length: PUFF_COUNT }, (_, i) => (
                  <g
                    key={`ny-ferry-smoke-${stackIndex}-${i}`}
                    transform={`translate(${stack.x} ${stack.y})`}
                  >
                    <g
                      className={styles.puff}
                      style={delay(-(i * PUFF_SPACING + stack.phase))}
                    >
                      <PuffShapes />
                    </g>
                  </g>
                ))
              )}
            </g>

            {/* ---------------------------- Hull --------------------------- */}
            <g>
              {/* dark waterline skirt (submerged, hides any bob gap) */}
              <rect x="24" y="107" width="238" height="6.4" fill="#060b22" />
              <path d={HULL_PATH} fill="#111c4e" />
              <g clipPath="url(#ny-ferry-hull-clip)">
                {/* upper navy band */}
                <rect x="0" y="86" width="300" height="4.4" fill="#1d2f76" />
                <rect x="6" y="87" width="286" height="1.3" fill="#3a55ab" opacity="0.85" />
                {/* cream band with shade lines */}
                <rect x="0" y="90" width="300" height="11" fill="#f2e5c2" />
                <rect x="0" y="90" width="300" height="1.4" fill="#fff8e6" opacity="0.75" />
                <rect x="0" y="99.4" width="300" height="1.6" fill="#cdb587" />
                {/* coral stripe */}
                <rect x="0" y="101" width="300" height="3.2" fill="#e2573c" />
                <rect x="0" y="101" width="300" height="1" fill="#ff8162" />
                <rect x="0" y="103.2" width="300" height="1" fill="#a83a28" />
                {/* deep navy lower hull */}
                <rect x="0" y="104.2" width="300" height="10" fill="#0b1236" />
                <rect x="0" y="106.4" width="300" height="1.2" fill="#1d2f76" opacity="0.5" />
                {/* shadow under the bow flare */}
                <rect x="248" y="84" width="48" height="3" fill="#060b22" opacity="0.5" />
                {/* brass bow stem */}
                <rect x="285.6" y="86" width="9" height="16" fill="#caa043" />
                <rect x="285.6" y="86" width="2.6" height="16" fill="#ffe08a" />
                <rect x="291" y="86" width="3.6" height="16" fill="#9c6a22" />
              </g>

              {/* deck ink edges on the exposed ends (middle hidden by cabins) */}
              <rect x="8" y="84.4" width="24" height="1.8" fill="#050a1c" />
              <rect x="250" y="80.4" width="16" height="1.8" fill="#050a1c" />
              <rect x="264" y="76.4" width="14" height="1.8" fill="#050a1c" />
              <rect x="278" y="82.4" width="10" height="1.8" fill="#050a1c" />

              {/* portholes */}
              {PORTHOLE_XS.map((cx) => (
                <g key={`ny-ferry-porthole-${cx}`}>
                  <rect x={cx - 4.5} y="91" width="9" height="9" fill="#0c1438" />
                  <rect x={cx - 3.2} y="92.4" width="6.4" height="6.2" fill="#ffcf62" />
                  <rect x={cx - 3.2} y="92.4" width="3.2" height="3.1" fill="#fff3b8" />
                  <rect x={cx + 1} y="96" width="2.2" height="2.2" fill="#f0a43a" />
                </g>
              ))}

              {/* hull rivets */}
              {RIVET_XS.map((rx) => (
                <rect key={`ny-ferry-rivet-${rx}`} x={rx} y="94.6" width="2" height="2" fill="#bda274" />
              ))}

              {/* life ring on the bow side */}
              <g transform="translate(254 95.5)">
                <circle r="8" fill="#0a1028" />
                <circle r="7" fill="#f3e6c4" />
                <circle
                  r="7"
                  fill="none"
                  stroke="#e2573c"
                  strokeWidth="3.2"
                  strokeDasharray="5.6 5.4"
                />
                <circle r="2.9" fill="#111c4e" />
              </g>

              {/* smaller life ring on the stern side */}
              <g transform="translate(22 95.5)">
                <circle r="6" fill="#0a1028" />
                <circle r="5" fill="#f3e6c4" />
                <circle
                  r="5"
                  fill="none"
                  stroke="#e2573c"
                  strokeWidth="2.4"
                  strokeDasharray="4 3.85"
                />
                <circle r="1.9" fill="#111c4e" />
              </g>

              {/* brass anchor on the bow */}
              <g fill="#e0aa48">
                <rect x="271" y="86" width="2" height="6.6" fill="#caa043" />
                <rect x="269.4" y="91.6" width="5.2" height="5" />
                <rect x="271.2" y="93.2" width="1.8" height="1.8" fill="#f2e5c2" />
                <rect x="271" y="96.6" width="2" height="9.4" />
                <rect x="266.4" y="99" width="11.2" height="1.8" />
                <rect x="264.6" y="102.4" width="14.8" height="2" />
                <rect x="264.6" y="100.2" width="2.2" height="4.2" />
                <rect x="277.2" y="100.2" width="2.2" height="4.2" />
                <rect x="266.4" y="99" width="11.2" height="0.7" fill="#ffe08a" />
                <rect x="264.6" y="102.4" width="14.8" height="0.7" fill="#ffe08a" />
              </g>
            </g>

            {/* ---------------- Stern deck: raft canister + railing -------- */}
            <g>
              <rect x="13" y="76" width="7" height="10" fill="#f3e6c4" />
              <rect x="13" y="76" width="7" height="1.8" fill="#fff8e6" />
              <rect x="13" y="79.6" width="7" height="2" fill="#e2573c" />
              <rect x="19" y="78" width="1.4" height="8" fill="#cdb587" />
              <g fill="#e6ecf9">
                <rect x="9" y="74" width="25" height="2" />
                <rect x="9" y="79.6" width="24" height="1.4" opacity="0.72" />
                <rect x="11" y="74" width="2" height="12" />
                <rect x="20" y="74" width="2" height="12" />
                <rect x="30" y="74" width="2" height="12" fill="#b9c4e2" />
              </g>
            </g>

            {/* ---------------- Bow railing + jackstaff pennant ------------ */}
            <g>
              <g fill="#e6ecf9">
                {/* lower foredeck rail */}
                <rect x="250" y="72" width="11" height="1.9" />
                <rect x="250" y="77" width="10.9" height="1.4" opacity="0.7" />
                <rect x="250" y="72" width="1.9" height="10.4" />
                <rect x="258" y="72" width="1.9" height="10.4" />
                {/* raised bow rail */}
                <rect x="264" y="68" width="12" height="1.9" />
                <rect x="264" y="73" width="11.9" height="1.4" opacity="0.7" />
                <rect x="264" y="68" width="1.9" height="10.4" />
                <rect x="272.5" y="68" width="1.9" height="10.4" />
              </g>
              {/* jackstaff + pennant */}
              <rect x="280.6" y="58" width="2.6" height="26" fill="#caa043" />
              <rect x="280.6" y="58" width="1.1" height="26" fill="#ffe08a" />
              <circle cx="281.9" cy="57" r="1.9" fill="#ffe08a" />
              <g className={styles.pennant}>
                <path d="M280.4 58 L262 64 L280.4 70 Z" fill="#e2573c" />
                <path d="M280.4 58 L262 64 L280.4 64 Z" fill="#ff8162" />
              </g>
            </g>

            {/* ------------- Lower cabin + LED ticker board --------------- */}
            <g>
              {/* cabin wall */}
              <rect x="32" y="58" width="216" height="28" fill="#f6e9c8" />
              <rect x="32" y="58" width="3.4" height="28" fill="#fff4d8" />
              <rect x="244.6" y="58" width="3.4" height="28" fill="#d6c096" />
              {/* teal skirt */}
              <rect x="32" y="81" width="216" height="5" fill="#137e77" />
              <rect x="32" y="81" width="216" height="1.4" fill="#3ec9ba" />
              <rect x="32" y="83.4" width="216" height="1" fill="#e0aa48" opacity="0.9" />
              <rect x="32" y="84.8" width="216" height="1.2" fill="#0b5a56" />
              {/* main roof overhang */}
              <rect x="24" y="54" width="230" height="4.2" fill="#182559" />
              <rect x="24" y="54" width="230" height="1.6" fill="#32499c" />
              <rect x="24" y="57.2" width="230" height="1" fill="#0b1236" />
              <rect x="24" y="54" width="4" height="4.2" fill="#e0aa48" />
              <rect x="250" y="54" width="4" height="4.2" fill="#e0aa48" />
              <rect x="30" y="58" width="3" height="3" fill="#0d1638" />
              <rect x="243" y="58" width="3" height="3" fill="#0d1638" />

              {/* marquee bulbs hanging off the awning */}
              <rect x="32" y="56.4" width="214" height="1.3" fill="#0b1236" />
              {BULB_XS.map((x, i) => {
                const color = BULB_COLORS[i % BULB_COLORS.length];
                return (
                  <g key={`ny-ferry-bulb-${i}`} className={styles.bulb} style={delay(-i * 0.31)}>
                    <rect x={x - 4} y="56" width="8" height="8" fill={color} opacity="0.16" />
                    <rect x={x - 2} y="58" width="4" height="4" fill={color} />
                    <rect x={x - 1.4} y="58.6" width="1.6" height="1.4" fill="#fffdf0" opacity="0.85" />
                  </g>
                );
              })}

              {/* board mounting brackets */}
              <rect x="35" y="67.6" width="5" height="8" fill="#e2573c" />
              <rect x="35" y="67.6" width="5" height="1.6" fill="#ff8162" />
              <rect x="240" y="67.6" width="5" height="8" fill="#e2573c" />
              <rect x="240" y="67.6" width="5" height="1.6" fill="#ff8162" />

              {/* brass board frame */}
              <rect x="40" y="62" width="200" height="19" fill="#c8922f" />
              <rect x="40" y="62" width="200" height="1.8" fill="#ffe08a" />
              <rect x="40" y="62" width="1.8" height="19" fill="#e8b957" />
              <rect x="40" y="79.4" width="200" height="1.6" fill="#8a5c1e" />
              <rect x="238.2" y="62" width="1.8" height="19" fill="#a06d24" />
              <rect x="42.5" y="63.5" width="195" height="16" fill="#0a1420" />
              <rect x="44" y="64" width="192" height="15" fill="#04101a" />
              {/* dim unlit LED matrix under the text */}
              <rect x="44" y="64" width="192" height="15" fill="url(#ny-ferry-led-scan)" opacity="0.4" />

              {/* scrolling LED ticker */}
              <g clipPath="url(#ny-ferry-led-clip)">
                <g className={styles.tickerTrack}>
                  <text
                    x="44"
                    y="75.4"
                    textLength={TICKER_LENGTH}
                    lengthAdjust="spacing"
                    xmlSpace="preserve"
                    shapeRendering="auto"
                    className={styles.tickerText}
                    fill="url(#ny-ferry-led-ink)"
                    filter="url(#ny-ferry-led-glow)"
                  >
                    {TICKER_TEXT}
                  </text>
                </g>
                {/* matrix grid over the lit text */}
                <rect x="44" y="64" width="192" height="15" fill="url(#ny-ferry-led-scan)" />
                {/* glass sheen + top/bottom shade */}
                <path d="M44 64 H88 L66 79 H44 Z" fill="url(#ny-ferry-led-sheen)" />
                <rect x="44" y="64" width="192" height="1.4" fill="#020710" opacity="0.6" />
                <rect x="44" y="77.8" width="192" height="1.2" fill="#020710" opacity="0.45" />
              </g>
              {/* frame rivets */}
              <rect x="41.6" y="63.2" width="2" height="2" fill="#fff3c4" />
              <rect x="236.4" y="63.2" width="2" height="2" fill="#fff3c4" />
              <rect x="41.6" y="77.8" width="2" height="2" fill="#ffe08a" opacity="0.7" />
              <rect x="236.4" y="77.8" width="2" height="2" fill="#ffe08a" opacity="0.7" />
            </g>

            {/* ------------------- Upper cabin (promenade) ---------------- */}
            <g>
              {/* roof railing */}
              <g fill="#e6ecf9">
                <rect x="53" y="19" width="148" height="1.9" />
                <rect x="53" y="23.4" width="148" height="1.3" opacity="0.7" />
                {ROOF_RAIL_POSTS.map((x) => (
                  <rect key={`ny-ferry-rail-${x}`} x={x} y="19" width="1.9" height="9.2" />
                ))}
              </g>
              {/* cabin wall */}
              <rect x="58" y="32" width="138" height="22" fill="#f7ecd2" />
              <rect x="58" y="32" width="138" height="2.2" fill="#cfb98f" />
              <rect x="58" y="32" width="3.4" height="22" fill="#fff6dc" />
              <rect x="193" y="32" width="3" height="22" fill="#d8c298" />
              {/* teal base band */}
              <rect x="58" y="49.2" width="138" height="4.8" fill="#137e77" />
              <rect x="58" y="49.2" width="138" height="1.3" fill="#3ec9ba" />
              <rect x="58" y="52.4" width="138" height="1" fill="#e0aa48" opacity="0.85" />
              <rect x="58" y="53.2" width="138" height="0.8" fill="#0b5a56" />
              {/* glowing cabin windows */}
              {UPPER_WINDOWS.map((w, i) => {
                const { glass, highlight } = WINDOW_GLASS[w.tone];
                return (
                  <g key={`ny-ferry-uwin-${i}`} className={styles.window} style={delay(-i * 0.9)}>
                    <rect x={w.x - 1.6} y="35.4" width="17.2" height="13.4" fill="#16204a" />
                    <rect x={w.x} y="37" width="14" height="10.2" fill={glass} />
                    <rect x={w.x} y="37" width="14" height="1.6" fill="#c2503a" opacity="0.65" />
                    <rect x={w.x + 1} y="39.4" width="4" height="2.6" fill={highlight} opacity="0.6" />
                    <rect x={w.x + 6.2} y="37" width="1.4" height="10.2" fill="#16204a" opacity="0.85" />
                    <rect x={w.x - 1.6} y="48.2" width="17.2" height="1.6" fill="#e0aa48" opacity="0.85" />
                  </g>
                );
              })}
              {/* upper roof */}
              <rect x="52" y="28" width="150" height="4.4" fill="#182559" />
              <rect x="52" y="28" width="150" height="1.7" fill="#32499c" />
              <rect x="52" y="31.6" width="150" height="1" fill="#0b1236" />
              <rect x="52" y="28" width="3.6" height="4.4" fill="#e0aa48" />
              <rect x="198.4" y="28" width="3.6" height="4.4" fill="#e0aa48" />
              {/* little brass vent + hanging life ring */}
              <rect x="140" y="24.6" width="8" height="3.6" fill="#e0aa48" />
              <rect x="140" y="24.6" width="8" height="1.2" fill="#ffe08a" />
              <rect x="142" y="23.2" width="4" height="1.6" fill="#caa043" />
              <g transform="translate(158 24.6)">
                <circle r="6" fill="#0a1028" />
                <circle r="5.1" fill="#f3e6c4" />
                <circle
                  r="5.1"
                  fill="none"
                  stroke="#e2573c"
                  strokeWidth="2.6"
                  strokeDasharray="4 4.02"
                />
                <circle r="2" fill="#0b0d28" />
              </g>
            </g>

            {/* ------------------------- Funnels -------------------------- */}
            <g>
              {/* funnel 1 */}
              <rect x="70" y="28" width="32" height="3.4" fill="#0d1638" />
              <rect x="76" y="9" width="20" height="21" fill="#e2573c" />
              <rect x="78" y="12" width="3.4" height="17" fill="#ff8162" />
              <rect x="92" y="12" width="4" height="17" fill="#b0402c" />
              <rect x="76" y="20.4" width="20" height="5.4" fill="#f3e6c4" />
              <rect x="76" y="20.4" width="20" height="1.3" fill="#fff8e6" />
              <rect x="76" y="24.6" width="20" height="1.4" fill="#e0aa48" />
              <rect x="73" y="5" width="26" height="4.6" fill="#131b3e" />
              <rect x="73" y="5" width="26" height="1.6" fill="#33469a" />
              <rect x="73" y="9.6" width="26" height="2.2" fill="#e0aa48" />
              <rect x="73" y="9.6" width="26" height="0.8" fill="#ffe08a" />
              <rect x="76" y="11.8" width="20" height="1" fill="#0b1236" opacity="0.45" />

              {/* funnel 2 */}
              <rect x="106" y="28" width="32" height="3.4" fill="#0d1638" />
              <rect x="112" y="9" width="20" height="21" fill="#e2573c" />
              <rect x="114" y="12" width="3.4" height="17" fill="#ff8162" />
              <rect x="128" y="12" width="4" height="17" fill="#b0402c" />
              <rect x="112" y="20.4" width="20" height="5.4" fill="#f3e6c4" />
              <rect x="112" y="20.4" width="20" height="1.3" fill="#fff8e6" />
              <rect x="112" y="24.6" width="20" height="1.4" fill="#e0aa48" />
              <rect x="109" y="5" width="26" height="4.6" fill="#131b3e" />
              <rect x="109" y="5" width="26" height="1.6" fill="#33469a" />
              <rect x="109" y="9.6" width="26" height="2.2" fill="#e0aa48" />
              <rect x="109" y="9.6" width="26" height="0.8" fill="#ffe08a" />
              <rect x="112" y="11.8" width="20" height="1" fill="#0b1236" opacity="0.45" />

              {/* brass steam whistle on funnel 2 */}
              <rect x="134" y="12" width="3" height="13" fill="#caa043" />
              <rect x="134" y="12" width="1.1" height="13" fill="#ffe08a" />
              <rect x="132.6" y="10.4" width="5.8" height="2.4" fill="#e0aa48" />
            </g>

            {/* ----------------------- Pilothouse ------------------------- */}
            <g>
              {/* coral wall */}
              <rect x="206" y="35" width="46" height="19.2" fill="#e2573c" />
              <rect x="206" y="35" width="3.4" height="19.2" fill="#f0755a" />
              <rect x="244" y="35" width="8" height="19.2" fill="#b0402c" />
              <rect x="206" y="51.6" width="46" height="2.6" fill="#f3e6c4" />
              <rect x="206" y="51.6" width="46" height="0.9" fill="#fff8e6" />
              <rect x="206" y="52.8" width="46" height="1.4" fill="#8c3022" opacity="0.7" />

              {/* wheelhouse windows */}
              <g className={styles.window} style={delay(-1.4)}>
                <rect x="209.4" y="38.4" width="17.2" height="12" fill="#16204a" />
                <rect x="211" y="40" width="14" height="9" fill="#ffd36b" />
                <rect x="212" y="41" width="4" height="2.6" fill="#fff6cc" opacity="0.65" />
                <rect x="217.4" y="40" width="1.2" height="9" fill="#16204a" opacity="0.8" />
              </g>
              <g className={styles.window} style={delay(-2.7)}>
                <rect x="229.4" y="38.4" width="17.2" height="12" fill="#16204a" />
                <rect x="231" y="40" width="14" height="9" fill="#ffc65a" />
                <rect x="232" y="41" width="4" height="2.6" fill="#fff6cc" opacity="0.6" />
                {/* captain silhouette at the wheel */}
                <rect x="237.4" y="42.4" width="4" height="4" fill="#1c2650" />
                <rect x="235.4" y="45.4" width="8" height="3.6" fill="#1c2650" />
                <rect x="238.4" y="41.4" width="4.6" height="1.4" fill="#1c2650" />
              </g>
              {/* narrow window facing the bow */}
              <rect x="247.2" y="39" width="4.2" height="11.4" fill="#16204a" />
              <rect x="248" y="40.4" width="2.6" height="9" fill="#a8ecff" />

              {/* roof cap */}
              <rect x="200" y="31" width="58" height="4.4" fill="#182559" />
              <rect x="200" y="31" width="58" height="1.7" fill="#32499c" />
              <rect x="200" y="34.6" width="58" height="1.1" fill="#e0aa48" />
              <rect x="200" y="31" width="3.6" height="4.4" fill="#e0aa48" />
              <rect x="254.4" y="31" width="3.6" height="4.4" fill="#e0aa48" />

              {/* mast + yards */}
              <rect x="226.2" y="4" width="3" height="27" fill="#16204a" />
              <rect x="226.2" y="4" width="1.1" height="27" fill="#3a4f9e" />
              <rect x="215" y="16.4" width="26" height="1.8" fill="#16204a" />
              <rect x="215" y="16.4" width="26" height="0.7" fill="#3a4f9e" />
              <rect x="221" y="22.4" width="14" height="1.4" fill="#16204a" />

              {/* spinning radar bar */}
              <g transform="translate(227.7 13.4)">
                <g className={styles.radar}>
                  <rect x="-7" y="-1.2" width="14" height="2.4" fill="#16204a" />
                  <rect x="0.6" y="-1.2" width="6.4" height="2.4" fill="#8fe9ff" />
                </g>
              </g>

              {/* mast beacon */}
              <rect x="225" y="0" width="5.4" height="4.4" fill="#5b1d24" />
              <g className={styles.beacon}>
                <rect x="222" y="-2.4" width="11.4" height="9" fill="#ff6b6b" opacity="0.22" />
                <rect x="225.4" y="0.4" width="4.6" height="3.6" fill="#ff5a5a" />
                <rect x="226.4" y="1" width="2" height="1.8" fill="#ffd0c4" />
              </g>

              {/* mast flag streaming aft */}
              <g className={styles.flag}>
                <path d="M226 4 H206 L198 8.4 L206 12 H226 Z" fill="#e2573c" />
                <path d="M226 4 H206 L202 6.2 H226 Z" fill="#ff8162" />
                <path d="M226 8.4 H198 L206 12 H226 Z" fill="#f0b34c" />
                <rect x="216.6" y="6.6" width="2.6" height="2.4" fill="#fff3c4" />
              </g>
            </g>
          </g>

          {/* ============ Water in front: foam line, bow wave, spray ======= */}
          <g>
            {FOAM_DASHES.map((d, i) => (
              <rect
                key={`ny-ferry-foam-${i}`}
                x={d.x}
                y={d.y}
                width={d.w}
                height={d.h}
                fill={d.c}
                opacity={d.o}
              />
            ))}
            <g className={styles.bowWave}>
              <rect x="284" y="105.6" width="9" height="3" fill="#e8fbff" />
              <rect x="290" y="108" width="9" height="3.6" fill="#cdefff" />
              <rect x="280" y="110.4" width="17" height="2.6" fill="#8fe9ff" opacity="0.8" />
              <rect x="295" y="104.4" width="5" height="2.6" fill="#f4feff" opacity="0.9" />
              <rect x="300" y="108.6" width="4" height="2.4" fill="#cdefff" opacity="0.7" />
            </g>
            {SPRAY_DOTS.map((dot, i) => (
              <g key={`ny-ferry-spray-${i}`} transform={`translate(${dot.x} ${dot.y})`}>
                <g className={styles.spray} style={delay(-i * 0.33)}>
                  <rect
                    x={-dot.s / 2}
                    y={-dot.s / 2}
                    width={dot.s}
                    height={dot.s}
                    fill="#f4feff"
                  />
                </g>
              </g>
            ))}
          </g>
        </g>
      </g>
    </g>
  );
}
