/**
 * Single Source of Truth für Premium Nickname-Stile & Avatar-Frames.
 *
 * Alle Consumer (Navbar, PostGrid/PostPreview, PostDetails, Comment,
 * UserList, UserProfile, NotificationBell, Settings, /premium) müssen
 * diese Maps + Helper nutzen statt eigener Farbkarten oder dynamischer
 * Tailwind-Klassen aus der DB (Tailwind-JIT sieht DB-Werte nicht,
 * deshalb Inline-Styles mit backgroundClip:text).
 *
 * This module is intentionally framework-neutral (no `"use client"`, no
 * runtime React import): the pure helpers below are also used by the
 * `profile-theme` / `profile-header` route handlers on the server, where a
 * client module would only expose client references.
 */

import type { CSSProperties } from "react";

export type NicknameStyleType = "solid" | "gradient" | "animated";
export type AnimatedNickValue =
  | "sparkle"
  | "rainbow"
  | "shine"
  | "pulse"
  | "glow"
  | "softshimmer";

export interface NicknameStyle {
  type: NicknameStyleType;
  value: string | string[];
}

export type AvatarFrameType =
  | "glow"
  | "fire"
  | "ice"
  | "emerald"
  | "neon"
  | "gold"
  | "rainbow"
  | "aurora"
  | "toxic"
  | "ember"
  | "frost"
  | "plasma"
  | null;

export const SOLID_COLORS: Record<string, string> = {
  "purple-500": "#a855f7",
  "pink-500": "#ec4899",
  "blue-500": "#3b82f6",
  "emerald-500": "#10b981",
  "teal-500": "#14b8a6",
  "rose-500": "#f43f5e",
  "violet-500": "#8b5cf6",
  "indigo-500": "#6366f1",
  "cyan-500": "#06b6d4",
  "amber-500": "#f59e0b",
  "sky-500": "#0ea5e9",
  "orange-500": "#f97316",
  "yellow-500": "#eab308",
};

export const GRADIENT_COLORS: Record<string, { from: string; to: string }> = {
  "purple-400|pink-600": { from: "#c084fc", to: "#db2777" },
  "blue-400|purple-600": { from: "#60a5fa", to: "#9333ea" },
  "cyan-400|blue-600": { from: "#22d3ee", to: "#2563eb" },
  "teal-400|cyan-600": { from: "#2dd4bf", to: "#0891b2" },
  "rose-400|purple-600": { from: "#fb7185", to: "#9333ea" },
  "amber-400|rose-600": { from: "#fbbf24", to: "#e11d48" },
  "emerald-400|blue-600": { from: "#34d399", to: "#2563eb" },
  "indigo-400|cyan-600": { from: "#818cf8", to: "#0891b2" },
  "violet-400|indigo-600": { from: "#a78bfa", to: "#4f46e5" },
};

export const ANIMATED_GRADIENTS: Record<AnimatedNickValue, string> = {
  sparkle: "linear-gradient(90deg, #818cf8, #ec4899, #a855f7)",
  rainbow: "linear-gradient(90deg, #ef4444, #eab308, #22c55e, #3b82f6, #a855f7)",
  shine: "linear-gradient(90deg, #a855f7, #ffffff, #a855f7)",
  pulse: "linear-gradient(90deg, #a855f7, #ec4899)",
  // New: violet/magenta glow (see ANIM_TEXT_SHADOW) and a slow, low-contrast
  // shimmer that stays readable at small sizes.
  glow: "linear-gradient(90deg, #c4b5fd, #f0abfc, #c4b5fd)",
  softshimmer: "linear-gradient(90deg, #a78bfa, #fbcfe8, #c4b5fd, #a78bfa)",
};

export const ANIM_CLASS: Record<AnimatedNickValue, string> = {
  sparkle: "premium-name-sparkle",
  rainbow: "premium-name-rainbow",
  shine: "premium-name-shine",
  pulse: "premium-name-pulse",
  // The two new effects animate through inline keyframe references
  // (ANIM_INLINE) instead of adding new classes to premium-effects.css, so
  // stored values keep working without a stylesheet change.
  glow: "",
  softshimmer: "",
};

/**
 * Inline `animation` for effects that reuse existing keyframes.
 * Only new effects are listed: stored effects keep their CSS class untouched.
 */
const ANIM_INLINE: Partial<Record<AnimatedNickValue, string>> = {
  glow: "premium-name-pulse 3.2s ease-in-out infinite",
  softshimmer: "premium-name-shine 7s ease infinite",
};

/**
 * Text shadow per animated effect. It is painted from the glyph shape, so it
 * stays visible with `background-clip: text` and a transparent fill.
 */
const ANIM_TEXT_SHADOW: Partial<Record<AnimatedNickValue, string>> = {
  glow: "0 0 10px rgba(196, 181, 253, 0.65), 0 0 24px rgba(240, 171, 252, 0.35)",
};

export const FRAME_CLASS: Record<Exclude<AvatarFrameType, null>, string> = {
  glow: "premium-avatar-frame",
  fire: "premium-frame-fire",
  ice: "premium-frame-ice",
  emerald: "premium-frame-emerald",
  neon: "premium-frame-neon",
  gold: "premium-frame-gold",
  rainbow: "premium-rainbow",
  // Frames added later ship as inline styles (FRAME_STYLE) so they render
  // without touching premium-effects.css.
  aurora: "",
  toxic: "",
  ember: "",
  frost: "",
  plasma: "",
};

/**
 * Inline styles for frames that have no CSS class. Same visual language as
 * the class-based frames: a 2px colored ring plus a soft outer glow.
 * Deliberately static (no animation) so `prefers-reduced-motion` needs no
 * extra handling and nothing can shift layout.
 */
export const FRAME_STYLE: Partial<
  Record<Exclude<AvatarFrameType, null>, CSSProperties>
> = {
  aurora: {
    border: "2px solid rgba(165, 243, 252, 0.85)",
    backgroundImage:
      "linear-gradient(135deg, rgba(56, 189, 248, 0.35), rgba(167, 139, 250, 0.32), rgba(52, 211, 153, 0.32))",
    boxShadow:
      "0 0 8px rgba(56, 189, 248, 0.45), 0 0 22px rgba(167, 139, 250, 0.35)",
  },
  toxic: {
    border: "2px solid rgba(163, 230, 53, 0.85)",
    backgroundImage:
      "linear-gradient(135deg, rgba(163, 230, 53, 0.32), rgba(34, 197, 94, 0.28))",
    boxShadow:
      "0 0 8px rgba(163, 230, 53, 0.5), 0 0 22px rgba(34, 197, 94, 0.3)",
  },
  ember: {
    border: "2px solid rgba(251, 146, 60, 0.9)",
    backgroundImage:
      "linear-gradient(135deg, rgba(251, 146, 60, 0.34), rgba(239, 68, 68, 0.3))",
    boxShadow:
      "0 0 8px rgba(251, 146, 60, 0.5), 0 0 22px rgba(239, 68, 68, 0.32)",
  },
  frost: {
    border: "2px solid rgba(191, 219, 254, 0.95)",
    backgroundImage:
      "linear-gradient(135deg, rgba(219, 234, 254, 0.4), rgba(147, 197, 253, 0.32))",
    boxShadow:
      "0 0 8px rgba(191, 219, 254, 0.55), 0 0 22px rgba(96, 165, 250, 0.3)",
  },
  plasma: {
    border: "2px solid rgba(232, 121, 249, 0.9)",
    backgroundImage:
      "linear-gradient(135deg, rgba(232, 121, 249, 0.35), rgba(99, 102, 241, 0.32))",
    boxShadow:
      "0 0 8px rgba(232, 121, 249, 0.5), 0 0 22px rgba(99, 102, 241, 0.35)",
  },
};

/** Normiert Legacy-Formen: JSON-String, String-Gradients ("a|b", "a,b", "a b"),
 *  Arrays mit eingebetteten Delimitern (["a|b"]), Einzelwerte. */
export function normalizeNicknameStyle(
  style: NicknameStyle | string | null | undefined,
): NicknameStyle | null {
  if (!style) return null;
  let s: NicknameStyle | null = null;
  if (typeof style === "string") {
    const trimmed = style.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed) as NicknameStyle | string;
      if (parsed && typeof parsed === "object") {
        s = parsed;
      } else if (typeof parsed === "string") {
        // JSON-encoded plain value, e.g. '"pulse"' or '"purple-500"'
        return normalizeNicknameStyle({ type: "solid", value: parsed });
      } else {
        return null;
      }
    } catch {
      // Plain (non-JSON) string: interpret known values instead of
      // returning null, so stored single values stay visible as text.
      if ((Object.keys(ANIMATED_GRADIENTS) as string[]).includes(trimmed)) {
        return { type: "animated", value: trimmed };
      }
      if (SOLID_COLORS[trimmed]) {
        return { type: "solid", value: trimmed };
      }
      const parts = splitStyleParts(trimmed);
      if (parts.length >= 2) return { type: "gradient", value: parts.slice(0, 2) };
      if (parts.length === 1) return { type: "solid", value: parts[0] };
      return null;
    }
  } else {
    s = style;
  }
  if (!s || (s.type !== "solid" && s.type !== "gradient" && s.type !== "animated")) {
    return null;
  }
  if (s.type === "gradient") {
    const parts = splitStyleParts(s.value);
    if (parts.length === 0) return null;
    return { type: "gradient", value: parts.length >= 2 ? parts.slice(0, 2) : parts };
  }
  if (s.type === "solid") {
    if (Array.isArray(s.value)) {
      const parts = splitStyleParts(s.value);
      if (parts.length === 0) return null;
      return { type: "solid", value: parts[0] };
    }
    const v = String(s.value ?? "").trim();
    if (!v) return null;
    return { type: "solid", value: v };
  }
  // animated: tolerate array form, take first entry
  if (Array.isArray(s.value)) {
    const parts = splitStyleParts(s.value);
    if (parts.length === 0) return null;
    return { type: "animated", value: parts[0] };
  }
  const v = String(s.value ?? "").trim();
  if (!v) return null;
  return { type: "animated", value: v };
}

/** Splits every stored gradient shape: arrays, "a|b", "a,b", "a b",
 *  or arrays with embedded delimiters like ["a|b"]. */
function splitStyleParts(value: string | string[]): string[] {
  const raw = Array.isArray(value) ? value : [value];
  return raw
    .flatMap((v) => String(v ?? "").split(/[|,\s]+/))
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Resolves a single color name/hex to a CSS color, or null if unknown. */
function resolveSingleColor(name: string): string | null {
  const t = name.trim();
  if (!t) return null;
  if (/^#([0-9a-f]{3,8})$/i.test(t)) return t;
  if (SOLID_COLORS[t]) return SOLID_COLORS[t];
  return null;
}

/** Löst einen Gradient-Key auf — Array- oder String-Form, mit Fallback.
 *  Unknown pairs made of real colors (hex or known names) are built
 *  directly so custom stored pairs still render as gradient text. */
function resolveGradient(
  value: string | string[],
): { from: string; to: string } | null {
  const parts = splitStyleParts(value);
  if (parts.length >= 2) {
    const direct = GRADIENT_COLORS[`${parts[0]}|${parts[1]}`];
    if (direct) return direct;
    const from = resolveSingleColor(parts[0]);
    const to = resolveSingleColor(parts[1]);
    if (from && to) return { from, to };
  }
  if (parts.length === 1) {
    // Einzelner Farb-Name unter Gradient-Typ → nimm passenden Verlauf, sonst Fallback
    const single = resolveSingleColor(parts[0]);
    if (single) {
      const hit = Object.entries(GRADIENT_COLORS).find(([key]) =>
        key.split("|").includes(parts[0]),
      );
      if (hit) return hit[1];
      // Known single color without a mapped gradient → pair it with itself
      // so text still renders as (subtle) gradient text, never a block.
      return { from: single, to: single };
    }
    const hit = Object.entries(GRADIENT_COLORS).find(([key]) =>
      key.split("|").includes(parts[0]),
    );
    if (hit) return hit[1];
  }
  return null;
}
/**
 * Text-clip longhands. IMPORTANT: these must be applied AFTER any
 * background* property. The `background` shorthand resets
 * `background-clip` to border-box — using it (in any order) turned
 * gradient nicknames into solid color blocks with invisible
 * (transparent) text. We therefore only use `backgroundImage` and
 * spread these clip rules last.
 */
const TEXT_CLIP: CSSProperties = {
  display: "inline-block",
  WebkitBackgroundClip: "text",
  backgroundClip: "text",
  WebkitTextFillColor: "transparent",
  color: "transparent",
};

/**
 * Full inline style for a nickname style. Accepts raw DB values
 * (object or JSON string, array or delimited gradient values).
 * Gradient branches always include backgroundClip:text + transparent fill
 * via `backgroundImage` (never the `background` shorthand),
 * so a block background can never render.
 */
export function getNicknameInlineStyle(
  style: NicknameStyle | string | null | undefined,
): CSSProperties {
  const s = normalizeNicknameStyle(style as NicknameStyle | string | null | undefined);
  if (!s) return {};
  if (s.type === "solid") {
    const color = SOLID_COLORS[s.value as string];
    return color ? { color } : {};
  }
  if (s.type === "gradient") {
    const grad = resolveGradient(s.value) || GRADIENT_COLORS["purple-400|pink-600"];
    return {
      display: "inline-block",
      backgroundImage: `linear-gradient(90deg, ${grad.from}, ${grad.to})`,
      backgroundSize: "200% 200%",
      backgroundColor: "transparent",
      ...TEXT_CLIP,
      animation: "premium-gradient-shift 4s ease infinite",
    };
  }
  // animated
  const val = s.value as AnimatedNickValue;
  const bg = ANIMATED_GRADIENTS[val] || ANIMATED_GRADIENTS.sparkle;
  const anim = ANIM_INLINE[val];
  const shadow = ANIM_TEXT_SHADOW[val];
  return {
    display: "inline-block",
    backgroundImage: bg,
    backgroundSize: "200% 200%",
    backgroundColor: "transparent",
    ...TEXT_CLIP,
    ...(anim ? { animation: anim } : {}),
    ...(shadow ? { textShadow: shadow } : {}),
  };
}

/** Animation class for animated styles ("" for solid/gradient). */
export function getNicknameAnimClass(
  style: NicknameStyle | string | null | undefined,
): string {
  const s = normalizeNicknameStyle(style as NicknameStyle | string | null | undefined);
  if (!s || s.type !== "animated") return "";
  const val = s.value as AnimatedNickValue;
  // Unknown effect names fall back to the sparkle background in
  // getNicknameInlineStyle — return the matching class so background
  // and animation stay in sync instead of rendering a static mismatch.
  if (!(val in ANIMATED_GRADIENTS)) return ANIM_CLASS.sparkle;
  // Effects that animate through inline keyframes (glow, softshimmer)
  // intentionally have no class.
  return ANIM_CLASS[val] ?? "";
}

/** Default-Stil für Premium-User ohne eigene Wahl (Default-on). */
export const DEFAULT_NICK_STYLE: NicknameStyle = {
  type: "gradient",
  value: ["purple-400", "pink-600"],
};

export const DEFAULT_AVATAR_FRAME = "glow" as const;

/* ────────────────────────────────────────────────────────────────────────
 * Profile header (profileTheme) - free for every account
 *
 * Stored on `User.profileTheme`. Only ever rendered *inside* the profile
 * header card — never behind the page. All helpers below are pure and
 * framework-neutral so the API routes validate with the same rules the UI
 * renders with (a stored value is treated as data, not as trusted CSS).
 * ──────────────────────────────────────────────────────────────────────── */

export type ProfileHeaderOverlay = "none" | "dark" | "gradient" | "vignette";

export interface ProfileTheme {
  headerUrl: string | null;
  headerOverlay: ProfileHeaderOverlay;
  /** 0-100 — how strongly the overlay covers the image. */
  headerOpacity: number;
  /** CSS object-position, normalised to a "<x>% <y>%" pair. */
  headerPosition: string;
  /** 0-20 px background blur. */
  headerBlur: number;
}

export const PROFILE_HEADER_OVERLAYS: readonly ProfileHeaderOverlay[] = [
  "none",
  "dark",
  "gradient",
  "vignette",
];

export const PROFILE_HEADER_OVERLAY_LABELS: Record<ProfileHeaderOverlay, string> = {
  gradient: "Gradient (black → transparent)",
  dark: "Solid dark",
  vignette: "Vignette",
  none: "None (may hurt readability)",
};

/** 3×3 anchor picker values (valid CSS object-position shorthand). */
export const PROFILE_HEADER_POSITIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "0% 0%", label: "Top left" },
  { value: "50% 0%", label: "Top center" },
  { value: "100% 0%", label: "Top right" },
  { value: "0% 50%", label: "Middle left" },
  { value: "50% 50%", label: "Center" },
  { value: "100% 50%", label: "Middle right" },
  { value: "0% 100%", label: "Bottom left" },
  { value: "50% 100%", label: "Bottom center" },
  { value: "100% 100%", label: "Bottom right" },
];

export const PROFILE_HEADER_MAX_BYTES = 5 * 1024 * 1024;
export const PROFILE_HEADER_MAX_WIDTH = 1600;
export const PROFILE_HEADER_ACCEPTED_MIME: readonly string[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];
/** Only files this app wrote itself may be rendered as a header. */
export const PROFILE_HEADER_URL_PREFIX = "/uploads/profile-headers/";

export const DEFAULT_PROFILE_THEME: ProfileTheme = {
  headerUrl: null,
  headerOverlay: "gradient",
  headerOpacity: 55,
  headerPosition: "50% 50%",
  headerBlur: 0,
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Normalises a stored/UNTRUSTED header URL.
 * Anything outside `/uploads/profile-headers/<file>.<ext>` becomes null, so a
 * stored `javascript:` or remote URL can never reach the renderer.
 */
export function normalizeHeaderUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = value.trim();
  if (!url.startsWith(PROFILE_HEADER_URL_PREFIX)) return null;
  const file = url.slice(PROFILE_HEADER_URL_PREFIX.length);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpe?g|png|webp|gif)$/i.test(file)) return null;
  return PROFILE_HEADER_URL_PREFIX + file;
}

/**
 * Normalises a CSS `object-position` value to a `<x>% <y>%` pair.
 * Accepts the 9 anchors plus keyword forms ("center", "top", "left top") and
 * plain percentages. Anything else falls back to center.
 */
export function normalizeHeaderPosition(value: unknown): string {
  const fallback = DEFAULT_PROFILE_THEME.headerPosition;
  if (typeof value !== "string") return fallback;
  const tokens = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 2) return fallback;

  const keywords: Record<string, string> = {
    left: "0%",
    center: "50%",
    centre: "50%",
    right: "100%",
    top: "0%",
    bottom: "100%",
  };
  const resolve = (token: string): string | null => {
    if (keywords[token]) return keywords[token];
    const match = /^(\d{1,3}(?:\.\d+)?)%$/.exec(token);
    if (match) {
      const n = Number(match[1]);
      if (!Number.isFinite(n)) return null;
      return `${Math.min(100, Math.max(0, Math.round(n)))}%`;
    }
    return null;
  };

  if (tokens.length === 1) {
    const single = resolve(tokens[0]);
    if (!single) return fallback;
    // A vertical keyword means "horizontal center", a horizontal one means
    // "vertical center" — same rule CSS uses for object-position.
    return tokens[0] === "top" || tokens[0] === "bottom"
      ? `50% ${single}`
      : `${single} 50%`;
  }

  const x = resolve(tokens[0]);
  const y = resolve(tokens[1]);
  if (!x || !y) return fallback;
  return `${x} ${y}`;
}

/** Never throws, never trusts stored shapes. */
export function normalizeProfileTheme(value: unknown): ProfileTheme {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const overlay = PROFILE_HEADER_OVERLAYS.includes(
    raw.headerOverlay as ProfileHeaderOverlay,
  )
    ? (raw.headerOverlay as ProfileHeaderOverlay)
    : DEFAULT_PROFILE_THEME.headerOverlay;
  return {
    headerUrl: normalizeHeaderUrl(raw.headerUrl),
    headerOverlay: overlay,
    headerOpacity: clampNumber(
      raw.headerOpacity,
      0,
      100,
      DEFAULT_PROFILE_THEME.headerOpacity,
    ),
    headerPosition: normalizeHeaderPosition(raw.headerPosition),
    headerBlur: clampNumber(raw.headerBlur, 0, 20, DEFAULT_PROFILE_THEME.headerBlur),
  };
}

/** Style for the `<img>` layer itself (position + blur). */
export function getHeaderImageStyle(
  theme: Pick<ProfileTheme, "headerPosition" | "headerBlur">,
): CSSProperties {
  const blur = clampNumber(theme.headerBlur, 0, 20, 0);
  return {
    objectPosition: normalizeHeaderPosition(theme.headerPosition),
    filter: blur > 0 ? `blur(${blur}px)` : undefined,
    // Blur samples transparent outside the box; a small over-scale keeps the
    // card edges clean instead of showing a soft halo.
    transform: blur > 0 ? "scale(1.06)" : undefined,
  };
}

/**
 * Style for the overlay layer. Returns null for "none" (or 0 % opacity).
 * Default is a black → transparent gradient so header text stays readable.
 */
export function getHeaderOverlayStyle(
  theme: Pick<ProfileTheme, "headerOverlay" | "headerOpacity">,
): CSSProperties | null {
  const opacity = clampNumber(theme.headerOpacity, 0, 100, 0) / 100;
  if (opacity <= 0 || theme.headerOverlay === "none") return null;
  const a = Number(opacity.toFixed(3));
  switch (theme.headerOverlay) {
    case "dark":
      return { backgroundImage: `linear-gradient(rgba(0, 0, 0, ${a}), rgba(0, 0, 0, ${a}))` };
    case "vignette":
      return {
        backgroundImage: `radial-gradient(ellipse at center, rgba(0, 0, 0, ${Number(
          (a * 0.35).toFixed(3),
        )}) 0%, rgba(0, 0, 0, ${a}) 100%)`,
      };
    case "gradient":
    default:
      return {
        backgroundImage: `linear-gradient(105deg, rgba(0, 0, 0, ${a}) 0%, rgba(0, 0, 0, ${Number(
          (a * 0.55).toFixed(3),
        )}) 55%, rgba(0, 0, 0, 0) 100%)`,
      };
  }
}

/**
 * Text colours for the header card. With an image + overlay the card becomes
 * dark, so the existing light-mode greys would lose contrast; without an
 * image the card keeps exactly the look it had before.
 */
export function getHeaderTextClasses(hasHeaderImage: boolean): {
  card: string;
  heading: string;
  body: string;
  meta: string;
  metaSeparator: string;
  link: string;
  outlineButton: string;
} {
  if (!hasHeaderImage) {
    return {
      card: "",
      heading: "",
      body: "text-gray-600 dark:text-gray-400",
      meta: "text-gray-500",
      metaSeparator: "text-gray-300 dark:text-gray-400",
      link: "text-purple-500 hover:text-purple-400",
      outlineButton:
        "border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-purple-500 hover:text-purple-600 dark:hover:text-purple-400",
    };
  }
  return {
    card: "relative",
    heading: "text-white",
    body: "text-zinc-100/90",
    meta: "text-zinc-200/85",
    metaSeparator: "text-zinc-300/60",
    link: "text-purple-200 hover:text-white",
    outlineButton:
      "border border-white/40 text-zinc-100 hover:border-white hover:bg-white/10 hover:text-white",
  };
}

