import { useState } from "react";
import { useSession } from "next-auth/react";
import Switch from "@/components/ui/Switch";
import { PremiumUsername } from "@/components/PremiumUsername";
import {
  ANIM_CLASS,
  getNicknameInlineStyle,
  type AnimatedNickValue,
} from "@/lib/premiumStyles";
import type { PremiumSettings } from "./SettingsPremium";

interface NicknameStyle {
  type: "solid" | "gradient" | "animated";
  value: string | string[];
}

// Style definitions — previews run through getNicknameInlineStyle
// (single source of truth), NEVER dynamic Tailwind classes from the DB.
interface StyleOption {
  label: string;
  value: string | string[];
  /** static Tailwind class for solid colors only (JIT-visible) */
  preview?: string;
}

export interface NicknameProps {
  settings: PremiumSettings;
  setSettings: (
    settings: PremiumSettings | ((prev: PremiumSettings) => PremiumSettings),
  ) => void;
  hasPremiumAccess: boolean;
}

// Improved and extended styles
const nicknameStyles = {
  solid: [
    { label: "Purple", value: "purple-500", preview: "text-purple-500" },
    { label: "Pink", value: "pink-500", preview: "text-pink-500" },
    { label: "Blue", value: "blue-500", preview: "text-blue-500" },
    { label: "Emerald", value: "emerald-500", preview: "text-emerald-500" },
    { label: "Teal", value: "teal-500", preview: "text-teal-500" },
    { label: "Rose", value: "rose-500", preview: "text-rose-500" },
    { label: "Violet", value: "violet-500", preview: "text-violet-500" },
    { label: "Indigo", value: "indigo-500", preview: "text-indigo-500" },
    { label: "Cyan", value: "cyan-500", preview: "text-cyan-500" },
    { label: "Sky", value: "sky-500", preview: "text-sky-500" },
    { label: "Orange", value: "orange-500", preview: "text-orange-500" },
    { label: "Yellow", value: "yellow-500", preview: "text-yellow-500" },
  ],
  gradient: [
    {
      label: "Purple to Pink",
      value: ["purple-400", "pink-600"],
      preview:
        "bg-gradient-to-r from-purple-400 to-pink-600 bg-clip-text text-transparent",
    },
    {
      label: "Blue to Purple",
      value: ["blue-400", "purple-600"],
      preview:
        "bg-gradient-to-r from-blue-400 to-purple-600 bg-clip-text text-transparent",
    },
    {
      label: "Cyan to Blue",
      value: ["cyan-400", "blue-600"],
      preview:
        "bg-gradient-to-r from-cyan-400 to-blue-600 bg-clip-text text-transparent",
    },
    {
      label: "Teal to Cyan",
      value: ["teal-400", "cyan-600"],
      preview:
        "bg-gradient-to-r from-teal-400 to-cyan-600 bg-clip-text text-transparent",
    },
    {
      label: "Rose to Purple",
      value: ["rose-400", "purple-600"],
      preview:
        "bg-gradient-to-r from-rose-400 to-purple-600 bg-clip-text text-transparent",
    },
    {
      label: "Amber to Rose",
      value: ["amber-400", "rose-600"],
      preview:
        "bg-gradient-to-r from-amber-400 to-rose-600 bg-clip-text text-transparent",
    },
    {
      label: "Emerald to Blue",
      value: ["emerald-400", "blue-600"],
      preview:
        "bg-gradient-to-r from-emerald-400 to-blue-600 bg-clip-text text-transparent",
    },
    {
      label: "Indigo to Cyan",
      value: ["indigo-400", "cyan-600"],
      preview:
        "bg-gradient-to-r from-indigo-400 to-cyan-600 bg-clip-text text-transparent",
    },
  ],
  animated: [
    { label: "Pulse", value: "pulse" },
    { label: "Sparkle", value: "sparkle" },
    { label: "Rainbow", value: "rainbow" },
    { label: "Shine", value: "shine" },
    // Inline-animated effects from premiumStyles (reuse existing keyframes, so
    // these preview and render through the same helpers as the four above).
    { label: "Glow", value: "glow" },
    { label: "Soft Shimmer", value: "softshimmer" },
  ],
};

const premiumFonts = [
  { label: "Space Grotesk", value: "font-[family-name:var(--font-space-grotesk)]", sample: "Aa" },
  { label: "JetBrains Mono", value: "font-[family-name:var(--font-jetbrains-mono)]", sample: "Aa" },
  { label: "System Sans", value: "font-sans", sample: "Aa" },
  { label: "Serif", value: "font-serif", sample: "Aa" },
];

export function Nickname({
  settings,
  setSettings,
  hasPremiumAccess,
}: NicknameProps) {
  const { data: session } = useSession();
  const username = session?.user?.name || "Username";
  const [nickname, setNickname] = useState(settings.nickname || "");

  // Use custom nickname if set, otherwise use username
  const displayName = nickname.trim() || username;

  /** Inline preview for one option (solid/gradient/animated handled correctly). */
  const getOptionStyle = (
    type: "solid" | "gradient" | "animated",
    style: StyleOption,
  ): React.CSSProperties =>
    getNicknameInlineStyle({ type, value: style.value });

  const getOptionAnimClass = (
    type: "solid" | "gradient" | "animated",
    style: StyleOption,
  ): string =>
    type === "animated"
      ? ANIM_CLASS[style.value as AnimatedNickValue] || ""
      : "";

  const applyNicknameStyle = (
    type: "solid" | "gradient" | "animated",
    style: StyleOption,
  ) => {
    setSettings({
      ...settings,
      nicknameStyle: {
        type,
        value: style.value,
      },
    });
  };

  const handleNicknameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newNickname = e.target.value;
    setNickname(newNickname);
    setSettings({
      ...settings,
      nickname: newNickname,
    });
  };

  const isStyleSelected = (
    style: StyleOption,
    currentStyle?: NicknameStyle,
  ): boolean => {
    if (!currentStyle || currentStyle.value == null) return false;
    // Normalize both sides so legacy stored forms ("a|b", "a,b", "a b",
    // JSON strings, single-element ["a|b"] arrays) still match the option.
    const norm = (v: string | string[]): string => {
      const parts = (Array.isArray(v) ? v : [v])
        .flatMap((p) => String(p ?? "").split(/[|,\s]+/))
        .map((p) => p.trim())
        .filter(Boolean);
      return parts.join("|").toLowerCase();
    };
    let cur: string | string[] = currentStyle.value;
    if (typeof cur === "string") {
      const t = cur.trim();
      if (t.startsWith("{") || t.startsWith("[")) {
        try {
          const parsed = JSON.parse(t) as NicknameStyle;
          if (parsed && typeof parsed === "object" && parsed.value != null) {
            cur = parsed.value as string | string[];
          }
        } catch {
          /* keep raw string */
        }
      }
    }
    return norm(style.value) === norm(cur as string | string[]);
  };

  return (
    <div className="space-y-4">
      {/* Preview Box for non-premium users */}
      {!hasPremiumAccess && (
        <div className="relative p-6 bg-white dark:bg-gray-900 rounded-lg shadow-xs overflow-hidden">
          <div className="absolute inset-0 bg-gray-100/80 dark:bg-gray-800/80 backdrop-blur-[2px] flex items-center justify-center z-10">
            <div className="text-center space-y-3">
              <span className="px-4 py-2 bg-purple-600/10 rounded-full text-sm text-purple-600 dark:text-purple-400 font-medium">
                Custom nickname styling available with Premium
              </span>
              <a
                href="/premium"
                className="block px-4 py-2 text-sm text-purple-600 hover:text-purple-700 dark:text-purple-400 dark:hover:text-purple-300"
              >
                Upgrade now
              </a>
            </div>
          </div>

          <div className="space-y-6">
            {/* Preview with default style */}
            <div className="p-4 bg-gradient-to-br from-purple-50/50 to-pink-50/50 dark:from-purple-900/20 dark:to-pink-900/20 rounded-lg">
              <div className="text-center">
                <span className="text-sm text-gray-500 dark:text-gray-400">
                  Preview
                </span>
                <div className="h-16 flex items-center justify-center">
                  <span className="text-2xl font-medium bg-gradient-to-r from-purple-400 to-pink-600 bg-clip-text text-transparent">
                    {username}
                  </span>
                </div>
              </div>
            </div>

            {/* Example styles (disabled) */}
            <div className="space-y-4 opacity-75">
              <div className="flex gap-2 justify-center">
                {["solid", "gradient", "animated"].map((type) => (
                  <button
                    key={type}
                    disabled
                    className="px-3 py-1.5 text-sm rounded-lg bg-gray-50 dark:bg-gray-800/50 text-gray-400"
                  >
                    <span className="capitalize">{type}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-6 gap-1.5">
                {nicknameStyles.solid.slice(0, 6).map((style) => (
                  <button
                    key={style.value as string}
                    disabled
                    className="p-2 rounded-lg border-2 border-transparent text-center"
                  >
                    <span
                      className="inline-block"
                      style={getNicknameInlineStyle({ type: "solid", value: style.value })}
                    >
                      {style.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Premium User Interface */}
      {hasPremiumAccess && (
        <>
          {/* Toggle Header */}
          <div className="settings-row">
            <div className="flex flex-col">
              <span className="font-[family-name:var(--font-space-grotesk)] inline-flex items-center gap-1">
                <span className="bg-gradient-to-r from-purple-400 via-pink-500 to-purple-600 bg-clip-text text-transparent font-semibold">
                  Colored Nickname and Avatar
                </span>
                <span className="text-yellow-500 animate-pulse">⭐</span>
              </span>
              <span className="text-xs text-gray-500">
                Customize your nickname appearance
              </span>
            </div>
            <Switch
              checked={settings.nicknameStyle?.type !== undefined}
              onChange={() =>
                setSettings((prev: PremiumSettings) => ({
                  ...prev,
                  nicknameStyle: prev.nicknameStyle
                    ? undefined
                    : { type: "solid", value: "purple-500" },
                }))
              }
              disabled={!hasPremiumAccess}
            />
          </div>

          {/* Style Options - Always show when toggle is on */}
          {settings.nicknameStyle && settings.nicknameStyle.type !== undefined && (
            <div className="relative p-6 bg-white dark:bg-gray-900 rounded-lg shadow-xs">
              <div className="space-y-6">
                {/* Nickname Input */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Custom Nickname
                  </label>
                  <input
                    type="text"
                    value={nickname}
                    onChange={handleNicknameChange}
                    placeholder={username}
                    maxLength={30}
                    className="w-full px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-purple-500 focus:border-transparent transition-all"
                  />
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    Leave empty to use your username ({username})
                  </p>
                </div>

                {/* Preview Section — site-identisch via PremiumUsername */}
                <div className="p-4 bg-gradient-to-br from-purple-50/50 to-pink-50/50 dark:from-purple-900/20 dark:to-pink-900/20 rounded-lg">
                  <div className="text-center">
                    <span className="text-sm text-gray-500 dark:text-gray-400">
                      Live Preview · applies site-wide
                    </span>
                    <div className="h-16 flex items-center justify-center">
                      <PremiumUsername
                        username={displayName}
                        isPremium={true}
                        nicknameStyle={settings.nicknameStyle}
                        font={settings.font}
                        className="text-2xl font-medium"
                      />
                    </div>
                  </div>
                </div>

                {/* Style Options */}
                <div className="space-y-4">
                  {/* Style Type Selection */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Style Type
                    </label>
                    <div className="flex gap-2 justify-center">
                      {(["solid", "gradient", "animated"] as const).map(
                        (type) => (
                          <button
                            key={type}
                            onClick={() =>
                              setSettings((prev: PremiumSettings) => {
                                // Keep the current value only if it fits the
                                // new type — otherwise fall back to the first
                                // option so the preview never goes blank.
                                const current = prev.nicknameStyle?.value;
                                const fits =
                                  type === "solid"
                                    ? typeof current === "string"
                                    : type === "gradient"
                                      ? Array.isArray(current)
                                      : typeof current === "string";
                                const fallback =
                                  type === "solid"
                                    ? "purple-500"
                                    : type === "gradient"
                                      ? ["purple-400", "pink-600"]
                                      : "pulse";
                                return {
                                  ...prev,
                                  nicknameStyle: {
                                    type,
                                    value: fits && current ? current : fallback,
                                  },
                                };
                              })
                            }
                            className={`px-3 py-1.5 text-sm rounded-lg transition-all
                            ${
                              settings.nicknameStyle?.type === type
                                ? "bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400"
                                : "bg-gray-50 dark:bg-gray-800/50 text-gray-600 dark:text-gray-400"
                            }
                            ${hasPremiumAccess ? "hover:bg-purple-50 dark:hover:bg-purple-900/20" : "cursor-not-allowed opacity-50"}
                          `}
                            disabled={!hasPremiumAccess}
                          >
                            <span className="capitalize">{type}</span>
                          </button>
                        ),
                      )}
                    </div>
                  </div>

                  {/* Color/Effect Options */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      {settings.nicknameStyle?.type === "animated"
                        ? "Effects"
                        : "Colors"}
                    </label>
                    <div
                      className={`grid ${
                        settings.nicknameStyle?.type === "gradient"
                          ? "grid-cols-4"
                          : settings.nicknameStyle?.type === "animated"
                            ? // Effects include longer labels (e.g. "Soft Shimmer").
                              "grid-cols-3 sm:grid-cols-6"
                            : "grid-cols-6"
                      } gap-1.5`}
                    >
                      {(settings.nicknameStyle?.type === "animated"
                        ? nicknameStyles.animated
                        : settings.nicknameStyle?.type === "gradient"
                          ? nicknameStyles.gradient
                          : nicknameStyles.solid
                      ).map((style: any) => (
                        <button
                          key={
                            typeof style.value === "string"
                              ? style.value
                              : style.value.join("-")
                          }
                          onClick={() =>
                            setSettings((prev: PremiumSettings) => ({
                              ...prev,
                              nicknameStyle: {
                                type: prev.nicknameStyle?.type ?? "solid",
                                value: style.value,
                              },
                            }))
                          }
                          className={`p-2 rounded-lg border-2 transition-all text-center
                            ${isStyleSelected(style, settings.nicknameStyle) ? "border-purple-500" : "border-transparent"}
                            ${hasPremiumAccess ? "hover:bg-gray-50 dark:hover:bg-gray-800/50" : "cursor-not-allowed"}
                          `}
                          disabled={!hasPremiumAccess}
                        >
                          <span
                            className={`inline-block ${getOptionAnimClass(settings.nicknameStyle?.type ?? "solid", style)} ${settings.font ?? ""}`}
                            style={getOptionStyle(settings.nicknameStyle?.type ?? "solid", style)}
                          >
                            {style.label}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Font Selection */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                      Font
                    </label>
                    <div className="grid grid-cols-4 gap-2">
                      {premiumFonts.map((font) => (
                        <button
                          key={font.value}
                          onClick={() =>
                            setSettings((prev: PremiumSettings) => ({
                              ...prev,
                              font: prev.font === font.value ? undefined : font.value,
                            }))
                          }
                          className={`p-3 rounded-xl border-2 transition-all text-center
                            ${settings.font === font.value ? "border-purple-500 bg-purple-50 dark:bg-purple-900/20" : "border-gray-200 dark:border-gray-700 hover:border-purple-300"}
                          `}
                        >
                          <span className={`text-lg ${font.value}`}>{font.sample}</span>
                          <span className="block text-[10px] text-gray-500 mt-1">{font.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
