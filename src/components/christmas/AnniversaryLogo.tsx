"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RandomLogo } from "@/components/RandomLogo";
import { ConfettiBurst } from "./ConfettiBurst";
import styles from "./Anniversary.module.css";

/**
 * 7.0.0 anniversary frame around the untouched `RandomLogo`.
 *
 * The logo keeps its swap-on-click behaviour; this wrapper only adds a short
 * confetti burst on the same click (the click bubbles up from the logo link,
 * so keyboard activation works too). Everything else is decoration: absolutely
 * positioned, `pointer-events: none`, and no new flow height.
 */

const BURST_MS = 1600;

type Balloon = {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  tone: "red" | "gold" | "green";
  knot: string;
  delay: number;
  duration: number;
  string: string;
};

/** Fixed geometry (viewBox 460×160, centred on the 308×63 logo slot). */
const BALLOONS: Balloon[] = [
  {
    cx: 24,
    cy: 54,
    rx: 10,
    ry: 12,
    tone: "red",
    knot: "#b91c1c",
    delay: 0,
    duration: 7.6,
    string: "M24 66 q 6 12 0 26",
  },
  {
    cx: 46,
    cy: 34,
    rx: 7.5,
    ry: 9,
    tone: "gold",
    knot: "#b45309",
    delay: 1.2,
    duration: 9.1,
    string: "M46 43 q -5 14 0 27",
  },
  {
    cx: 414,
    cy: 36,
    rx: 8,
    ry: 9.5,
    tone: "green",
    knot: "#15803d",
    delay: 0.6,
    duration: 8.3,
    string: "M414 45.5 q 5 14 0 26",
  },
  {
    cx: 436,
    cy: 58,
    rx: 9,
    ry: 10.5,
    tone: "gold",
    knot: "#b45309",
    delay: 1.8,
    duration: 7.9,
    string: "M436 68.5 q -5 12 0 24",
  },
];

/** "7.0.0" ornaments along the wire: left %, top px, tilt deg. */
const ORNAMENTS: Array<[number, number, number]> = [
  [3, 32, -16],
  [19, 23.5, -9],
  [35, 18.5, -3],
  [50, 17, 0],
  [65, 18.5, 3],
  [81, 23.5, 9],
  [97, 32, 16],
];

function Balloons() {
  return (
    <div className={styles.balloonLayer} aria-hidden="true">
      <svg className={styles.balloonSvg} viewBox="0 0 460 160" fill="none">
        <defs>
          <radialGradient id="anniv-balloon-red" cx="32%" cy="26%" r="78%">
            <stop offset="0%" stopColor="#fecaca" />
            <stop offset="55%" stopColor="#ef4444" />
            <stop offset="100%" stopColor="#991b1b" />
          </radialGradient>
          <radialGradient id="anniv-balloon-gold" cx="32%" cy="26%" r="78%">
            <stop offset="0%" stopColor="#fef3c7" />
            <stop offset="55%" stopColor="#f59e0b" />
            <stop offset="100%" stopColor="#b45309" />
          </radialGradient>
          <radialGradient id="anniv-balloon-green" cx="32%" cy="26%" r="78%">
            <stop offset="0%" stopColor="#dcfce7" />
            <stop offset="55%" stopColor="#22c55e" />
            <stop offset="100%" stopColor="#15803d" />
          </radialGradient>
        </defs>

        {BALLOONS.map((b) => (
          <g
            key={`${b.cx}-${b.cy}`}
            className={styles.balloon}
            style={{
              animationDuration: `${b.duration}s`,
              animationDelay: `${b.delay}s`,
            }}
          >
            <path
              d={b.string}
              stroke="rgba(148, 163, 184, 0.55)"
              strokeWidth="1"
              strokeLinecap="round"
            />
            <ellipse
              cx={b.cx}
              cy={b.cy}
              rx={b.rx}
              ry={b.ry}
              fill={`url(#anniv-balloon-${b.tone})`}
            />
            <ellipse
              cx={b.cx - b.rx * 0.34}
              cy={b.cy - b.ry * 0.36}
              rx={b.rx * 0.26}
              ry={b.ry * 0.3}
              fill="rgba(255, 255, 255, 0.55)"
            />
            <path
              d={`M${b.cx - 2.4} ${b.cy + b.ry} L${b.cx + 2.4} ${b.cy + b.ry} L${b.cx} ${b.cy + b.ry + 3.2} Z`}
              fill={b.knot}
            />
          </g>
        ))}
      </svg>
    </div>
  );
}

/** The ornament arc that sits where the Advent skin has its light chain. */
function OrnamentArc() {
  return (
    <div className={styles.arc} aria-hidden="true">
      <svg
        className={styles.arcWire}
        viewBox="0 0 100 46"
        preserveAspectRatio="none"
        fill="none"
      >
        <path
          d="M0 40 Q 50 6 100 40"
          stroke="rgba(148, 163, 184, 0.45)"
          strokeWidth="1"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {ORNAMENTS.map(([left, top, tilt], i) => (
        <span
          key={left}
          className={styles.ornament}
          style={{
            left: `${left}%`,
            top,
            transform: `translate(-50%, -50%) rotate(${tilt}deg)`,
            animationDelay: `${(i % 4) * 0.45}s`,
          }}
        >
          7.0.0
        </span>
      ))}
    </div>
  );
}

export function AnniversaryLogo() {
  const [burst, setBurst] = useState(0);
  const [burstOn, setBurstOn] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const handleClick = useCallback(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setBurst((n) => n + 1);
    setBurstOn(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setBurstOn(false), BURST_MS);
  }, []);

  return (
    <div className={styles.stage} onClick={handleClick}>
      <RandomLogo />
      <Balloons />
      <OrnamentArc />
      <span className={styles.caption} aria-hidden="true">
        out of beta
      </span>
      {burstOn && <ConfettiBurst burst={burst} />}
    </div>
  );
}
