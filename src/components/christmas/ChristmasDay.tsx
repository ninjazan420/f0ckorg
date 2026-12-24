"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { usePathname } from "next/navigation";
import {
  CHRISTMAS_DAY_END_MS,
  isChristmasDayMode,
  useSeasonalState,
} from "./ChristmasHome";
import styles from "./ChristmasDay.module.css";

/* -------------------------------------------------------------------------
 * Cookies / overlay visibility
 *
 * - `f0ck_xmas_overlay_hidden=1` : visitor closed the Santa overlay for this
 *   season (the winter base decor stays; a "Show Christmas" button brings the
 *   overlay back)
 * - `f0ck_xmas_seen=1`           : a direct link already showed the layer once
 * - localStorage `f0ck_xmas_muted` : sound preference
 * - legacy `f0ck_xmas_off=1`     : older full opt-out, treated as overlay hidden
 * ---------------------------------------------------------------------- */

const OVERLAY_HIDDEN_COOKIE = "f0ck_xmas_overlay_hidden";
const LEGACY_OPT_OUT_COOKIE = "f0ck_xmas_off";
const SEEN_COOKIE = "f0ck_xmas_seen";
const MUTED_STORAGE = "f0ck_xmas_muted";
const OVERLAY_HIDDEN_EVENT = "f0ck:christmas-overlay-hidden";

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const match = document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
  } catch {
    return null;
  }
}

function writeSeasonCookie(name: string, value: string): void {
  if (typeof document === "undefined") return;
  const maxAge = Math.max(
    60,
    Math.floor((CHRISTMAS_DAY_END_MS - Date.now()) / 1000),
  );
  const secure =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
}

function clearCookie(name: string): void {
  if (typeof document === "undefined") return;
  const secure =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
}

function readStoredFlag(key: string): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeStoredFlag(key: string, enabled: boolean): void {
  try {
    if (typeof window === "undefined") return;
    if (enabled) window.localStorage.setItem(key, "1");
    else window.localStorage.removeItem(key);
  } catch {
    // storage unavailable - cookie/state still works for this tab
  }
}

/**
 * State of the full-screen Santa overlay only. Closing the overlay keeps the
 * homepage winter decorations (trees, lanterns, snow, greeting) and renders a
 * "Show Christmas" button so the overlay can be brought back at any time.
 */
export function useChristmasOverlayHidden(): {
  hidden: boolean;
  setHidden: (hidden: boolean) => void;
} {
  const [hidden, setHiddenState] = useState(false);

  useEffect(() => {
    const sync = () => {
      setHiddenState(
        readCookie(OVERLAY_HIDDEN_COOKIE) === "1" ||
          readStoredFlag(OVERLAY_HIDDEN_COOKIE) ||
          readCookie(LEGACY_OPT_OUT_COOKIE) === "1" ||
          readStoredFlag(LEGACY_OPT_OUT_COOKIE),
      );
    };
    sync();
    window.addEventListener(OVERLAY_HIDDEN_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(OVERLAY_HIDDEN_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setHidden = useCallback((next: boolean) => {
    if (next) {
      writeSeasonCookie(OVERLAY_HIDDEN_COOKIE, "1");
      writeStoredFlag(OVERLAY_HIDDEN_COOKIE, true);
    } else {
      clearCookie(OVERLAY_HIDDEN_COOKIE);
      writeStoredFlag(OVERLAY_HIDDEN_COOKIE, false);
    }
    // Drop the old full opt-out so the base decor and the Show button stay usable.
    clearCookie(LEGACY_OPT_OUT_COOKIE);
    writeStoredFlag(LEGACY_OPT_OUT_COOKIE, false);
    setHiddenState(next);
    try {
      window.dispatchEvent(new Event(OVERLAY_HIDDEN_EVENT));
    } catch {
      // ignore
    }
  }, []);

  return { hidden, setHidden };
}

/* -------------------------------------------------------------------------
 * Deterministic snow / stars (fixed layout -> no random hydration mismatch)
 * ---------------------------------------------------------------------- */

function pseudoRandom(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

const STARS = Array.from({ length: 18 }, (_, i) => ({
  left: pseudoRandom(i * 3.3 + 11) * 100,
  top: pseudoRandom(i * 5.1 + 17) * 58,
  size: 2 + pseudoRandom(i * 2.7) * 3,
  delay: pseudoRandom(i * 4.9) * 4,
  duration: 2.4 + pseudoRandom(i * 6.3) * 3.2,
}));

/**
 * Picture-book snowfall on a single lightweight canvas (one layer, ~44 flakes,
 * capped to 30 fps and DPR <= 1.15). Replaces dozens of animated DOM nodes
 * with box-shadows/blur filters that kept laptops hot on the homepage.
 */
function SnowCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const flakes = Array.from({ length: 44 }, (_, i) => {
      const front = i < 10;
      const seed = i + 3;
      return {
        x: pseudoRandom(seed * 1.7),
        y: pseudoRandom(seed * 2.3),
        r: front
          ? 1.5 + pseudoRandom(seed * 4.1) * 2.1
          : 0.7 + pseudoRandom(seed * 4.1) * 1.5,
        vy: front
          ? 58 + pseudoRandom(seed * 3.3) * 52
          : 22 + pseudoRandom(seed * 3.3) * 28,
        vx: (pseudoRandom(seed * 5.7) - 0.5) * 26,
        phase: pseudoRandom(seed * 6.1) * Math.PI * 2,
        amplitude: front ? 11 : 6,
        alpha: front
          ? 0.62 + pseudoRandom(seed * 7.3) * 0.3
          : 0.3 + pseudoRandom(seed * 7.3) * 0.35,
      };
    });

    let width = 1;
    let height = 1;
    let raf = 0;
    let last = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.15);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (dt: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#ffffff";
      for (const f of flakes) {
        f.phase += dt * 0.9;
        f.y += (f.vy * dt) / height;
        f.x += ((f.vx + Math.sin(f.phase) * f.amplitude) * dt) / width;
        if (f.y > 1.04) {
          f.y = -0.04;
          f.x = (f.x + 0.37) % 1;
        }
        if (f.x < -0.04) f.x += 1.08;
        if (f.x > 1.04) f.x -= 1.08;
        ctx.globalAlpha = f.alpha;
        ctx.beginPath();
        ctx.arc(f.x * width, f.y * height, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    resize();
    window.addEventListener("resize", resize);

    if (reduceMotion) {
      draw(0);
      return () => window.removeEventListener("resize", resize);
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      // 30 fps is plenty for snow and halves the frame budget.
      if (now - last < 33) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      draw(dt);
    };
    raf = requestAnimationFrame(loop);

    const onVisibility = () => {
      if (!document.hidden) last = performance.now();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return <canvas ref={canvasRef} className={styles.snowCanvas} aria-hidden="true" />;
}

/* -------------------------------------------------------------------------
 * Inline SVG artwork
 * ---------------------------------------------------------------------- */

function SnowflakeShape({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      >
        <path d="M12 2v20M2.8 7l18.4 10M21.2 7L2.8 17" />
        <path d="M9.5 3.5L12 6l2.5-2.5M9.5 20.5L12 18l2.5 2.5M3.1 10.4l2.7 1.9-.5 3.3M20.9 13.6l-2.7-1.9.5-3.3M3.1 13.6l2.7-1.9-.5-3.3M20.9 10.4l-2.7 1.9.5 3.3" />
      </g>
    </svg>
  );
}

function Reindeer({
  x,
  y,
  scale,
  delay,
  lead = false,
}: {
  x: number;
  y: number;
  scale: number;
  delay: number;
  lead?: boolean;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${-scale} ${scale})`}>
      {/* legs – two alternating gallop groups */}
      <g
        className={styles.gallopFront}
        style={{ animationDelay: `${delay}s` }}
      >
        <path
          d="M78 50 C84 62 84 74 76 86"
          stroke="#6b3f1d"
          strokeWidth="7"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M92 50 C98 62 98 72 94 84"
          stroke="#7c4a22"
          strokeWidth="6.5"
          strokeLinecap="round"
          fill="none"
        />
      </g>
      <g
        className={styles.gallopBack}
        style={{ animationDelay: `${delay}s` }}
      >
        <path
          d="M40 52 C32 64 36 76 28 88"
          stroke="#6b3f1d"
          strokeWidth="7"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M54 52 C50 64 48 76 50 88"
          stroke="#7c4a22"
          strokeWidth="6.5"
          strokeLinecap="round"
          fill="none"
        />
      </g>

      {/* tail */}
      <path
        d="M28 38 Q18 34 20 44 Q24 48 31 45 Z"
        fill="#f5e6d3"
      />

      {/* body + neck + head */}
      <ellipse cx="61" cy="44" rx="34" ry="14" fill="#8b5a2b" />
      <ellipse cx="58" cy="40" rx="27" ry="8" fill="#a9713a" opacity="0.75" />
      <path
        d="M84 41 Q96 25 108 28 Q117 31 117 43 Q116 55 106 57 Q96 56 88 48 Z"
        fill="#8b5a2b"
      />
      <path
        d="M110 33 Q117 31 117 39 Q114 43 108 41 Z"
        fill="#a9713a"
      />
      {/* ears */}
      <path d="M103 28 Q99 18 106 19 Q111 21 110 28 Z" fill="#6b3f1d" />
      <path d="M108 28 Q113 18 108 17 Q103 19 103 26 Z" fill="#7c4a22" />
      {/* antlers */}
      <g
        fill="none"
        stroke="#5b3418"
        strokeWidth="3.2"
        strokeLinecap="round"
      >
        <path d="M105 24 Q96 10 103 2 M100 13 L92 9 M97 7 L104 4" />
        <path d="M110 24 Q115 10 122 4 M115 13 L124 11 M117 8 L112 4" />
      </g>
      {/* eye + nose */}
      <circle cx="109" cy="36" r="2.2" fill="#111827" />
      <circle cx="108.4" cy="35.3" r="0.7" fill="#fff" />
      {lead ? (
        <>
          <circle
            cx="118"
            cy="44"
            r="4.4"
            fill="#ef4444"
            className={styles.rudolphNose}
          />
          <circle cx="117" cy="42.6" r="1.4" fill="#fecaca" opacity="0.8" />
        </>
      ) : (
        <circle cx="117" cy="44" r="3" fill="#5b3418" />
      )}
      {/* harness */}
      <path
        d="M88 40 Q96 52 91 57"
        stroke="#b91c1c"
        strokeWidth="4"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx="88" cy="40" r="3" fill="#fbbf24" />
      <path
        d="M60 34 Q76 32 84 39"
        stroke="#fbbf24"
        strokeWidth="2.2"
        strokeDasharray="2 4"
        fill="none"
      />
      <circle cx="58" cy="43" r="2.4" fill="#fbbf24" />
    </g>
  );
}

function SantaSleighSvg({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 780 250"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="xmas-sleigh-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ef4444" />
          <stop offset="1" stopColor="#991b1b" />
        </linearGradient>
        <linearGradient id="xmas-sack" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a16207" />
          <stop offset="1" stopColor="#713f12" />
        </linearGradient>
        <radialGradient id="xmas-nose-glow">
          <stop offset="0" stopColor="#fecaca" stopOpacity="0.95" />
          <stop offset="0.45" stopColor="#ef4444" stopOpacity="0.7" />
          <stop offset="1" stopColor="#ef4444" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="xmas-lantern-glow">
          <stop offset="0" stopColor="#fef08a" stopOpacity="0.95" />
          <stop offset="0.55" stopColor="#f59e0b" stopOpacity="0.4" />
          <stop offset="1" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* reins from sleigh to team */}
      <g fill="none" stroke="#fbbf24" strokeWidth="2" opacity="0.7">
        <path d="M548 151 Q480 128 455 146" />
        <path d="M548 156 Q390 120 350 144" />
        <path d="M548 160 Q300 142 250 144" />
        <path d="M548 164 Q210 145 150 146" />
      </g>

      {/* team of four reindeer, lead (Rudolph) on the left */}
      <Reindeer x={155} y={93} scale={0.86} delay={0.15} lead />
      <Reindeer x={252} y={109} scale={0.86} delay={0.02} />
      <Reindeer x={350} y={93} scale={0.86} delay={0.12} />
      <Reindeer x={448} y={109} scale={0.86} delay={0.05} />

      {/* sparkle / snow dust trailing behind the sleigh */}
      <g className={styles.sleighSparkles}>
        <circle cx="742" cy="158" r="3" fill="#fde68a" />
        <circle cx="766" cy="142" r="2" fill="#fff" />
        <circle cx="778" cy="170" r="2.6" fill="#fbbf24" />
        <circle cx="752" cy="188" r="1.8" fill="#e0f2fe" />
        <circle cx="770" cy="120" r="1.6" fill="#fef3c7" />
      </g>

      {/* runner */}
      <path
        d="M510 222 Q610 238 716 204 Q738 197 742 182"
        fill="none"
        stroke="#d97706"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <path
        d="M516 222 Q530 212 548 212"
        fill="none"
        stroke="#fbbf24"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {/* struts */}
      <path
        d="M566 192 L572 214 M676 186 L682 207"
        stroke="#b45309"
        strokeWidth="4"
        strokeLinecap="round"
      />

      {/* sleigh body */}
      <path
        d="M532 156 Q540 128 572 124 L700 124 Q728 126 734 148 Q738 169 718 185 Q704 199 668 197 L572 193 Q536 187 532 166 Z"
        fill="url(#xmas-sleigh-body)"
        stroke="#fde68a"
        strokeWidth="3"
      />
      <path
        d="M560 133 Q636 142 720 136"
        fill="none"
        stroke="#fde68a"
        strokeWidth="3"
        strokeLinecap="round"
        opacity="0.85"
      />
      <path
        d="M596 166 Q650 176 708 164"
        fill="none"
        stroke="#fca5a5"
        strokeWidth="2.5"
        strokeLinecap="round"
        opacity="0.7"
      />

      {/* gift sack on the back of the sleigh */}
      <path
        d="M690 132 Q708 80 752 86 Q779 94 772 130 Q766 154 738 162 L702 160 Z"
        fill="url(#xmas-sack)"
        stroke="#fde68a"
        strokeWidth="2.5"
      />
      <path
        d="M716 98 Q724 112 718 126"
        fill="none"
        stroke="#fde68a"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <rect x="704" y="78" width="20" height="17" rx="3" fill="#16a34a" />
      <path d="M714 78v17M704 86h20" stroke="#fde68a" strokeWidth="2.5" />
      <rect x="728" y="68" width="23" height="20" rx="3" fill="#fbbf24" />
      <path d="M739 68v20M728 78h23" stroke="#b91c1c" strokeWidth="2.5" />
      <rect x="738" y="86" width="16" height="14" rx="2.5" fill="#7c3aed" />
      <path d="M746 86v14M738 93h16" stroke="#fde68a" strokeWidth="2" />

      {/* Santa */}
      <g className={styles.santaWaving}>
        {/* waving arm */}
        <path
          d="M625 98 Q639 78 654 70"
          stroke="#dc2626"
          strokeWidth="14"
          strokeLinecap="round"
          fill="none"
        />
        <circle cx="656" cy="68" r="7" fill="#fde68a" />
        {/* body */}
        <path
          d="M596 118 Q587 92 606 82 Q626 73 646 86 Q659 100 652 124 L642 146 L604 146 Z"
          fill="#dc2626"
        />
        <path
          d="M598 139 Q623 148 647 138 L644 150 L601 150 Z"
          fill="#f8fafc"
        />
        <path
          d="M613 88 L635 88 L631 117 L617 117 Z"
          fill="#991b1b"
          opacity="0.6"
        />
        <circle cx="624" cy="102" r="3" fill="#fde68a" />
        <circle cx="624" cy="112" r="3" fill="#fde68a" />
        {/* head */}
        <circle cx="622" cy="69" r="15" fill="#f7c9a3" />
        {/* beard */}
        <path
          d="M607 73 Q611 94 623 100 Q636 94 639 73 Q630 82 622 82 Q614 82 607 73 Z"
          fill="#f8fafc"
        />
        {/* moustache */}
        <path
          d="M614 76 Q622 80 630 76"
          fill="none"
          stroke="#e2e8f0"
          strokeWidth="4"
          strokeLinecap="round"
        />
        {/* eyes + cheeks */}
        <circle cx="616" cy="66" r="1.8" fill="#111827" />
        <circle cx="628" cy="66" r="1.8" fill="#111827" />
        <circle cx="611" cy="72" r="3.2" fill="#fca5a5" opacity="0.6" />
        <circle cx="633" cy="72" r="3.2" fill="#fca5a5" opacity="0.6" />
        {/* hat */}
        <path
          d="M604 60 Q608 38 629 37 Q650 38 656 60 Z"
          fill="#dc2626"
        />
        <path
          d="M602 59 Q626 66 657 58 L656 68 Q626 74 603 69 Z"
          fill="#f8fafc"
        />
        <circle cx="652" cy="38" r="7.5" fill="#f8fafc" />
        <path d="M623 40 Q640 35 651 39" fill="none" stroke="#fca5a5" strokeWidth="2" opacity="0.6" />
      </g>

      {/* little lantern hanging at the front of the sleigh */}
      <g className={styles.sleighLantern}>
        <circle cx="513" cy="176" r="24" fill="url(#xmas-lantern-glow)" />
        <path
          d="M513 150 L513 160 M504 160 H522 L525 190 H501 Z"
          fill="#1f2937"
          stroke="#fbbf24"
          strokeWidth="2.5"
        />
        <rect
          x="506"
          y="164"
          width="14"
          height="21"
          rx="3"
          fill="#fde68a"
          opacity="0.92"
        />
        <circle cx="513" cy="175" r="3.5" fill="#f97316" />
      </g>
    </svg>
  );
}

function PineTreeSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 190" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="xmas-tree" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#166534" />
          <stop offset="1" stopColor="#052e16" />
        </linearGradient>
      </defs>
      <rect x="54" y="150" width="12" height="36" rx="4" fill="#5b3418" />
      <path d="M60 14 L92 66 L76 66 L104 112 L84 112 L116 160 L4 160 L36 112 L16 112 L44 66 L28 66 Z" fill="url(#xmas-tree)" />
      <path d="M60 22 L80 54 L68 54 L92 92 L76 92 L100 138 L20 138 L44 92 L28 92 L52 54 L40 54 Z" fill="#f8fafc" opacity="0.85" />
      <path d="M60 22 L74 46 L60 42 L46 46 Z" fill="#fff" opacity="0.9" />
      <path d="M60 62 L82 88 L60 84 L38 88 Z" fill="#fff" opacity="0.6" />
      <g>
        <circle cx="40" cy="98" r="5" fill="#ef4444" />
        <circle cx="80" cy="106" r="4.5" fill="#fbbf24" />
        <circle cx="58" cy="124" r="5.5" fill="#f97316" />
        <circle cx="34" cy="134" r="4.5" fill="#fde68a" />
        <circle cx="88" cy="138" r="5" fill="#3b82f6" />
        <circle cx="54" cy="84" r="3.5" fill="#fde68a" />
      </g>
      <path
        d="M60 2 L63 10 L72 10 L65 15 L68 24 L60 18 L52 24 L55 15 L48 10 L57 10 Z"
        fill="#fde047"
      />
    </svg>
  );
}

function LanternSvg({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 124" className={className} aria-hidden="true">
      <defs>
        <radialGradient id="xmas-lantern-halo">
          <stop offset="0" stopColor="#fef08a" stopOpacity="0.85" />
          <stop offset="0.5" stopColor="#f59e0b" stopOpacity="0.35" />
          <stop offset="1" stopColor="#f59e0b" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="xmas-lantern-glass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff7cc" />
          <stop offset="0.55" stopColor="#fcd34d" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="72" r="30" fill="url(#xmas-lantern-halo)" className={styles.lanternHalo} />
      <path d="M32 6 C14 20 14 44 32 48 C50 44 50 20 32 6 Z" fill="none" stroke="#451a03" strokeWidth="3" />
      <path d="M22 42 H42 L37 51 H27 Z" fill="#451a03" />
      <path d="M18 51 H46 L41 60 H23 Z" fill="#78350f" />
      <rect x="18" y="60" width="28" height="42" rx="4" fill="url(#xmas-lantern-glass)" stroke="#78350f" strokeWidth="3" />
      <path d="M32 60 V102 M18 72 H46 M18 92 H46" stroke="#78350f" strokeWidth="1.8" opacity="0.55" />
      <g className={styles.lanternFlame}>
        <path d="M32 70 Q39 82 32 93 Q25 82 32 70 Z" fill="#fff7ed" />
        <path d="M32 78 Q35 85 32 90 Q29 85 32 78 Z" fill="#f97316" />
      </g>
      <path d="M18 102 H46 L42 112 H22 Z" fill="#451a03" />
      <rect x="26" y="112" width="12" height="7" rx="2" fill="#78350f" />
      <circle cx="32" cy="78" r="26" fill="url(#xmas-lantern-halo)" opacity="0.55" className={styles.lanternHalo} />
    </svg>
  );
}

function GiftBox({
  className,
  color = "red",
  size = "md",
}: {
  className?: string;
  color?: "red" | "green" | "gold" | "blue";
  size?: "sm" | "md" | "lg";
}) {
  return (
    <span
      className={`${styles.giftBox} ${styles[`gift_${color}`]} ${
        styles[`gift_${size}`]
      } ${className ?? ""}`}
      aria-hidden="true"
    >
      <span className={styles.giftLid} />
      <span className={styles.giftRibbonV} />
      <span className={styles.giftRibbonH} />
      <span className={styles.giftBow} />
    </span>
  );
}

function Candle({ side }: { side?: "left" | "right" }) {
  return (
    <span
      className={`${styles.candle} ${
        side === "right" ? styles.candleRight : ""
      }`}
      aria-hidden="true"
    >
      <span className={styles.flame} />
      <span className={styles.wax} />
    </span>
  );
}

function TownSilhouette() {
  return (
    <svg
      viewBox="0 0 1440 220"
      preserveAspectRatio="none"
      className={styles.townSvg}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="xmas-snow-ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f8fafc" stopOpacity="0.95" />
          <stop offset="1" stopColor="#cbd5e1" stopOpacity="0.85" />
        </linearGradient>
        <linearGradient id="xmas-house" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1e293b" />
          <stop offset="1" stopColor="#0f172a" />
        </linearGradient>
      </defs>
      {/* distant hills */}
      <path d="M0 170 Q220 110 520 158 Q820 196 1110 140 Q1300 104 1440 150 L1440 220 L0 220 Z" fill="#0f1a2e" opacity="0.85" />
      {/* houses */}
      <g>
        <rect x="80" y="128" width="90" height="62" fill="url(#xmas-house)" />
        <path d="M66 130 L125 92 L184 130 Z" fill="#1e293b" />
        <path d="M66 130 L125 92 L184 130 L176 135 L125 101 L74 135 Z" fill="#f8fafc" />
        <rect x="102" y="148" width="16" height="16" rx="2" fill="#fbbf24" className={styles.windowGlow} />
        <rect x="134" y="148" width="16" height="16" rx="2" fill="#fbbf24" className={styles.windowGlow} />

        <rect x="236" y="142" width="74" height="48" fill="url(#xmas-house)" />
        <path d="M224 144 L273 112 L322 144 Z" fill="#1e293b" />
        <path d="M224 144 L273 112 L322 144 L315 148 L273 120 L231 148 Z" fill="#f8fafc" />
        <rect x="252" y="156" width="14" height="14" rx="2" fill="#fbbf24" className={styles.windowGlow} />
        <rect x="280" y="156" width="14" height="14" rx="2" fill="#fde68a" className={styles.windowGlow} />

        <rect x="1042" y="122" width="100" height="68" fill="url(#xmas-house)" />
        <path d="M1028 124 L1092 82 L1156 124 Z" fill="#1e293b" />
        <path d="M1028 124 L1092 82 L1156 124 L1147 129 L1092 92 L1037 129 Z" fill="#f8fafc" />
        <rect x="1062" y="142" width="16" height="18" rx="2" fill="#fbbf24" className={styles.windowGlow} />
        <rect x="1108" y="142" width="16" height="18" rx="2" fill="#fbbf24" className={styles.windowGlow} />

        <rect x="1210" y="150" width="70" height="42" fill="url(#xmas-house)" />
        <path d="M1198 152 L1245 124 L1292 152 Z" fill="#1e293b" />
        <path d="M1198 152 L1245 124 L1292 152 L1285 156 L1245 132 L1205 156 Z" fill="#f8fafc" />
        <rect x="1230" y="164" width="14" height="14" rx="2" fill="#fde68a" className={styles.windowGlow} />
      </g>
      {/* church */}
      <g>
        <rect x="640" y="112" width="86" height="76" fill="url(#xmas-house)" />
        <path d="M628 114 L683 74 L738 114 Z" fill="#1e293b" />
        <path d="M628 114 L683 74 L738 114 L730 119 L683 84 L636 119 Z" fill="#f8fafc" />
        <rect x="668" y="48" width="30" height="46" fill="#1e293b" />
        <path d="M660 50 L683 16 L706 50 Z" fill="#0f172a" />
        <path d="M660 50 L683 16 L706 50 L698 54 L683 27 L668 54 Z" fill="#f8fafc" />
        <path d="M683 4 V16 M677 10 H689" stroke="#fde047" strokeWidth="3" strokeLinecap="round" />
        <rect x="672" y="132" width="22" height="34" rx="10" fill="#fbbf24" className={styles.windowGlow} />
      </g>
      {/* trees */}
      <g fill="#064e3b">
        <path d="M400 190 L420 120 L440 190 Z" />
        <path d="M430 190 L444 142 L458 190 Z" />
        <path d="M930 190 L952 108 L974 190 Z" />
        <path d="M960 190 L976 140 L992 190 Z" />
        <path d="M330 190 L346 146 L362 190 Z" />
      </g>
      <g fill="#f8fafc" opacity="0.55">
        <path d="M420 120 L430 156 L410 156 Z" />
        <path d="M952 108 L962 146 L942 146 Z" />
      </g>
      {/* front snow bank */}
      <path
        d="M0 188 Q120 168 260 184 Q420 200 560 182 Q700 164 840 184 Q1000 204 1160 180 Q1300 162 1440 186 L1440 220 L0 220 Z"
        fill="url(#xmas-snow-ground)"
      />
      {/* chimney smoke puffs */}
      <g fill="#e2e8f0" opacity="0.35" className={styles.chimneySmoke}>
        <circle cx="156" cy="96" r="6" />
        <circle cx="163" cy="82" r="8" />
        <circle cx="172" cy="66" r="10" />
      </g>
    </svg>
  );
}

/* -------------------------------------------------------------------------
 * Homepage hero decorations
 * ---------------------------------------------------------------------- */

export function ChristmasLogoDecor() {
  return (
    <div className={styles.logoDecor} aria-hidden="true">
      <LanternSvg className={`${styles.logoLantern} ${styles.logoLanternLeft}`} />
      <LanternSvg className={`${styles.logoLantern} ${styles.logoLanternRight}`} />
      {/* pine garland above the logo */}
      <svg viewBox="0 0 380 54" className={styles.garland} aria-hidden="true">
        <path
          d="M12 24 Q95 4 190 14 Q285 24 368 12"
          fill="none"
          stroke="#14532d"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <g fill="#166534">
          <ellipse cx="34" cy="22" rx="18" ry="7" transform="rotate(-18 34 22)" />
          <ellipse cx="74" cy="14" rx="20" ry="7" transform="rotate(-8 74 14)" />
          <ellipse cx="122" cy="12" rx="20" ry="7" transform="rotate(4 122 12)" />
          <ellipse cx="172" cy="14" rx="20" ry="7" transform="rotate(2 172 14)" />
          <ellipse cx="222" cy="15" rx="20" ry="7" transform="rotate(6 222 15)" />
          <ellipse cx="272" cy="16" rx="20" ry="7" transform="rotate(10 272 16)" />
          <ellipse cx="322" cy="15" rx="20" ry="7" transform="rotate(14 322 15)" />
          <ellipse cx="354" cy="15" rx="15" ry="6" transform="rotate(18 354 15)" />
        </g>
        <g fill="#f8fafc" opacity="0.85">
          <ellipse cx="74" cy="9" rx="15" ry="3" transform="rotate(-8 74 9)" />
          <ellipse cx="172" cy="9" rx="15" ry="3" />
          <ellipse cx="272" cy="11" rx="15" ry="3" transform="rotate(10 272 11)" />
        </g>
        <g>
          <circle cx="52" cy="31" r="5" fill="#ef4444" className={styles.bauble} />
          <circle cx="104" cy="28" r="4.2" fill="#fbbf24" className={styles.bauble} />
          <circle cx="150" cy="30" r="5.2" fill="#3b82f6" className={styles.bauble} />
          <circle cx="196" cy="31" r="4.4" fill="#ef4444" className={styles.bauble} />
          <circle cx="246" cy="32" r="5" fill="#fbbf24" className={styles.bauble} />
          <circle cx="298" cy="34" r="4.6" fill="#ef4444" className={styles.bauble} />
          <circle cx="338" cy="31" r="4" fill="#22c55e" className={styles.bauble} />
        </g>
      </svg>
      <GiftBox className={styles.logoGiftLeft} color="red" size="sm" />
      <GiftBox className={styles.logoGiftRight} color="green" size="sm" />
      <span className={styles.logoStarLeft}>✦</span>
      <span className={styles.logoStarRight}>✦</span>
    </div>
  );
}

export function ChristmasHeroDecor() {
  return (
    <div className={styles.heroDecor} aria-hidden="true">
      <span className={styles.heroStarA}>✦</span>
      <span className={styles.heroStarB}>✧</span>
      <span className={styles.heroStarC}>✦</span>
      <span className={styles.heroStarD}>✧</span>
      {/* Soft full-width snow drift at the bottom of the hero (below the
          greeting); the logo/tagline area above stays completely clear. */}
      <svg
        viewBox="0 0 1200 96"
        preserveAspectRatio="none"
        className={styles.heroSnowBank}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="xmas-hero-snow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="0.5" stopColor="#f1f5f9" stopOpacity="0.88" />
            <stop offset="1" stopColor="#cbd5e1" stopOpacity="0.8" />
          </linearGradient>
        </defs>
        <path
          d="M0 58 Q110 22 250 42 Q380 64 520 40 Q670 14 820 40 Q960 66 1080 38 Q1150 22 1200 40 L1200 96 L0 96 Z"
          fill="url(#xmas-hero-snow)"
        />
        <path
          d="M0 76 Q180 48 380 68 Q620 92 860 64 Q1040 44 1200 68 L1200 96 L0 96 Z"
          fill="#e2e8f0"
          opacity="0.72"
        />
        <path
          d="M70 62 Q150 42 250 54 M760 50 Q880 64 980 48 M1040 56 Q1110 44 1180 54"
          stroke="#ffffff"
          strokeWidth="4"
          strokeLinecap="round"
          fill="none"
          opacity="0.55"
        />
      </svg>
      <PineTreeSvg className={`${styles.heroTree} ${styles.heroTreeLeftFar}`} />
      <PineTreeSvg className={`${styles.heroTree} ${styles.heroTreeLeftNear}`} />
      <PineTreeSvg className={`${styles.heroTree} ${styles.heroTreeRightFar}`} />
      <PineTreeSvg className={`${styles.heroTree} ${styles.heroTreeRightNear}`} />
      <GiftBox className={styles.heroGiftLeft} color="red" size="md" />
      <GiftBox className={styles.heroGiftLeft2} color="gold" size="sm" />
      <GiftBox className={styles.heroGiftRight} color="green" size="md" />
      <GiftBox className={styles.heroGiftRight2} color="blue" size="sm" />
    </div>
  );
}

/**
 * Fixed snow drift along the very bottom of the viewport. It belongs to the
 * base winter decoration (stays when the Santa overlay is closed).
 */
export function ChristmasBottomSnow() {
  return (
    <div className={styles.bottomSnow} aria-hidden="true">
      <svg
        viewBox="0 0 1440 130"
        preserveAspectRatio="none"
        className={styles.bottomSnowSvg}
      >
        <path
          d="M0 52 Q160 16 340 44 Q520 78 720 42 Q920 10 1120 44 Q1280 70 1440 36 L1440 130 L0 130 Z"
          fill="#f8fafc"
          opacity="0.92"
        />
        <path
          d="M0 72 Q180 44 380 68 Q620 94 860 62 Q1040 42 1200 68 Q1320 84 1440 62 L1440 130 L0 130 Z"
          fill="#e2e8f0"
          opacity="0.78"
        />
        <path
          d="M0 94 Q240 72 480 92 Q760 114 1040 88 Q1260 70 1440 92 L1440 130 L0 130 Z"
          fill="#ffffff"
          opacity="0.86"
        />
      </svg>
    </div>
  );
}

export function ChristmasGreeting() {
  return (
    <div className={styles.greetingWrap}>
      <Candle />
      <div className={styles.greetingInner}>
        <p className={styles.greeting} aria-label="Merry Christmas">
          <span className={styles.greetingText}>Merry</span>{" "}
          <span className={styles.greetingBrand}>Christmas!</span>
        </p>
        <p className={styles.greetingSub}>Ho ho ho · Merry Christmas from f0ck.org</p>
      </div>
      <Candle side="right" />
    </div>
  );
}

/* -------------------------------------------------------------------------
 * Fullscreen overlay (homepage always, direct links once)
 * ---------------------------------------------------------------------- */

export function ChristmasDayOverlay() {
  const pathname = usePathname();
  const { mode } = useSeasonalState();
  const { hidden: overlayHidden, setHidden: setOverlayHidden } =
    useChristmasOverlayHidden();
  const initialPathRef = useRef<string | null>(pathname);

  const [directFirst, setDirectFirst] = useState(false);
  const [muted, setMuted] = useState(false);
  const [needsGesture, setNeedsGesture] = useState(false);

  // Direct-link show-once rule: only on the first non-home landing of the
  // season, then set a cookie so it appears on the homepage only afterwards.
  useEffect(() => {
    const initialPath = initialPathRef.current;
    if (!initialPath || initialPath === "/") return;
    if (!isChristmasDayMode()) return;
    if (readCookie(SEEN_COOKIE) !== "1") {
      writeSeasonCookie(SEEN_COOKIE, "1");
      setDirectFirst(true);
    }
  }, []);

  useEffect(() => {
    setMuted(readStoredFlag(MUTED_STORAGE));
  }, []);

  const active = mode === "christmas";
  const onHome = pathname === "/";
  const onInitialDirect =
    directFirst &&
    !!initialPathRef.current &&
    initialPathRef.current !== "/" &&
    pathname === initialPathRef.current;
  const canShowOverlay = onHome || onInitialDirect;
  const visible = active && !overlayHidden && canShowOverlay;
  const showToggleButton = active && overlayHidden && canShowOverlay;

  // Audio refs
  const musicRef = useRef<HTMLAudioElement | null>(null);
  const hoRef = useRef<HTMLAudioElement | null>(null);
  const deerRef = useRef<HTMLAudioElement | null>(null);
  const mutedRef = useRef(muted);
  const visibleRef = useRef(visible);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    if (!visible || muted) {
      // Pause any running sound immediately.
      musicRef.current?.pause();
      hoRef.current?.pause();
      deerRef.current?.pause();
      setNeedsGesture(false);
      return;
    }

    if (!musicRef.current) {
      const music = new Audio("/christmas/music.mp3");
      music.loop = true;
      music.preload = "auto";
      music.volume = 0.32;
      musicRef.current = music;
    }
    if (!hoRef.current) {
      const ho = new Audio("/christmas/ho-ho-ho.mp3");
      ho.preload = "auto";
      ho.volume = 0.95;
      hoRef.current = ho;
    }
    if (!deerRef.current) {
      const deer = new Audio("/christmas/reindeer.mp3");
      deer.preload = "auto";
      deer.volume = 0.42;
      deerRef.current = deer;
    }

    let cancelled = false;
    let started = false;
    let deerTimer: number | null = null;
    let hoTimer: number | null = null;
    let gestureAttached = false;

    const playOneShot = (audio: HTMLAudioElement | null) => {
      if (!audio) return;
      try {
        audio.currentTime = 0;
        void audio.play().catch(() => undefined);
      } catch {
        // ignore
      }
    };

    const clearTimers = () => {
      if (deerTimer !== null) window.clearTimeout(deerTimer);
      if (hoTimer !== null) window.clearTimeout(hoTimer);
      deerTimer = null;
      hoTimer = null;
    };

    const scheduleDeer = () => {
      const tick = () => {
        if (cancelled || mutedRef.current || !visibleRef.current) return;
        playOneShot(deerRef.current);
        deerTimer = window.setTimeout(tick, 11000 + Math.random() * 7000);
      };
      deerTimer = window.setTimeout(tick, 6500);
    };

    const scheduleHoRepeat = () => {
      hoTimer = window.setTimeout(() => {
        if (cancelled || mutedRef.current || !visibleRef.current) return;
        playOneShot(hoRef.current);
        scheduleHoRepeat();
      }, 38000);
    };

    const removeGesture = () => {
      if (!gestureAttached) return;
      gestureAttached = false;
      window.removeEventListener("pointerdown", onGesture, true);
      window.removeEventListener("keydown", onGesture, true);
      window.removeEventListener("touchstart", onGesture, true);
    };

    const onGesture = () => {
      removeGesture();
      void tryStart();
    };

    const attachGesture = () => {
      if (gestureAttached || cancelled) return;
      gestureAttached = true;
      window.addEventListener("pointerdown", onGesture, true);
      window.addEventListener("keydown", onGesture, true);
      window.addEventListener("touchstart", onGesture, true);
    };

    const tryStart = async () => {
      if (cancelled || started || mutedRef.current || !visibleRef.current) {
        return;
      }
      const music = musicRef.current;
      if (!music) return;
      try {
        await music.play();
        if (cancelled) {
          music.pause();
          return;
        }
        started = true;
        removeGesture();
        setNeedsGesture(false);
        playOneShot(hoRef.current);
        scheduleDeer();
        scheduleHoRepeat();
      } catch {
        if (!cancelled) {
          setNeedsGesture(true);
          attachGesture();
        }
      }
    };

    void tryStart();

    return () => {
      cancelled = true;
      removeGesture();
      clearTimers();
      musicRef.current?.pause();
      hoRef.current?.pause();
      deerRef.current?.pause();
    };
  }, [visible, muted]);

  const handleSoundClick = useCallback(() => {
    if (muted) {
      setMuted(false);
      writeStoredFlag(MUTED_STORAGE, false);
    } else if (needsGesture) {
      // clicking the button counts as the gesture; re-trigger playback
      setMuted(false);
      const music = musicRef.current;
      if (music) {
        music
          .play()
          .then(() => {
            setNeedsGesture(false);
          })
          .catch(() => setNeedsGesture(true));
      }
    } else {
      setMuted(true);
      writeStoredFlag(MUTED_STORAGE, true);
    }
  }, [muted, needsGesture]);

  const handleCloseOverlay = useCallback(() => {
    setOverlayHidden(true);
    setNeedsGesture(false);
  }, [setOverlayHidden]);

  if (!visible) {
    if (!showToggleButton) return null;
    return (
      <div className={styles.controls} role="group" aria-label="Christmas mode">
        <span className={styles.controlsBadge} aria-hidden="true">
          🎄 Christmas
        </span>
        <button
          type="button"
          onClick={() => setOverlayHidden(false)}
          className={styles.controlBtn}
          aria-label="Show Christmas"
          title="Show the Santa overlay again"
        >
          🎄 Show Christmas
        </button>
      </div>
    );
  }

  const soundLabel =
    muted || needsGesture ? "Sound on" : "Sound off";
  const soundIcon = muted || needsGesture ? "🔔" : "🔊";

  return (
    <div className={styles.overlay}>
      <div className={styles.darken} aria-hidden="true" />
      <div className={styles.scene} aria-hidden="true">
        {/* Moon + stars */}
        <div className={styles.moonGlow} />
        <div className={styles.moon} />
        <div className={styles.stars}>
          {STARS.map((star, i) => (
            <span
              key={i}
              className={styles.star}
              style={{
                left: `${star.left}%`,
                top: `${star.top}%`,
                width: star.size,
                height: star.size,
                animationDelay: `${star.delay}s`,
                animationDuration: `${star.duration}s`,
              }}
            />
          ))}
        </div>

        {/* Santa + reindeer crossing the sky */}
        <div className={styles.santaRun}>
          <div className={styles.santaBob}>
            <SantaSleighSvg className={styles.santaSvg} />
            <span className={styles.hoBubble}>Ho ho ho!</span>
          </div>
        </div>

        {/* canvas snowfall (one lightweight layer) */}
        <SnowCanvas />

        {/* snowy village silhouette */}
        <div className={styles.town}>
          <TownSilhouette />
        </div>

        {/* sparkles / snowflakes floating around */}
        <div className={styles.sparkleField}>
          <SnowflakeShape className={`${styles.sparkle} ${styles.sparkle1}`} />
          <SnowflakeShape className={`${styles.sparkle} ${styles.sparkle2}`} />
          <SnowflakeShape className={`${styles.sparkle} ${styles.sparkle3}`} />
          <SnowflakeShape className={`${styles.sparkle} ${styles.sparkle4}`} />
        </div>
      </div>

      <div className={styles.controls} role="group" aria-label="Christmas mode">
        <span className={styles.controlsBadge} aria-hidden="true">
          🎄 Christmas
        </span>
        <button
          type="button"
          onClick={handleSoundClick}
          className={styles.controlBtn}
          aria-pressed={!muted}
          aria-label={soundLabel}
          title={soundLabel}
        >
          <span aria-hidden="true">{soundIcon}</span> {soundLabel}
        </button>
        <button
          type="button"
          onClick={handleCloseOverlay}
          className={styles.controlBtn}
          aria-label="Close Christmas overlay"
          title="Close the Santa overlay (winter decorations stay)"
        >
          ✕ <span className={styles.hideLabel}>Close Christmas</span>
        </button>
      </div>
    </div>
  );
}
