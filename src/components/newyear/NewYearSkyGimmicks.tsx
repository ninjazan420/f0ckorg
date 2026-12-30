import type { CSSProperties, JSX } from "react";
import styles from "./NewYearSkyGimmicks.module.css";

export interface NewYearSkyGimmicksProps {
  className?: string;
}

/* -------------------------------------------------------------------------
 * Sky gimmicks for the New Year scene: five hot-air balloons at different
 * depths, two occasional shooting stars, a slow satellite and a handful of
 * blocky pixel sparkles.
 *
 * Renders a plain SVG <g> that lives inside the scene's `0 0 1440 900` viewBox
 * (above the skyline). The central greeting area (roughly x 480-960,
 * y 250-560) is left untouched: the balloons sit in the corners and along the
 * top edge. Pure markup + CSS module animations - no state, no effects, no
 * external assets. Every SVG id is prefixed `ny-sky-`.
 * ---------------------------------------------------------------------- */

/** Teardrop balloon envelope in local coordinates: crown at (0,-76), widest
 *  (±60) around y=-8, throat (±20) at y=62. Shared silhouette, clip and shade. */
const ENVELOPE_D = [
  "M0 -76",
  "C33 -76 60 -46 60 -8",
  "C60 20 44 40 26 52",
  "C22 55 20 58 20 62",
  "H-20",
  "C-20 58 -22 55 -26 52",
  "C-44 40 -60 20 -60 -8",
  "C-60 -46 -33 -76 0 -76",
  "Z",
].join(" ");

interface BalloonPalette {
  /** Outer gores along the silhouette. */
  base: string;
  /** Second gore band. */
  stripeA: string;
  /** Third gore band. */
  stripeB: string;
  /** Centre gore. */
  stripeC: string;
  /** Load-frame skirt at the throat. */
  neck: string;
}

const PALETTES = {
  amber: {
    base: "#f39a36",
    stripeA: "#ff7466",
    stripeB: "#ffd98a",
    stripeC: "#ff6b9d",
    neck: "#a7541f",
  },
  lagoon: {
    base: "#6a55ec",
    stripeA: "#23c4d6",
    stripeB: "#8fefff",
    stripeC: "#c4b5fd",
    neck: "#3b2c9c",
  },
  dusk: {
    base: "#ffe8c6",
    stripeA: "#ee4a96",
    stripeB: "#fff3dd",
    stripeC: "#f472b6",
    neck: "#9c3f74",
  },
} as const satisfies Record<string, BalloonPalette>;

type PaletteKey = keyof typeof PALETTES;

interface BalloonSpec {
  x: number;
  y: number;
  scale: number;
  palette: PaletteKey;
  opacity: number;
  /** Float cycle length and negative delay so each balloon bobs out of phase. */
  duration: string;
  delay: string;
  /** Bob amplitude, lateral drift and tilt in local units (scaled by `scale`). */
  bob: string;
  drift: string;
  tilt: string;
  /** Burner flicker offset. */
  burnerDelay: string;
  /** "lite" drops fine detailing for the distant balloons. */
  detail: "full" | "lite";
  pennant?: boolean;
  heart?: boolean;
}

/** Painter's order: distant balloons first, the foreground one last. */
const BALLOONS: readonly BalloonSpec[] = [
  {
    // tiny far balloon near top centre (also visible in narrow mobile crops)
    x: 704,
    y: 112,
    scale: 0.34,
    palette: "lagoon",
    opacity: 0.76,
    duration: "15s",
    delay: "-8.4s",
    bob: "10px",
    drift: "5px",
    tilt: "2deg",
    burnerDelay: "-1.7s",
    detail: "lite",
  },
  {
    // tiny far balloon, top-left of centre
    x: 396,
    y: 104,
    scale: 0.32,
    palette: "amber",
    opacity: 0.78,
    duration: "16s",
    delay: "-6.2s",
    bob: "11px",
    drift: "5px",
    tilt: "2.2deg",
    burnerDelay: "-0.9s",
    detail: "lite",
  },
  {
    // small far balloon, right edge
    x: 1362,
    y: 378,
    scale: 0.46,
    palette: "dusk",
    opacity: 0.9,
    duration: "14s",
    delay: "-3.4s",
    bob: "10px",
    drift: "4.5px",
    tilt: "1.8deg",
    burnerDelay: "-1.3s",
    detail: "lite",
  },
  {
    // medium balloon, upper right (just left of the moon)
    x: 1186,
    y: 148,
    scale: 0.7,
    palette: "lagoon",
    opacity: 0.97,
    duration: "12s",
    delay: "-1.6s",
    bob: "9px",
    drift: "4px",
    tilt: "1.6deg",
    burnerDelay: "-0.5s",
    detail: "full",
  },
  {
    // foreground balloon, top left, with a 16-bit heart and a pennant
    x: 154,
    y: 184,
    scale: 0.95,
    palette: "amber",
    opacity: 1,
    duration: "10s",
    delay: "-2.3s",
    bob: "8.5px",
    drift: "3.6px",
    tilt: "1.4deg",
    burnerDelay: "-0.2s",
    detail: "full",
    pennant: true,
    heart: true,
  },
];

/** Inline style that also carries CSS custom properties. */
type SkyStyle = CSSProperties & Record<`--${string}`, string>;

/** Turns a small "1"/"0" bitmap into a single compact path of square pixels
 *  (one rect per run of pixels, so even ornaments stay DOM-light). */
function pixelArtPath(
  rows: readonly string[],
  cell: number,
  gap: number,
  originX: number,
  originY: number,
): string {
  const round = (value: number) => Math.round(value * 100) / 100;
  const parts: string[] = [];

  rows.forEach((row, rowIndex) => {
    let column = 0;
    while (column < row.length) {
      if (row[column] !== "1") {
        column += 1;
        continue;
      }
      let end = column;
      while (end < row.length && row[end] === "1") end += 1;

      const x = round(originX + column * cell);
      const y = round(originY + rowIndex * cell);
      const width = round((end - column) * cell - gap);
      const height = round(cell - gap);
      parts.push(`M${x} ${y}h${width}v${height}h${-width}Z`);
      column = end;
    }
  });

  return parts.join("");
}

/** Negative gap for solid pixel silhouettes: neighbouring blocks overlap by a
 *  hair so no seams show between rows at small scales. */
const PIXEL_OVERLAP = -0.12;

/* Pixel heart emblem painted on the foreground balloon (9 x 8 blocks). */
const HEART_COLUMNS = 9;
const HEART_ROWS_COUNT = 8;
const HEART_CELL = 4.4;
const HEART_ORIGIN_X = -(HEART_COLUMNS * HEART_CELL) / 2;
const HEART_ORIGIN_Y = -(HEART_ROWS_COUNT * HEART_CELL) / 2;
const HEART_ROWS = [
  "011000110",
  "111000111",
  "111111111",
  "111111111",
  "011111110",
  "001111100",
  "000111000",
  "000010000",
] as const;
const PIXEL_HEART_D = pixelArtPath(
  HEART_ROWS,
  HEART_CELL,
  PIXEL_OVERLAP,
  HEART_ORIGIN_X,
  HEART_ORIGIN_Y,
);

/* Blocky four-point sparkle (5 x 5 blocks), centred on its origin. */
const SPARKLE_CELL = 3;
const SPARKLE_ORIGIN = -(5 * SPARKLE_CELL) / 2;
const SPARKLE_ROWS = ["00100", "01110", "11111", "01110", "00100"] as const;
const PIXEL_SPARKLE_D = pixelArtPath(
  SPARKLE_ROWS,
  SPARKLE_CELL,
  PIXEL_OVERLAP,
  SPARKLE_ORIGIN,
  SPARKLE_ORIGIN,
);

interface SparkleSpec {
  x: number;
  y: number;
  scale: number;
  color: string;
  duration: string;
  delay: string;
}

const SPARKLES: readonly SparkleSpec[] = [
  { x: 252, y: 96, scale: 1.05, color: "#ffe9b8", duration: "5.6s", delay: "-0.6s" },
  { x: 612, y: 58, scale: 0.8, color: "#d9f6ff", duration: "6.4s", delay: "-2.3s" },
  { x: 1092, y: 76, scale: 0.9, color: "#fff4d6", duration: "5.1s", delay: "-3.4s" },
  { x: 1362, y: 292, scale: 0.82, color: "#f6d9ff", duration: "6.9s", delay: "-1.3s" },
];

interface MeteorSpec {
  x: number;
  y: number;
  angle: number;
  /** Travel distance along the meteor's local +x axis (SVG units). */
  distance: number;
  duration: string;
  delay: string;
}

const METEORS: readonly MeteorSpec[] = [
  // top-left → right, crossing the upper sky above the greeting
  { x: 430, y: 24, angle: 16, distance: 380, duration: "17s", delay: "3.6s" },
  // top-right → left, grazing just above the moon
  { x: 1380, y: 34, angle: 166, distance: 420, duration: "21s", delay: "11.4s" },
];

function Balloon({ spec }: { spec: BalloonSpec }): JSX.Element {
  const palette = PALETTES[spec.palette];
  const detailed = spec.detail === "full";

  const floatStyle: SkyStyle = {
    animationDuration: spec.duration,
    animationDelay: spec.delay,
    "--ny-bob": spec.bob,
    "--ny-drift": spec.drift,
    "--ny-tilt": spec.tilt,
  };
  const burnerStyle: SkyStyle = { animationDelay: spec.burnerDelay };

  return (
    <g
      transform={`translate(${spec.x} ${spec.y}) scale(${spec.scale})`}
      opacity={spec.opacity}
    >
      <g className={styles.float} style={floatStyle}>
        {/* striped / paneled envelope, clipped to the silhouette */}
        <g clipPath="url(#ny-sky-envClip)">
          <path d={ENVELOPE_D} fill={palette.base} />
          <ellipse cx="0" cy="-7" rx="46" ry="69" fill={palette.stripeA} />
          <ellipse cx="0" cy="-7" rx="30" ry="69" fill={palette.stripeB} />
          <ellipse cx="0" cy="-7" rx="13" ry="69" fill={palette.stripeC} />
          {detailed && (
            <g fill="none" stroke="#1c0f3f" strokeOpacity="0.2" strokeWidth="0.9">
              <ellipse cx="0" cy="-7" rx="46" ry="69" />
              <ellipse cx="0" cy="-7" rx="30" ry="69" />
              <ellipse cx="0" cy="-7" rx="13" ry="69" />
            </g>
          )}
        </g>

        {/* form shading, warm city underglow, rim light */}
        <path d={ENVELOPE_D} fill="url(#ny-sky-envShade)" />
        <path d={ENVELOPE_D} fill="url(#ny-sky-envUnder)" />
        <path
          d={ENVELOPE_D}
          fill="none"
          stroke="url(#ny-sky-envStroke)"
          strokeWidth="1.4"
        />
        {detailed && (
          <path
            d="M13.5 -73.4 C36 -68 56.6 -44 57.8 -12"
            fill="none"
            stroke="#fffbe9"
            strokeOpacity="0.45"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        )}

        {/* 16-bit heart emblem */}
        {spec.heart && <path d={PIXEL_HEART_D} fill="#fff7e3" />}

        {/* load frame with a dark throat */}
        <path d="M-21 55.5 H21 L18.6 64 H-18.6 Z" fill={palette.neck} />
        <path
          d="M-20.2 57 H20.2"
          fill="none"
          stroke="#fff3d4"
          strokeOpacity="0.34"
          strokeWidth="1"
        />
        <ellipse cx="0" cy="64" rx="12" ry="3" fill="#190e30" />

        {/* rigging */}
        <g
          fill="none"
          stroke="#ffe2a8"
          strokeOpacity="0.52"
          strokeWidth="1.1"
          strokeLinecap="round"
        >
          <path d="M-19 63 Q-22.5 82 -17.4 101" />
          <path d="M19 63 Q22.5 82 17.4 101" />
          <path d="M-9.5 63 Q-10.6 82 -8.8 101" />
          <path d="M9.5 63 Q10.6 82 8.8 101" />
        </g>

        {/* warm burner halo (flickers) */}
        <g transform="translate(0 66)">
          <g className={styles.halo} style={burnerStyle}>
            <circle r="25" fill="url(#ny-sky-halo)" />
          </g>
        </g>

        {/* woven basket with sandbags */}
        {detailed && (
          <g fill="#8a5630">
            <rect x="-20" y="123.5" width="6" height="9.5" rx="2.2" />
            <rect x="14" y="123.5" width="6" height="9.5" rx="2.2" />
          </g>
        )}
        <path
          d="M-16 103 H16 L13.1 127.4 Q12.5 130 9.2 130 H-9.2 Q-12.5 130 -13.1 127.4 Z"
          fill="url(#ny-sky-basket)"
        />
        <path
          d="M-15.2 109.5 H15.2 M-14.6 115.5 H14.6 M-14 121.5 H14"
          fill="none"
          stroke="#3a2010"
          strokeOpacity="0.5"
          strokeWidth="1"
        />
        {detailed && (
          <path
            d="M-7.5 105 V127 M0 105 V127 M7.5 105 V127"
            fill="none"
            stroke="#ffd9a0"
            strokeOpacity="0.2"
            strokeWidth="1.2"
          />
        )}
        <rect
          x="-18.5"
          y="100"
          width="37"
          height="6"
          rx="2.4"
          fill="#d39455"
          stroke="#4a2a15"
          strokeWidth="0.8"
        />

        {/* burner block and tiny flame */}
        <rect x="-8" y="74" width="16" height="7.6" rx="2.4" fill="#271a4c" />
        <rect
          x="-5.6"
          y="75.4"
          width="11.2"
          height="1.7"
          rx="0.85"
          fill="#ffcf8a"
          fillOpacity="0.5"
        />
        <g transform="translate(0 75)">
          <g className={styles.flame} style={burnerStyle}>
            <path
              d="M0 -12 C4 -6.5 5.4 -2.5 0 0 C-5.4 -2.5 -4 -6.5 0 -12 Z"
              fill="url(#ny-sky-flame)"
            />
            <path
              d="M0 -8.6 C2.2 -4.6 2.9 -1.8 0 0 C-2.9 -1.8 -2.2 -4.6 0 -8.6 Z"
              fill="#fffbe6"
              fillOpacity="0.9"
            />
          </g>
        </g>

        {/* little crow's-nest pennant */}
        {spec.pennant && (
          <>
            <path
              d="M0 -74 V-101"
              fill="none"
              stroke="#ffe6bd"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <g transform="translate(0 -101)">
              <g className={styles.pennant}>
                <path d="M0 0 L26 5.5 L0 11 Z" fill="#ff6f7a" />
                <path
                  d="M0 0 L13.5 2.9 L0 5.8 Z"
                  fill="#ffe9c4"
                  fillOpacity="0.92"
                />
              </g>
            </g>
            <circle cx="0" cy="-102.5" r="2.3" fill="#ffd98a" />
          </>
        )}
      </g>
    </g>
  );
}

export function NewYearSkyGimmicks({
  className,
}: NewYearSkyGimmicksProps): JSX.Element {
  const rootClassName = className ? `${styles.root} ${className}` : styles.root;

  return (
    <g className={rootClassName}>
      <defs>
        <clipPath id="ny-sky-envClip">
          <path d={ENVELOPE_D} />
        </clipPath>

        {/* envelope form: light from the upper right, deep shade lower left */}
        <radialGradient
          id="ny-sky-envShade"
          gradientUnits="userSpaceOnUse"
          cx="26"
          cy="-34"
          r="122"
        >
          <stop offset="0" stopColor="#fff7e2" stopOpacity="0.5" />
          <stop offset="0.3" stopColor="#ffeccc" stopOpacity="0.14" />
          <stop offset="0.58" stopColor="#0b0722" stopOpacity="0" />
          <stop offset="0.86" stopColor="#0b0722" stopOpacity="0.34" />
          <stop offset="1" stopColor="#08051a" stopOpacity="0.6" />
        </radialGradient>
        <linearGradient
          id="ny-sky-envUnder"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="18"
          x2="0"
          y2="66"
        >
          <stop offset="0" stopColor="#ffb45e" stopOpacity="0" />
          <stop offset="1" stopColor="#ff9a4a" stopOpacity="0.4" />
        </linearGradient>
        <linearGradient
          id="ny-sky-envStroke"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="-76"
          x2="0"
          y2="62"
        >
          <stop offset="0" stopColor="#fff1c9" stopOpacity="0.9" />
          <stop offset="0.45" stopColor="#ffe0a8" stopOpacity="0.42" />
          <stop offset="1" stopColor="#c4b5fd" stopOpacity="0.22" />
        </linearGradient>

        <linearGradient
          id="ny-sky-basket"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="101"
          x2="0"
          y2="130"
        >
          <stop offset="0" stopColor="#c98a4c" />
          <stop offset="0.45" stopColor="#9a6233" />
          <stop offset="1" stopColor="#5c3418" />
        </linearGradient>

        <linearGradient
          id="ny-sky-flame"
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="-12"
          x2="0"
          y2="0"
        >
          <stop offset="0" stopColor="#ff9d3d" stopOpacity="0.35" />
          <stop offset="0.4" stopColor="#ffc857" />
          <stop offset="0.78" stopColor="#fff0a8" />
          <stop offset="1" stopColor="#fffdf0" />
        </linearGradient>
        <radialGradient id="ny-sky-halo" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#ffe3a3" stopOpacity="0.66" />
          <stop offset="0.38" stopColor="#ffb347" stopOpacity="0.3" />
          <stop offset="1" stopColor="#ff8a3d" stopOpacity="0" />
        </radialGradient>

        <radialGradient id="ny-sky-meteorHead" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.25" stopColor="#fff3d2" stopOpacity="0.9" />
          <stop offset="0.55" stopColor="#ffc46b" stopOpacity="0.32" />
          <stop offset="1" stopColor="#ff9d4a" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id="ny-sky-meteorTail"
          gradientUnits="userSpaceOnUse"
          x1="-150"
          y1="0"
          x2="0"
          y2="0"
        >
          <stop offset="0" stopColor="#c4b5fd" stopOpacity="0" />
          <stop offset="0.3" stopColor="#67e8f9" stopOpacity="0.22" />
          <stop offset="0.72" stopColor="#bae6fd" stopOpacity="0.62" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0.95" />
        </linearGradient>
      </defs>

      {/* floating pixel sparkles */}
      <g>
        {SPARKLES.map((sparkle, index) => (
          <g
            key={`ny-sky-sparkle-${index}`}
            transform={`translate(${sparkle.x} ${sparkle.y}) scale(${sparkle.scale})`}
          >
            <g
              className={styles.sparkle}
              style={{
                animationDuration: sparkle.duration,
                animationDelay: sparkle.delay,
              }}
            >
              <path d={PIXEL_SPARKLE_D} fill={sparkle.color} />
            </g>
          </g>
        ))}
      </g>

      {/* tiny satellite drifting across the top of the sky */}
      <g transform="translate(236 54)">
        <g className={styles.satellite} style={{ animationDelay: "8s" }}>
          <circle r="6" fill="url(#ny-sky-meteorHead)" opacity="0.55" />
          <rect
            x="-8.5"
            y="-1.9"
            width="5"
            height="3.8"
            rx="0.8"
            fill="#7dd3fc"
            fillOpacity="0.6"
          />
          <rect
            x="3.5"
            y="-1.9"
            width="5"
            height="3.8"
            rx="0.8"
            fill="#7dd3fc"
            fillOpacity="0.6"
          />
          <rect x="-2.4" y="-2.2" width="4.8" height="4.4" rx="1" fill="#cbd5f5" />
          <circle className={styles.satBeacon} r="1.7" fill="#fff8dc" />
        </g>
      </g>

      {/* occasional shooting stars */}
      <g>
        {METEORS.map((meteor, index) => {
          const meteorStyle: SkyStyle = {
            animationDuration: meteor.duration,
            animationDelay: meteor.delay,
            "--ny-meteor-dist": `${meteor.distance}px`,
          };
          return (
            <g
              key={`ny-sky-meteor-${index}`}
              transform={`translate(${meteor.x} ${meteor.y}) rotate(${meteor.angle})`}
            >
              <g className={styles.meteor} style={meteorStyle}>
                <path
                  d="M0 -6.5 L-140 0 L0 6.5 Z"
                  fill="url(#ny-sky-meteorTail)"
                  opacity="0.32"
                />
                <path
                  d="M0 -2.4 L-145 0 L0 2.4 Z"
                  fill="url(#ny-sky-meteorTail)"
                />
                <circle r="9" fill="url(#ny-sky-meteorHead)" />
                <circle r="2.1" fill="#ffffff" />
              </g>
            </g>
          );
        })}
      </g>

      {/* hot-air balloons, far to near */}
      {BALLOONS.map((balloon) => (
        <Balloon key={`ny-sky-balloon-${balloon.x}-${balloon.y}`} spec={balloon} />
      ))}
    </g>
  );
}

export default NewYearSkyGimmicks;
