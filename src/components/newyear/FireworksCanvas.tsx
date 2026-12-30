"use client";

import { useEffect, useRef } from "react";
import type { JSX } from "react";

export interface FireworksCanvasProps {
  /** Render and run the animation loop while true. */
  active: boolean;
  /** false during the countdown (calm embers only); true once the new year starts. */
  celebrate: boolean;
  /** Increment to trigger a heavier multi-burst finale. */
  burstSignal?: number;
  className?: string;
  /** Optional audio cue; fired on bursts (throttled here and by the parent). */
  onBurst?: () => void;
}

/* -------------------------------------------------------------------------
 * Engine constants
 * ---------------------------------------------------------------------- */

const TAU = Math.PI * 2;

// Spark kinds
const K_TRAIL = 0;
const K_WILLOW = 1;
const K_CRACKLE = 2;

// Shell (burst) types
const B_PEONY = 0;
const B_CHRYS = 1;
const B_WILLOW = 2;
const B_CRACKLE = 3;
const B_RING = 4;
const B_PALM = 5;

// Confetti kinds
const C_PAPER = 0;
const C_RIBBON = 1;

// Festive palette indices (gold / pink / cyan / violet / emerald + accents)
const P_GOLD = 0;
const P_AMBER = 1;
const P_CHAMPAGNE = 2;
const P_PINK = 3;
const P_ROSE = 4;
const P_MAGENTA = 5;
const P_CYAN = 6;
const P_VIOLET = 7;
const P_EMERALD = 8;
const P_CORAL = 9;
const P_WHITE = 10;

const PALETTE_RGB: ReadonlyArray<readonly [number, number, number]> = [
  [255, 199, 64], // gold
  [255, 158, 16], // amber
  [255, 236, 186], // champagne
  [255, 74, 154], // pink
  [255, 130, 190], // rose
  [255, 38, 120], // magenta
  [46, 217, 255], // cyan
  [150, 108, 255], // violet
  [54, 235, 160], // emerald
  [255, 102, 61], // coral
  [246, 242, 255], // moon white
];

/** primary / accent pairs */
const COMBOS: ReadonlyArray<readonly [number, number]> = [
  [P_GOLD, P_PINK],
  [P_CYAN, P_VIOLET],
  [P_EMERALD, P_GOLD],
  [P_PINK, P_CHAMPAGNE],
  [P_VIOLET, P_CYAN],
  [P_GOLD, P_MAGENTA],
  [P_ROSE, P_WHITE],
  [P_CORAL, P_GOLD],
  [P_MAGENTA, P_AMBER],
  [P_CYAN, P_WHITE],
  [P_EMERALD, P_AMBER],
  [P_VIOLET, P_PINK],
  [P_WHITE, P_CYAN],
  [P_PINK, P_GOLD],
  [P_AMBER, P_ROSE],
];

const WILLOW_COMBOS: ReadonlyArray<readonly [number, number]> = [
  [P_GOLD, P_CHAMPAGNE],
  [P_AMBER, P_GOLD],
  [P_CHAMPAGNE, P_PINK],
  [P_GOLD, P_WHITE],
  [P_AMBER, P_CORAL],
  [P_GOLD, P_VIOLET],
];

const CONFETTI_CSS = [
  "#ff5fa2",
  "#ffd166",
  "#4fe3ff",
  "#9b7bff",
  "#5cf2b0",
  "#ff8fc7",
  "#fff1c8",
  "#ff7a4d",
] as const;

const RIBBON_CSS = [
  "#ffd166",
  "#ff8fc7",
  "#4fe3ff",
  "#b79bff",
  "#5cf2b0",
  "#ff5fa2",
  "#fff1c8",
] as const;

/** Firecracker spark-string sites (fractions of viewport width), kept near the edges. */
const FOUNTAIN_SITES = [0.07, 0.13, 0.87, 0.93, 0.21, 0.79] as const;

/**
 * Trailing fade: keeps transparent canvas trails without a second layer.
 * Tuned high enough that confetti stays crisp while sparks keep a glow tail.
 */
const FADE_STYLE = "rgba(0,0,0,0.34)";

/* -------------------------------------------------------------------------
 * Small helpers & sprite cache
 * ---------------------------------------------------------------------- */

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function makeGlowSprite(
  rgb: readonly [number, number, number],
): HTMLCanvasElement {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d");
  if (!g) return c;
  const [r, gr, b] = rgb;
  const grad = g.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2,
  );
  grad.addColorStop(0, `rgba(${r},${gr},${b},1)`);
  grad.addColorStop(0.22, `rgba(${r},${gr},${b},0.72)`);
  grad.addColorStop(0.55, `rgba(${r},${gr},${b},0.2)`);
  grad.addColorStop(1, `rgba(${r},${gr},${b},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

interface PaletteEntry {
  css: string;
  glow: HTMLCanvasElement;
}

interface SpritePalette {
  entries: PaletteEntry[];
  white: HTMLCanvasElement;
}

// Lazy, created on first engine init (inside useEffect -> never on the server).
let spritePalette: SpritePalette | null = null;

function getPalette(): SpritePalette {
  if (spritePalette) return spritePalette;
  const entries = PALETTE_RGB.map((rgb) => ({
    css: `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`,
    glow: makeGlowSprite(rgb),
  }));
  spritePalette = {
    entries,
    white: makeGlowSprite([255, 250, 240]),
  };
  return spritePalette;
}

/* -------------------------------------------------------------------------
 * Pool object shapes (recycled, never allocated per frame)
 * ---------------------------------------------------------------------- */

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  age: number;
  size: number;
  drag: number;
  gravity: number;
  color: string;
  kind: number;
  alpha: number;
  streak: number;
  /** 0 = no glitter; otherwise the twinkle phase offset. */
  glitter: number;
  twinkle: number;
}

interface Rocket {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  targetY: number;
  fuse: number;
  combo: number;
  accent: number;
  type: number;
  power: number;
  trailAcc: number;
}

interface Flash {
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  alpha: number;
  glow: HTMLCanvasElement;
}

interface Fountain {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  acc: number;
  crackleAcc: number;
  colorIdx: number;
  accentIdx: number;
  power: number;
}

interface Confetti {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  color: string;
  kind: number;
  angle: number;
  spin: number;
  tumble: number;
  tumbleRate: number;
  phase: number;
  freq: number;
  amp: number;
  /** Ribbon length (paper pieces leave this at 0). */
  len: number;
  age: number;
}

interface Ember {
  x: number;
  y: number;
  vy: number;
  phase: number;
  freq: number;
  amp: number;
  size: number;
  life: number;
  maxLife: number;
  alpha: number;
  twinkle: number;
  glow: HTMLCanvasElement;
}

interface FireworksEngine {
  triggerFinale: () => void;
  destroy: () => void;
}

function makeSpark(): Spark {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    maxLife: 1,
    age: 0,
    size: 1,
    drag: 0,
    gravity: 0,
    color: "#fff",
    kind: K_TRAIL,
    alpha: 1,
    streak: 0.032,
    glitter: 0,
    twinkle: 24,
  };
}

function makeRocket(): Rocket {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    gravity: 0,
    targetY: 0,
    fuse: 0,
    combo: 0,
    accent: 0,
    type: B_PEONY,
    power: 1,
    trailAcc: 0,
  };
}

function makeFlash(): Flash {
  return {
    x: 0,
    y: 0,
    radius: 0,
    life: 0,
    maxLife: 1,
    alpha: 1,
    glow: {} as HTMLCanvasElement,
  };
}

function makeFountain(): Fountain {
  return {
    x: 0,
    y: 0,
    life: 0,
    maxLife: 1,
    acc: 0,
    crackleAcc: 0,
    colorIdx: 0,
    accentIdx: 0,
    power: 1,
  };
}

function makeConfetti(): Confetti {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    w: 0,
    h: 0,
    color: "#fff",
    kind: C_PAPER,
    angle: 0,
    spin: 0,
    tumble: 0,
    tumbleRate: 0,
    phase: 0,
    freq: 0,
    amp: 0,
    len: 0,
    age: 0,
  };
}

function makeEmber(glow: HTMLCanvasElement): Ember {
  return {
    x: 0,
    y: 0,
    vy: 0,
    phase: 0,
    freq: 0,
    amp: 0,
    size: 0,
    life: 0,
    maxLife: 1,
    alpha: 0,
    twinkle: 1,
    glow,
  };
}

/* -------------------------------------------------------------------------
 * Engine
 * ---------------------------------------------------------------------- */

function createFireworksEngine(
  canvas: HTMLCanvasElement,
  celebrate: boolean,
  onBurst?: () => void,
): FireworksEngine {
  const rawCtx = canvas.getContext("2d", { alpha: true, desynchronized: true });
  if (!rawCtx) {
    return { triggerFinale() {}, destroy() {} };
  }
  // Widened explicitly so hoisted helper functions see a non-null context.
  const ctx: CanvasRenderingContext2D = rawCtx;

  const palette = getPalette();
  const entries = palette.entries;
  const whiteGlow = palette.white;
  const rand = Math.random;

  const celebrateMode = celebrate;
  const lowPower =
    (navigator.hardwareConcurrency || 8) <= 4 || window.innerWidth < 720;

  const maxSparks = lowPower ? 800 : 1500;
  const maxRockets = lowPower ? 6 : 10;
  const maxFlashes = lowPower ? 12 : 16;
  const maxFountains = lowPower ? 1 : 2;
  const maxConfetti = lowPower ? 48 : 84;
  const maxRibbons = lowPower ? 3 : 4;
  const maxEmbers = lowPower ? 10 : 18;
  const dens = lowPower ? 0.52 : 0.78;

  // Pools: allocated once, recycled forever.
  const sparks: Spark[] = new Array(maxSparks);
  for (let i = 0; i < maxSparks; i++) sparks[i] = makeSpark();
  let sparkCount = 0;

  const rockets: Rocket[] = new Array(maxRockets);
  for (let i = 0; i < maxRockets; i++) rockets[i] = makeRocket();
  let rocketCount = 0;

  const flashes: Flash[] = new Array(maxFlashes);
  for (let i = 0; i < maxFlashes; i++) flashes[i] = makeFlash();
  let flashCount = 0;

  const fountains: Fountain[] = new Array(maxFountains);
  for (let i = 0; i < maxFountains; i++) fountains[i] = makeFountain();
  let fountainCount = 0;

  const confetti: Confetti[] = new Array(maxConfetti);
  for (let i = 0; i < maxConfetti; i++) confetti[i] = makeConfetti();
  let confettiCount = 0;

  const embers: Ember[] = new Array(maxEmbers);
  for (let i = 0; i < maxEmbers; i++) embers[i] = makeEmber(entries[P_GOLD].glow);
  const emberCount = maxEmbers;

  // Sizing / timing state
  let width = 1;
  let height = 1;
  let dpr = 1;
  let unit = 1;
  let hasSize = false;
  let destroyed = false;

  let clock = 0;
  let lastCueAt = -100;
  let burstSeed = 0;

  // Schedules
  let nextLaunchAt = 0;
  let nextFountainAt = 0;
  let nextConfettiAt = 0;
  let nextRibbonAt = 0;
  let finaleEndAt = -1;
  let nextFinaleLaunchAt = 0;
  let confettiSurgeUntil = -1;

  let reduced = false;
  const mq =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  if (mq) reduced = mq.matches;

  let rafId = 0;
  let lastTs = 0;
  let running = false;

  /* ---------------------------------------------------------------------
   * Sizing
   * ------------------------------------------------------------------ */

  function clearCanvas(): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function applyResize(): void {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width || window.innerWidth || 1);
    const cssH = Math.max(1, rect.height || window.innerHeight || 1);

    // Fireworks are soft luminous particles, so rendering at CSS resolution
    // (1x, not Retina 1.5–2x) looks practically identical and cuts canvas
    // fill-rate by 2–4×. Very large displays are scaled down further.
    let nextDpr = Math.min(window.devicePixelRatio || 1, lowPower ? 0.85 : 1);
    const area = cssW * cssH;
    const maxPixels = lowPower ? 1.0e6 : 2.0e6;
    if (area > 0 && area * nextDpr * nextDpr > maxPixels) {
      nextDpr = Math.max(0.6, Math.sqrt(maxPixels / area));
    }

    if (
      hasSize &&
      Math.abs(cssW - width) < 0.5 &&
      Math.abs(cssH - height) < 0.5 &&
      Math.abs(nextDpr - dpr) < 0.01
    ) {
      return;
    }

    const prevW = width;
    const prevH = height;

    width = cssW;
    height = cssH;
    dpr = nextDpr;
    unit = clamp(Math.min(width, height) / 900, 0.62, 1.22);

    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (hasSize) {
      const sx = width / prevW;
      const sy = height / prevH;

      for (let i = 0; i < sparkCount; i++) {
        const p = sparks[i];
        p.x *= sx;
        p.y *= sy;
      }
      for (let i = 0; i < rocketCount; i++) {
        const r = rockets[i];
        r.x *= sx;
        r.y *= sy;
        r.targetY *= sy;
        r.vy *= sy;
        r.vx *= sx;
      }
      for (let i = 0; i < flashCount; i++) {
        const f = flashes[i];
        f.x *= sx;
        f.y *= sy;
      }
      for (let i = 0; i < confettiCount; i++) {
        const c = confetti[i];
        c.x *= sx;
        c.y *= sy;
      }
      for (let i = 0; i < emberCount; i++) {
        const e = embers[i];
        e.x *= sx;
        e.y *= sy;
      }
      for (let i = 0; i < fountainCount; i++) {
        const f = fountains[i];
        f.x *= sx;
        f.y = height - 4;
      }
    }

    hasSize = true;
    if (reduced) drawReducedFrame();
  }

  /* ---------------------------------------------------------------------
   * Audio cue (throttled even if the parent also throttles)
   * ------------------------------------------------------------------ */

  function notifyBurst(): void {
    if (!onBurst) return;
    if (clock - lastCueAt < 0.11) return;
    lastCueAt = clock;
    try {
      onBurst();
    } catch {
      // Never let an audio callback break the visual loop.
    }
  }

  /* ---------------------------------------------------------------------
   * Pool spawn helpers
   * ------------------------------------------------------------------ */

  function addSpark(
    x: number,
    y: number,
    vx: number,
    vy: number,
    color: string,
    life: number,
    size: number,
    drag: number,
    gravity: number,
    kind: number,
    alpha: number,
    streak: number,
    glitter: number,
    twinkle: number,
  ): void {
    if (sparkCount >= maxSparks) return;
    const p = sparks[sparkCount++];
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.maxLife = life;
    p.age = 0;
    p.size = size * unit;
    p.drag = drag;
    p.gravity = gravity * unit;
    p.color = color;
    p.kind = kind;
    p.alpha = alpha;
    p.streak = streak;
    p.glitter = glitter;
    p.twinkle = twinkle;
  }

  function addFlash(
    x: number,
    y: number,
    glow: HTMLCanvasElement,
    radius: number,
    life: number,
    alpha: number,
  ): void {
    if (flashCount >= maxFlashes) return;
    const f = flashes[flashCount++];
    f.x = x;
    f.y = y;
    f.glow = glow;
    f.radius = radius;
    f.life = life;
    f.maxLife = life;
    f.alpha = alpha;
  }

  /* ---------------------------------------------------------------------
   * Shells (explosions)
   * ------------------------------------------------------------------ */

  function explode(
    x: number,
    y: number,
    type: number,
    primaryIdx: number,
    accentIdx: number,
    power: number,
  ): void {
    const p = power;
    const primary = entries[primaryIdx];
    const accent = entries[accentIdx];

    addFlash(x, y, primary.glow, (150 + 72 * p) * unit, 0.36 + rand() * 0.12, 0.5);
    notifyBurst();

    switch (type) {
      case B_CHRYS: {
        // Long, trailing chrysanthemum with a contrasting pistil.
        const n = Math.round((64 + rand() * 24) * dens);
        const speed = (136 + rand() * 36) * p * unit;
        const life0 = 1.5 + rand() * 0.45;
        for (let i = 0; i < n; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.48 + 0.52 * Math.sqrt(rand()));
          const css = rand() < 0.24 ? accent.css : primary.css;
          const glitter = rand() < 0.3 ? rand() * TAU + 0.01 : 0;
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            css,
            life0 * (0.76 + rand() * 0.34),
            2.0 + rand() * 1.0,
            1.38,
            80,
            K_TRAIL,
            0.9,
            0.09,
            glitter,
            24 + rand() * 26,
          );
        }
        const core = Math.round(14 * dens);
        for (let i = 0; i < core; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.18 + rand() * 0.22);
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            accent.css,
            0.82 + rand() * 0.3,
            1.9 + rand() * 0.7,
            1.3,
            42,
            K_TRAIL,
            0.92,
            0.05,
            0,
            0,
          );
        }
        break;
      }

      case B_WILLOW: {
        // Slowly drooping golden fronds; long canvas trails do the heavy lifting.
        const n = Math.round((48 + rand() * 18) * dens);
        const speed = (92 + rand() * 38) * p * unit;
        const life0 = 2.1 + rand() * 0.7;
        const goldish =
          primaryIdx === P_GOLD ||
          primaryIdx === P_AMBER ||
          primaryIdx === P_CHAMPAGNE;
        const mainIdx = goldish
          ? primaryIdx
          : rand() < 0.7
            ? P_GOLD
            : rand() < 0.6
              ? P_AMBER
              : primaryIdx;
        const main = entries[mainIdx];
        const tip = goldish || rand() < 0.6 ? entries[P_CHAMPAGNE] : accent;
        for (let i = 0; i < n; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.52 + 0.48 * Math.sqrt(rand()));
          const glitter = rand() < 0.24 ? rand() * TAU + 0.01 : 0;
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            rand() < 0.16 ? tip.css : main.css,
            life0 * (0.78 + rand() * 0.34),
            1.8 + rand() * 0.9,
            0.45,
            118,
            K_WILLOW,
            0.93,
            0.15,
            glitter,
            22 + rand() * 22,
          );
        }
        const core = Math.round(12 * dens);
        for (let i = 0; i < core; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.2 + rand() * 0.22);
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            tip.css,
            0.8 + rand() * 0.3,
            1.8 + rand() * 0.6,
            1.2,
            46,
            K_TRAIL,
            0.92,
            0.05,
            0,
            0,
          );
        }
        break;
      }

      case B_CRACKLE: {
        // Coloured shell wrapped in a dense cloud of flickering white crackle flecks.
        const nBase = Math.round((34 + rand() * 16) * dens);
        const speed = (122 + rand() * 38) * p * unit;
        for (let i = 0; i < nBase; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.5 + 0.5 * Math.sqrt(rand()));
          const css = rand() < 0.28 ? accent.css : primary.css;
          const glitter = rand() < 0.4 ? rand() * TAU + 0.01 : 0;
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            css,
            1.0 + rand() * 0.45,
            1.9 + rand() * 0.9,
            1.25,
            55,
            K_TRAIL,
            0.9,
            0.085,
            glitter,
            26 + rand() * 24,
          );
        }
        const nCrackle = Math.round((76 + rand() * 38) * dens);
        const gold = entries[P_CHAMPAGNE].css;
        const white = entries[P_WHITE].css;
        for (let i = 0; i < nCrackle; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.24 + 0.86 * Math.sqrt(rand()));
          const pick = rand();
          const css = pick < 0.5 ? gold : pick < 0.8 ? white : accent.css;
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            css,
            0.42 + rand() * 0.66,
            1.25 + rand() * 0.95,
            2.3,
            50,
            K_CRACKLE,
            1,
            0.03,
            rand() * TAU + 0.01,
            26 + rand() * 36,
          );
        }
        break;
      }

      case B_RING: {
        // Two-tone split ring plus a small inner pistil.
        const n = Math.max(24, Math.round(56 * dens));
        const speed = (205 + rand() * 32) * p * unit;
        const rot = rand() * TAU;
        for (let i = 0; i < n; i++) {
          const ang = rot + (i / n) * TAU + (rand() - 0.5) * 0.05;
          const sp = speed * (0.93 + rand() * 0.12);
          const css =
            Math.cos(ang - rot) > 0 ? primary.css : accent.css;
          const glitter = rand() < 0.16 ? rand() * TAU + 0.01 : 0;
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            css,
            1.3 + rand() * 0.35,
            2.0 + rand() * 0.85,
            1.5,
            62,
            K_TRAIL,
            0.93,
            0.085,
            glitter,
            26 + rand() * 20,
          );
        }
        const core = Math.round(18 * dens);
        for (let i = 0; i < core; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.16 + rand() * 0.24);
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            rand() < 0.5 ? accent.css : entries[P_WHITE].css,
            0.85 + rand() * 0.35,
            1.8 + rand() * 0.7,
            1.4,
            48,
            K_TRAIL,
            0.92,
            0.05,
            0,
            0,
          );
        }
        break;
      }

      case B_PALM: {
        // Few thick fronds rather than a full sphere.
        const arms = Math.max(7, Math.round((9 + rand() * 4) * dens));
        const rot = rand() * TAU;
        const speed = (166 + rand() * 42) * p * unit;
        const perArm = lowPower ? 3 : 4;
        for (let a = 0; a < arms; a++) {
          const ang = rot + (a / arms) * TAU + (rand() - 0.5) * 0.22;
          const armLife = 1.35 + rand() * 0.45;
          for (let k = 0; k < perArm; k++) {
            const sp = speed * (1 - k * 0.16) * (0.94 + rand() * 0.1);
            const jitter = (rand() - 0.5) * 0.07;
            const a2 = ang + jitter;
            addSpark(
              x,
              y,
              Math.cos(a2) * sp,
              Math.sin(a2) * sp,
              k === perArm - 1 && rand() < 0.55 ? accent.css : primary.css,
              armLife * (1 - k * 0.08),
              2.5 + rand() * 1.2,
              0.72,
              92,
              K_TRAIL,
              0.9,
              0.085,
              rand() < 0.3 ? rand() * TAU + 0.01 : 0,
              22 + rand() * 20,
            );
          }
        }
        break;
      }

      case B_PEONY:
      default: {
        const n = Math.round((56 + rand() * 24) * dens);
        const speed = (150 + rand() * 38) * p * unit;
        const life0 = 1.2 + rand() * 0.4;
        for (let i = 0; i < n; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.42 + 0.58 * Math.sqrt(rand()));
          const css = rand() < 0.16 ? accent.css : primary.css;
          const glitter = rand() < 0.13 ? rand() * TAU + 0.01 : 0;
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            css,
            life0 * (0.72 + rand() * 0.4),
            2.0 + rand() * 1.15,
            1.06,
            58,
            K_TRAIL,
            0.92,
            0.075,
            glitter,
            26 + rand() * 24,
          );
        }
        const core = Math.round(16 * dens);
        for (let i = 0; i < core; i++) {
          const ang = rand() * TAU;
          const sp = speed * (0.2 + rand() * 0.2);
          addSpark(
            x,
            y,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            accent.css,
            0.78 + rand() * 0.35,
            1.9 + rand() * 0.7,
            1.3,
            40,
            K_TRAIL,
            0.92,
            0.05,
            0,
            0,
          );
        }
        break;
      }
    }
  }

  /* ---------------------------------------------------------------------
   * Launchers
   * ------------------------------------------------------------------ */

  function launchRocket(finale: boolean): void {
    if (rocketCount >= maxRockets) return;

    const apexFrac = finale ? 0.1 + rand() * 0.3 : 0.16 + rand() * 0.31;
    const apexY = height * apexFrac;
    const startY = height + 10;
    const rise = Math.max(80, startY - apexY);
    const flight =
      (finale ? 0.95 + rand() * 0.32 : 1.04 + rand() * 0.4) *
      (height < 600 ? 0.86 : 1);
    const gravity = (2 * rise) / (flight * flight);
    const vy = (-2 * rise) / flight;
    const x0 = width * (0.07 + rand() * 0.86);
    const drift = (rand() - 0.5) * width * 0.24;
    const targetX = clamp(x0 + drift, width * 0.05, width * 0.95);
    const vx = (targetX - x0) / flight;

    const combo = COMBOS[(rand() * COMBOS.length) | 0];
    let ci = combo[0];
    let ai = combo[1];

    let type: number;
    const r = rand();
    if (finale) {
      type =
        r < 0.22
          ? B_CHRYS
          : r < 0.4
            ? B_CRACKLE
            : r < 0.58
              ? B_WILLOW
              : r < 0.72
                ? B_RING
                : r < 0.86
                  ? B_PALM
                  : B_PEONY;
    } else {
      type =
        r < 0.25
          ? B_PEONY
          : r < 0.47
            ? B_CHRYS
            : r < 0.63
              ? B_WILLOW
              : r < 0.77
                ? B_CRACKLE
                : r < 0.9
                  ? B_RING
                  : B_PALM;
    }

    if (type === B_WILLOW && rand() < 0.7) {
      const wc = WILLOW_COMBOS[(rand() * WILLOW_COMBOS.length) | 0];
      ci = wc[0];
      ai = wc[1];
    }

    const power = finale ? 1.16 + rand() * 0.27 : 0.86 + rand() * 0.22;
    const rocket = rockets[rocketCount++];
    rocket.x = x0;
    rocket.y = startY;
    rocket.vx = vx;
    rocket.vy = vy;
    rocket.gravity = gravity;
    rocket.targetY = apexY;
    rocket.fuse = flight + 0.09;
    rocket.combo = ci;
    rocket.accent = ai;
    rocket.type = type;
    rocket.power = power;
    rocket.trailAcc = 0;
  }

  function launchFountain(): void {
    if (fountainCount >= maxFountains) return;

    let site: number = FOUNTAIN_SITES[(rand() * FOUNTAIN_SITES.length) | 0];
    for (let tries = 0; tries < 3; tries++) {
      let clash = false;
      for (let i = 0; i < fountainCount; i++) {
        if (Math.abs(fountains[i].x / width - site) < 0.05) {
          clash = true;
          break;
        }
      }
      if (!clash) break;
      site = FOUNTAIN_SITES[(rand() * FOUNTAIN_SITES.length) | 0];
    }

    const combo = COMBOS[(rand() * COMBOS.length) | 0];
    const f = fountains[fountainCount++];
    f.x = width * site + (rand() - 0.5) * width * 0.02;
    f.y = height - 4;
    f.maxLife = 0.95 + rand() * 0.55;
    f.life = f.maxLife;
    f.acc = 0;
    f.crackleAcc = 0;
    f.colorIdx = combo[0] === P_WHITE ? P_GOLD : combo[0];
    f.accentIdx = combo[1];
    f.power = 0.9 + rand() * 0.25;
  }

  /* ---------------------------------------------------------------------
   * Confetti spawners
   * ------------------------------------------------------------------ */

  function spawnPaperConfetti(): void {
    if (confettiCount >= maxConfetti) return;
    const c = confetti[confettiCount++];
    const fallScale = 0.82 + 0.36 * unit;
    c.kind = C_PAPER;
    c.x = rand() * width;
    c.y = -18 - rand() * 40;
    c.vy = (60 + rand() * 55) * fallScale;
    c.vx = (rand() - 0.5) * 22;
    c.w = (5 + rand() * 4.5) * unit;
    c.h = (2.6 + rand() * 2.4) * unit;
    c.color = CONFETTI_CSS[(rand() * CONFETTI_CSS.length) | 0];
    c.angle = rand() * TAU;
    c.spin = (rand() - 0.5) * 3.2;
    c.tumble = rand() * TAU;
    c.tumbleRate = 1.4 + rand() * 1.8;
    c.phase = rand() * TAU;
    c.freq = 0.32 + rand() * 0.42;
    c.amp = (10 + rand() * 18) * unit;
    c.len = 0;
    c.age = 0;
  }

  function spawnRibbon(): void {
    if (confettiCount >= maxConfetti) return;
    let activeRibbons = 0;
    for (let i = 0; i < confettiCount; i++) {
      if (confetti[i].kind === C_RIBBON) activeRibbons++;
    }
    if (activeRibbons >= maxRibbons) return;

    const c = confetti[confettiCount++];
    c.kind = C_RIBBON;
    c.x = rand() * width;
    c.y = -30 - rand() * 30;
    c.vy = (52 + rand() * 30) * (0.85 + 0.3 * unit);
    c.vx = (rand() - 0.5) * 16;
    c.w = 0;
    c.h = (3.0 + rand() * 1.3) * unit; // ribbon stroke width
    c.color = RIBBON_CSS[(rand() * RIBBON_CSS.length) | 0];
    c.angle = rand() * TAU;
    c.spin = (rand() - 0.5) * 0.7;
    c.tumble = 0;
    c.tumbleRate = 0;
    c.phase = rand() * TAU;
    c.freq = 0.3 + rand() * 0.3;
    c.amp = (10 + rand() * 14) * unit;
    c.len = (12 + rand() * 12) * unit;
    c.age = 0;
  }

  function respawnEmber(e: Ember, initial: boolean): void {
    e.x = rand() * width;
    e.maxLife = 4.5 + rand() * 4.5;
    if (initial) {
      e.y = height * (0.48 + rand() * 0.5);
      e.life = e.maxLife * (0.2 + rand() * 0.8);
    } else {
      e.y = height * (0.88 + rand() * 0.14);
      e.life = e.maxLife;
    }
    e.vy = -(10 + rand() * 24) * unit;
    e.amp = (7 + rand() * 18) * unit;
    e.freq = 0.35 + rand() * 0.85;
    e.phase = rand() * TAU;
    e.size = (7 + rand() * 15) * unit;
    // Kept low because additive trails/sprite reuse amplify steady glow.
    e.alpha = 0.055 + rand() * 0.075;
    e.twinkle = 0.8 + rand() * 2.2;
    const r = rand();
    const ci =
      r < 0.5
        ? P_GOLD
        : r < 0.68
          ? P_CHAMPAGNE
          : r < 0.8
            ? P_PINK
            : r < 0.9
              ? P_CYAN
              : P_WHITE;
    e.glow = entries[ci].glow;
  }

  /* ---------------------------------------------------------------------
   * Schedules
   * ------------------------------------------------------------------ */

  function startFinale(duration: number, immediate: boolean): void {
    const t = clock;
    finaleEndAt =
      t + duration * (lowPower ? 0.76 : 1) * (0.94 + rand() * 0.18);
    nextFinaleLaunchAt = t + 0.05;
    confettiSurgeUntil = Math.max(confettiSurgeUntil, t + 0.6);
    if (immediate) {
      launchRocket(true);
      launchRocket(true);
      launchRocket(true);
      nextFountainAt = t + 0.02;
    } else {
      nextFountainAt = t + 0.24;
    }
  }

  function initSchedules(): void {
    clock = 0;
    finaleEndAt = -1;
    confettiSurgeUntil = -1;
    nextLaunchAt = 0.14;
    nextConfettiAt = 0.05;
    nextRibbonAt = 0.9;
    nextFountainAt = 3.2;
    if (celebrateMode) startFinale(0.9, false);
  }

  /* ---------------------------------------------------------------------
   * Update + draw passes (all inside a frame; no allocations)
   * ------------------------------------------------------------------ */

  function updateEmbers(dt: number): void {
    for (let i = 0; i < emberCount; i++) {
      const e = embers[i];
      e.life -= dt;
      if (e.life <= 0) {
        respawnEmber(e, false);
        continue;
      }
      e.phase += e.freq * dt;
      e.x += (e.vy * 0.18 + Math.cos(e.phase) * e.amp * e.freq * 1.5) * dt;
      e.y += e.vy * dt;
      if (e.x < -30) e.x += width + 60;
      else if (e.x > width + 30) e.x -= width + 60;

      const ageFrac = clamp(1 - e.life / e.maxLife, 0, 1);
      const env = Math.sin(Math.PI * ageFrac);
      const tw = 0.72 + 0.28 * Math.sin(ageFrac * e.maxLife * e.twinkle + e.phase * 2);
      const a = env * e.alpha * tw;
      if (a <= 0.002) continue;
      const s = e.size * (0.85 + 0.3 * env);
      ctx.globalAlpha = a;
      ctx.drawImage(e.glow, e.x - s, e.y - s, s * 2, s * 2);
    }
  }

  function updateRockets(dt: number): void {
    for (let i = 0; i < rocketCount; i++) {
      const r = rockets[i];
      r.vy += r.gravity * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.fuse -= dt;

      // Spark trail (short-lived embers that follow the shell)
      r.trailAcc += dt;
      let guard = 0;
      while (r.trailAcc >= 0.014 && guard < 4) {
        r.trailAcc -= 0.014;
        guard++;
        const pick = rand();
        const col =
          pick < 0.5
            ? entries[P_CHAMPAGNE].css
            : pick < 0.82
              ? entries[P_GOLD].css
              : entries[r.combo].css;
        addSpark(
          r.x + (rand() - 0.5) * 2.4,
          r.y + (rand() - 0.5) * 2.4,
          -r.vx * 0.06 + (rand() - 0.5) * 20 * unit,
          -r.vy * 0.07 + (rand() - 0.5) * 20 * unit + 16 * unit,
          col,
          0.28 + rand() * 0.28,
          1.3 + rand() * 0.65,
          1.3,
          30,
          K_TRAIL,
          0.78,
          0.065,
          0,
          0,
        );
      }

      // Head streak + glow
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = "#fff3d6";
      ctx.lineWidth = 3.0 * unit;
      ctx.beginPath();
      ctx.moveTo(r.x - r.vx * 0.045, r.y - r.vy * 0.045);
      ctx.lineTo(r.x, r.y);
      ctx.stroke();

      const gs = 15 * unit;
      ctx.globalAlpha = 0.3;
      ctx.drawImage(whiteGlow, r.x - gs, r.y - gs, gs * 2, gs * 2);

      if (r.vy >= -6 || r.y <= r.targetY || r.fuse <= 0) {
        explode(
          clamp(r.x, width * 0.03, width * 0.97),
          Math.max(height * 0.05, r.y),
          r.type,
          r.combo,
          r.accent,
          r.power,
        );
        rocketCount--;
        if (i !== rocketCount) {
          const moved = rockets[rocketCount];
          rockets[rocketCount] = r;
          rockets[i] = moved;
        }
        i--;
      }
    }
  }

  function updateFountains(dt: number): void {
    for (let i = 0; i < fountainCount; i++) {
      const f = fountains[i];
      f.life -= dt;
      if (f.life <= 0) {
        fountainCount--;
        if (i !== fountainCount) {
          const moved = fountains[fountainCount];
          fountains[fountainCount] = f;
          fountains[i] = moved;
        }
        i--;
        continue;
      }

      const frac = f.life / f.maxLife;

      // Warm source glow at the base (kept subtle; additive trails accumulate it)
      const gs = (30 + 24 * frac) * unit * f.power;
      ctx.globalAlpha = 0.035 + 0.075 * frac;
      ctx.drawImage(
        entries[f.colorIdx].glow,
        f.x - gs,
        f.y - gs * 1.15 - 4 * unit,
        gs * 2,
        gs * 2.3,
      );

      f.acc += dt;
      let guard = 0;
      while (f.acc >= 0.008 && guard < 4) {
        f.acc -= 0.008;
        guard++;
        const ang = -Math.PI / 2 + (rand() - 0.5) * 1.05;
        const sp =
          (150 + rand() * 320) * unit * f.power * (0.55 + 0.45 * frac);
        const pick = rand();
        const css =
          pick < 0.45
            ? entries[P_CHAMPAGNE].css
            : pick < 0.65
              ? entries[P_WHITE].css
              : pick < 0.85
                ? entries[f.colorIdx].css
                : entries[f.accentIdx].css;
        const glitter = rand() < 0.3 ? rand() * TAU + 0.01 : 0;
        addSpark(
          f.x + (rand() - 0.5) * 6 * unit,
          f.y + (rand() - 0.5) * 3,
          Math.cos(ang) * sp,
          Math.sin(ang) * sp,
          css,
          0.38 + rand() * 0.55,
          1.35 + rand() * 0.95,
          0.9,
          560,
          K_TRAIL,
          0.9,
          0.075,
          glitter,
          30 + rand() * 30,
        );
      }

      // Occasional crackling pops along the string
      f.crackleAcc += dt;
      let pops = 0;
      while (f.crackleAcc >= 0.09 && pops < 2) {
        f.crackleAcc -= 0.09;
        pops++;
        const n = 2 + ((rand() * 3) | 0);
        for (let k = 0; k < n; k++) {
          const ang = -Math.PI / 2 + (rand() - 0.5) * 1.7;
          const sp = (110 + rand() * 170) * unit * f.power;
          addSpark(
            f.x + (rand() - 0.5) * 8 * unit,
            f.y - 8 * unit,
            Math.cos(ang) * sp,
            Math.sin(ang) * sp,
            entries[P_WHITE].css,
            0.18 + rand() * 0.22,
            1.3 + rand() * 0.85,
            2.0,
            220,
            K_CRACKLE,
            1,
            0.02,
            rand() * TAU + 0.01,
            40 + rand() * 30,
          );
        }
      }
    }
  }

  function updateFlashes(dt: number): void {
    for (let i = 0; i < flashCount; i++) {
      const f = flashes[i];
      f.life -= dt;
      if (f.life <= 0) {
        flashCount--;
        if (i !== flashCount) {
          const moved = flashes[flashCount];
          flashes[flashCount] = f;
          flashes[i] = moved;
        }
        i--;
        continue;
      }
      const t = 1 - f.life / f.maxLife;
      const grow = 1 - (1 - t) * (1 - t);
      const rad = f.radius * (0.5 + 0.7 * grow);
      const a = f.alpha * (1 - t) * (1 - t);
      ctx.globalAlpha = a;
      ctx.drawImage(f.glow, f.x - rad, f.y - rad, rad * 2, rad * 2);
      const cr = rad * 0.45;
      ctx.globalAlpha = a * 0.8;
      ctx.drawImage(whiteGlow, f.x - cr, f.y - cr, cr * 2, cr * 2);
    }
  }

  function updateSparks(dt: number): void {
    for (let i = 0; i < sparkCount; i++) {
      const p = sparks[i];
      p.age += dt;
      p.life -= dt;
      if (p.life <= 0) {
        sparkCount--;
        if (i !== sparkCount) {
          const moved = sparks[sparkCount];
          sparks[sparkCount] = p;
          sparks[i] = moved;
        }
        i--;
        continue;
      }

      const damp = 1 - p.drag * dt;
      p.vx *= damp;
      p.vy = p.vy * damp + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      if (
        p.y > height + 36 ||
        p.y < -90 ||
        p.x < -50 ||
        p.x > width + 50
      ) {
        sparkCount--;
        if (i !== sparkCount) {
          const moved = sparks[sparkCount];
          sparks[sparkCount] = p;
          sparks[i] = moved;
        }
        i--;
        continue;
      }

      const t = p.life / p.maxLife;
      const fade = t * (1.35 - 0.35 * t);

      if (p.kind === K_CRACKLE) {
        const tw = Math.sin(p.age * p.twinkle + p.glitter);
        if (tw < -0.25) continue;
        const fl = 0.5 + 0.5 * tw;
        const w = p.size * (0.55 + 0.6 * fl) * (0.55 + 0.45 * t);
        ctx.globalAlpha = p.alpha * fade * (0.35 + 0.65 * fl);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - w * 0.5, p.y - w * 0.5, w, w);
        continue;
      }

      if (p.glitter > 0 && t < 0.55) {
        // Glitter tails break into flickering sparkles for the last half of life.
        const tw = Math.sin(p.age * p.twinkle + p.glitter);
        if (tw < 0.1) continue;
        const w = p.size * (0.55 + 0.7 * tw);
        ctx.globalAlpha = p.alpha * fade * (0.4 + 0.6 * tw);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x - w * 0.5, p.y - w * 0.5, w, w);
        continue;
      }

      let ex = p.vx * p.streak;
      let ey = p.vy * p.streak;
      if (ex * ex + ey * ey < 0.49) {
        // Guarantee a visible glowing tip when the spark has nearly stopped.
        ex = 0.7;
        ey = 0;
      }
      ctx.globalAlpha = p.alpha * fade;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size * (0.55 + 0.45 * t);
      ctx.beginPath();
      ctx.moveTo(p.x - ex, p.y - ey);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
  }

  function updateConfetti(dt: number): void {
    for (let i = 0; i < confettiCount; i++) {
      const c = confetti[i];
      c.age += dt;
      c.y += c.vy * dt;
      c.x += c.vx * dt;
      c.phase += c.freq * dt * TAU;
      if (c.y > height + 36 || c.x < -90 || c.x > width + 90) {
        confettiCount--;
        if (i !== confettiCount) {
          const moved = confetti[confettiCount];
          confetti[confettiCount] = c;
          confetti[i] = moved;
        }
        i--;
        continue;
      }

      const dx = Math.sin(c.phase) * c.amp;
      c.angle += c.spin * dt;

      if (c.kind === C_PAPER) {
        c.tumble += c.tumbleRate * dt;
        const flip = Math.cos(c.tumble);
        if (Math.abs(flip) < 0.12) continue; // edge-on, skip drawing
        ctx.save();
        ctx.translate(c.x + dx, c.y);
        ctx.rotate(c.angle);
        ctx.scale(flip, 1);
        ctx.globalAlpha = 1;
        ctx.fillStyle = c.color;
        ctx.fillRect(-c.w * 0.5, -c.h * 0.5, c.w, c.h);
        ctx.restore();
      } else {
        const curl = Math.sin(c.phase * 1.3) * 2.5 * unit;
        ctx.save();
        ctx.translate(c.x + dx, c.y);
        ctx.rotate(c.angle);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = c.color;
        ctx.lineWidth = c.h;
        ctx.beginPath();
        ctx.moveTo(0, -c.len * 0.5);
        ctx.bezierCurveTo(curl, -c.len * 0.17, -curl, c.len * 0.17, 0, c.len * 0.5);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  /* ---------------------------------------------------------------------
   * Animated frame step
   * ------------------------------------------------------------------ */

  function step(dt: number): void {
    clock += dt;

    // 1) Fade the previous frame towards transparent (keeps luminous trails
    //    without a second canvas, and leaves the page visible underneath).
    ctx.globalCompositeOperation = "destination-out";
    ctx.globalAlpha = 1;
    ctx.fillStyle = FADE_STYLE;
    ctx.fillRect(-2, -2, width + 4, height + 4);

    // 2) Scheduling (celebrate only)
    if (celebrateMode) {
      if (finaleEndAt > 0 && clock >= finaleEndAt) {
        finaleEndAt = -1;
        nextLaunchAt = clock + 0.65 + rand() * 0.5;
        nextFountainAt = clock + 2.8 + rand() * 2.8;
      }

      // After the first half-minute of wall-to-wall celebration, settle into
      // a calmer ambient show so a tab left open all evening doesn't keep a
      // laptop warm. Effects stay visible, just fewer launches per minute.
      const calm = clock > 28;

      if (finaleEndAt > 0) {
        if (clock >= nextFinaleLaunchAt) {
          launchRocket(true);
          if (rand() < (lowPower ? 0.14 : 0.32)) launchRocket(true);
          nextFinaleLaunchAt =
            clock + (0.1 + rand() * 0.12) * (lowPower ? 1.5 : 1);
        }
      } else if (clock >= nextLaunchAt) {
        if (rocketCount < maxRockets) {
          launchRocket(false);
          if (rand() < (calm ? 0.08 : 0.18) && rocketCount < maxRockets) {
            launchRocket(false);
          }
        }
        nextLaunchAt =
          clock +
          (calm
            ? 1.8 + rand() * 1.4
            : rand() < 0.14
              ? 1.8 + rand() * 0.8
              : 0.82 + rand() * 0.72);
      }

      if (clock >= nextFountainAt) {
        if (finaleEndAt > 0) {
          launchFountain();
          nextFountainAt = clock + 0.46 + rand() * 0.3;
        } else {
          launchFountain();
          nextFountainAt =
            clock +
            (calm
              ? 7.5 + rand() * 4.5
              : lowPower
                ? 5.6 + rand() * 3.6
                : 4.0 + rand() * 3.4);
        }
      }

      if (confettiSurgeUntil > clock) {
        if (rand() < (calm ? 0.28 : 0.38) && confettiCount < maxConfetti) {
          spawnPaperConfetti();
        }
        if (rand() < 0.04) spawnRibbon();
      }

      if (clock >= nextConfettiAt) {
        if (confettiCount < maxConfetti) spawnPaperConfetti();
        nextConfettiAt = clock + (calm ? 0.55 + rand() * 0.5 : 0.24 + rand() * 0.26);
      }

      if (clock >= nextRibbonAt) {
        spawnRibbon();
        nextRibbonAt = clock + (calm ? 3.6 + rand() * 2.2 : 1.8 + rand() * 1.4);
      }
    }

    // 3) Additive pass: embers, rockets, spark fountains, flashes, sparks
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    updateEmbers(dt);
    updateRockets(dt);
    updateFountains(dt);
    updateFlashes(dt);
    updateSparks(dt);

    // 4) Solid pass: confetti & streamers
    ctx.globalCompositeOperation = "source-over";
    if (celebrateMode) updateConfetti(dt);

    ctx.globalAlpha = 1;
  }

  /* ---------------------------------------------------------------------
   * Reduced-motion: static, low-particle celebration (no flashing loop)
   * ------------------------------------------------------------------ */

  function drawReducedFrame(): void {
    if (!hasSize) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);

    let seed = 11 + burstSeed * 173.3;
    const rnd = (): number => {
      seed += 1.618;
      return hash01(seed);
    };

    if (!celebrateMode) {
      // Calm anticipation: a handful of still, warm specks low in the frame.
      ctx.globalCompositeOperation = "lighter";
      const n = lowPower ? 10 : 16;
      for (let i = 0; i < n; i++) {
        const x = rnd() * width;
        const y = height * (0.62 + rnd() * 0.34);
        const r = (5 + rnd() * 11) * unit;
        const glow = entries[(rnd() * 3) | 0].glow;
        ctx.globalAlpha = 0.1 + rnd() * 0.16;
        ctx.drawImage(glow, x - r, y - r, r * 2, r * 2);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      return;
    }

    // Static celebration: a few poster-like bursts, confetti, ribbons, embers.
    const slots: ReadonlyArray<readonly [number, number]> = [
      [0.17, 0.3],
      [0.36, 0.2],
      [0.56, 0.33],
      [0.75, 0.22],
      [0.87, 0.4],
      [0.29, 0.47],
      [0.66, 0.5],
    ];
    const burstCount = width < 720 ? 4 : lowPower ? 5 : 6;
    const shift = burstSeed % slots.length;

    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let b = 0; b < burstCount; b++) {
      const slot = slots[(b + shift) % slots.length];
      const bx = width * (slot[0] + (rnd() - 0.5) * 0.05);
      const by = height * (slot[1] + (rnd() - 0.5) * 0.05);
      const combo = COMBOS[(rnd() * COMBOS.length) | 0];
      const primary = entries[combo[0]];
      const accent = entries[combo[1]];
      const radius = (78 + rnd() * 66) * unit;
      const droop = rnd() < 0.34 ? 0.5 : 0.12;

      ctx.globalAlpha = 0.2;
      const br = radius * 1.7;
      ctx.drawImage(primary.glow, bx - br, by - br, br * 2, br * 2);

      const n = lowPower ? 30 : 44;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * TAU + (rnd() - 0.5) * 0.22;
        const rr = radius * (0.32 + 0.68 * Math.sqrt(rnd()));
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const px = bx + ca * rr;
        const py = by + sa * rr + (rr * rr * droop) / radius;
        const css = rnd() < 0.24 ? accent.css : primary.css;
        ctx.strokeStyle = css;
        ctx.fillStyle = css;
        ctx.globalAlpha = 0.28 + rnd() * 0.3;
        ctx.lineWidth = 1.1 * unit;
        ctx.beginPath();
        ctx.moveTo(
          bx + ca * rr * 0.55,
          by + sa * rr * 0.55 + (rr * rr * droop * 0.3) / radius,
        );
        ctx.lineTo(px, py);
        ctx.stroke();
        const dot = (1.1 + rnd() * 1.5) * unit;
        ctx.globalAlpha = 0.55 + rnd() * 0.35;
        ctx.beginPath();
        ctx.arc(px, py, dot, 0, TAU);
        ctx.fill();
      }
    }

    // Confetti pieces
    ctx.globalCompositeOperation = "source-over";
    const pieces = lowPower ? 26 : 44;
    for (let i = 0; i < pieces; i++) {
      const x = rnd() * width;
      const y = rnd() * height * 0.92;
      const w = (4.5 + rnd() * 5) * unit;
      const h = (2.4 + rnd() * 2.4) * unit;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rnd() * TAU);
      ctx.globalAlpha = 0.5 + rnd() * 0.4;
      ctx.fillStyle = CONFETTI_CSS[(rnd() * CONFETTI_CSS.length) | 0];
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }

    // Curled streamers
    const ribbons = lowPower ? 3 : 5;
    for (let i = 0; i < ribbons; i++) {
      const x = (0.1 + rnd() * 0.8) * width;
      const y = (0.15 + rnd() * 0.75) * height;
      const len = (16 + rnd() * 16) * unit;
      const curl = (4 + rnd() * 5) * unit;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rnd() * TAU);
      ctx.globalAlpha = 0.65 + rnd() * 0.25;
      ctx.strokeStyle = RIBBON_CSS[(rnd() * RIBBON_CSS.length) | 0];
      ctx.lineWidth = (2.4 + rnd() * 1.2) * unit;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(0, -len * 0.5);
      ctx.bezierCurveTo(curl, -len * 0.17, -curl, len * 0.17, 0, len * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    // Soft embers low in the frame
    ctx.globalCompositeOperation = "lighter";
    const eCount = lowPower ? 10 : 18;
    for (let i = 0; i < eCount; i++) {
      const x = rnd() * width;
      const y = height * (0.6 + rnd() * 0.36);
      const r = (5 + rnd() * 12) * unit;
      const glow = entries[(rnd() * entries.length) | 0].glow;
      ctx.globalAlpha = 0.1 + rnd() * 0.16;
      ctx.drawImage(glow, x - r, y - r, r * 2, r * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  /* ---------------------------------------------------------------------
   * Loop control & scene reset
   * ------------------------------------------------------------------ */

  function resetScene(): void {
    sparkCount = 0;
    rocketCount = 0;
    flashCount = 0;
    fountainCount = 0;
    confettiCount = 0;
    clock = 0;
    finaleEndAt = -1;
    confettiSurgeUntil = -1;
    lastCueAt = -100;
    clearCanvas();
    initSchedules();
  }

  function frame(ts: number): void {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    if (lastTs === 0) {
      lastTs = ts;
      return;
    }
    const elapsed = ts - lastTs;
    // Fireworks are trails/glows, not twitch input: ~30fps (24 on low-power
    // devices) stays smooth while halving canvas fill-rate and CPU load.
    const frameMs = lowPower || clock > 32 ? 1000 / 24 : 1000 / 30;
    if (elapsed < frameMs - 2) return;
    lastTs = ts;
    const dt = Math.min(0.055, elapsed / 1000);
    step(dt);
  }

  function startLoop(): void {
    if (running || destroyed || reduced || document.hidden) return;
    running = true;
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
  }

  function stopLoop(): void {
    running = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  /* ---------------------------------------------------------------------
   * Event handlers
   * ------------------------------------------------------------------ */

  const onVisibilityChange = (): void => {
    if (document.hidden) {
      stopLoop();
    } else if (!reduced) {
      startLoop();
    }
  };

  const onMotionChange = (): void => {
    const nowReduced = mq ? mq.matches : false;
    if (nowReduced === reduced) return;
    reduced = nowReduced;
    if (reduced) {
      stopLoop();
      drawReducedFrame();
      if (celebrateMode) notifyBurst();
    } else {
      resetScene();
      startLoop();
    }
  };

  /* ---------------------------------------------------------------------
   * Boot
   * ------------------------------------------------------------------ */

  applyResize();

  for (let i = 0; i < emberCount; i++) respawnEmber(embers[i], true);
  initSchedules();

  if (reduced) {
    drawReducedFrame();
    if (celebrateMode) notifyBurst();
  }

  window.addEventListener("resize", applyResize);
  document.addEventListener("visibilitychange", onVisibilityChange);
  if (mq) {
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onMotionChange);
    } else {
      mq.addListener(onMotionChange);
    }
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(applyResize);
    resizeObserver.observe(canvas);
  }

  if (!reduced) startLoop();

  function triggerFinale(): void {
    if (destroyed) return;
    burstSeed += 1;
    if (reduced) {
      drawReducedFrame();
      if (celebrateMode) notifyBurst();
      return;
    }
    if (!celebrateMode) return;
    if (finaleEndAt < 0) {
      startFinale(1.85, true);
    } else {
      finaleEndAt = Math.max(finaleEndAt, clock + 0.9);
      nextFountainAt = Math.min(nextFountainAt, clock + 0.02);
      launchRocket(true);
    }
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    stopLoop();
    window.removeEventListener("resize", applyResize);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    if (mq) {
      if (typeof mq.removeEventListener === "function") {
        mq.removeEventListener("change", onMotionChange);
      } else {
        mq.removeListener(onMotionChange);
      }
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (hasSize) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  return { triggerFinale, destroy };
}

/* -------------------------------------------------------------------------
 * Component
 * ---------------------------------------------------------------------- */

/**
 * Full-viewport decorative fireworks layer for New Year 2027.
 *
 * - `active && !celebrate` (countdown): only calm glowing embers.
 * - `celebrate`: ambient shells, bottom spark fountains, confetti/streamers.
 * - `burstSignal` increment: heavier multi-burst finale.
 * - The canvas is purely decorative (`aria-hidden`, pointer-events: none);
 *   the parent owns stacking and reduced-motion audio policy.
 */
export default function FireworksCanvas({
  active,
  celebrate,
  burstSignal = 0,
  className,
  onBurst,
}: FireworksCanvasProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<FireworksEngine | null>(null);
  const onBurstRef = useRef<(() => void) | undefined>(onBurst);
  const lastSignalRef = useRef(0);

  useEffect(() => {
    onBurstRef.current = onBurst;
  }, [onBurst]);

  // Engine lifecycle follows active/celebrate; the canvas itself always mounts
  // so the overlay is ready before midnight without hydration-dependent DOM.
  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = createFireworksEngine(canvas, celebrate, () => {
      onBurstRef.current?.();
    });
    engineRef.current = engine;

    return () => {
      if (engineRef.current === engine) engineRef.current = null;
      engine.destroy();
    };
  }, [active, celebrate]);

  // Each increment of burstSignal triggers one finale (once per value).
  useEffect(() => {
    if (!active || !celebrate) return;
    if (burstSignal <= 0 || burstSignal === lastSignalRef.current) return;
    lastSignalRef.current = burstSignal;
    engineRef.current?.triggerFinale();
  }, [active, celebrate, burstSignal]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={
        className
          ? `pointer-events-none absolute inset-0 block h-full w-full ${className}`
          : "pointer-events-none absolute inset-0 block h-full w-full"
      }
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        display: "block",
        pointerEvents: "none",
      }}
    />
  );
}
