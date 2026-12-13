"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ImageUp, Loader2, RotateCcw, Trash2, Crown } from "lucide-react";
import clsx from "clsx";

import { PremiumAvatar } from "@/components/PremiumAvatar";
import { PremiumUsername } from "@/components/PremiumUsername";
import {
  DEFAULT_PROFILE_THEME,
  PROFILE_HEADER_ACCEPTED_MIME,
  PROFILE_HEADER_MAX_BYTES,
  PROFILE_HEADER_OVERLAYS,
  PROFILE_HEADER_OVERLAY_LABELS,
  PROFILE_HEADER_POSITIONS,
  getHeaderTextClasses,
  normalizeProfileTheme,
  type AvatarFrameType,
  type NicknameStyle,
  type ProfileHeaderOverlay,
  type ProfileTheme,
} from "@/lib/premiumStyles";
import { ProfileHeaderBackdrop } from "./ProfileHeaderBackdrop";

const MAX_MB = Math.round(PROFILE_HEADER_MAX_BYTES / (1024 * 1024));
const ACCEPTED_TYPES = [...PROFILE_HEADER_ACCEPTED_MIME];

interface PreviewIdentity {
  username: string;
  avatar: string | null;
  nicknameStyle: NicknameStyle | string | null;
  avatarFrame: AvatarFrameType | string | null;
}

interface ThemeResponse {
  success?: boolean;
  isPremium?: boolean;
  profileTheme?: unknown;
  preview?: Partial<PreviewIdentity>;
  error?: string;
  requiresPremium?: boolean;
}

/**
 * Premium profile header editor.
 *
 * Live preview mirrors the real profile header card (same backdrop component,
 * same overlay math), so the user never has to save-and-reload to see the
 * result. Slider/select changes stay local until "Save"; the upload itself is
 * committed immediately because the file has to live on disk anyway.
 */
export function ProfileThemeEditor({
  bannerVisible = true,
  onBannerVisibilityChange,
}: {
  /** `privacySettings.showProfileHeader` — banner on /users and /post. */
  bannerVisible?: boolean;
  /** Persists that flag; owned by the account card (it holds privacy state). */
  onBannerVisibilityChange?: (visible: boolean) => void | Promise<void>;
} = {}) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const [isPremium, setIsPremium] = useState(false);
  const [identity, setIdentity] = useState<PreviewIdentity>({
    username: "you",
    avatar: null,
    nicknameStyle: null,
    avatarFrame: null,
  });

  const [saved, setSaved] = useState<ProfileTheme>(DEFAULT_PROFILE_THEME);
  const [draft, setDraft] = useState<ProfileTheme>(DEFAULT_PROFILE_THEME);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [brokenDraftUrl, setBrokenDraftUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const response = await fetch("/api/user/profile-theme", {
          headers: { "Cache-Control": "no-cache" },
        });
        if (response.status === 401) {
          if (!cancelled) {
            setLoadError("Sign in to manage your profile header.");
          }
          return;
        }
        const data = (await response.json()) as ThemeResponse;
        if (!response.ok) {
          throw new Error(data.error || "Failed to load the profile theme");
        }
        if (cancelled) return;
        const theme = normalizeProfileTheme(data.profileTheme);
        setSaved(theme);
        setDraft(theme);
        setIsPremium(data.isPremium === true);
        const preview = data.preview ?? {};
        setIdentity({
          username: preview.username || "you",
          avatar: preview.avatar ?? null,
          nicknameStyle: (preview.nicknameStyle as NicknameStyle | string | null) ?? null,
          avatarFrame: (preview.avatarFrame as AvatarFrameType | null) ?? null,
        });
      } catch (error) {
        if (cancelled) return;
        console.error("Error loading profile theme:", error);
        setLoadError(
          error instanceof Error && error.message
            ? error.message
            : "Could not load your profile header settings.",
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [retryCount]);

  const dirty = useMemo(
    () =>
      draft.headerOverlay !== saved.headerOverlay ||
      draft.headerOpacity !== saved.headerOpacity ||
      draft.headerBlur !== saved.headerBlur ||
      draft.headerPosition !== saved.headerPosition,
    [draft, saved],
  );

  const patchDraft = useCallback((patch: Partial<ProfileTheme>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleUpload = async (file: File) => {
    if (!ACCEPTED_TYPES.includes(file.type.toLowerCase())) {
      toast.error("Only JPG, PNG, WebP and GIF images are allowed.");
      return;
    }
    if (file.size > PROFILE_HEADER_MAX_BYTES) {
      toast.error(`Image is too large. Maximum size is ${MAX_MB} MB.`);
      return;
    }

    setUploading(true);
    setStatus("Uploading header image…");
    try {
      const body = new FormData();
      body.append("header", file);
      const response = await fetch("/api/user/profile-header", {
        method: "POST",
        body,
      });
      const data = (await response.json()) as ThemeResponse;
      if (!response.ok) {
        throw new Error(data.error || "Upload failed");
      }
      const theme = normalizeProfileTheme(data.profileTheme);
      setSaved(theme);
      setDraft(theme);
      setBrokenDraftUrl(null);
      setStatus("Header image updated.");
      toast.success("Header image updated");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upload failed";
      setStatus("");
      toast.error(message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setStatus("Saving profile header…");
    try {
      const response = await fetch("/api/user/profile-theme", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          headerOverlay: draft.headerOverlay,
          headerOpacity: draft.headerOpacity,
          headerBlur: draft.headerBlur,
          headerPosition: draft.headerPosition,
        }),
      });
      const data = (await response.json()) as ThemeResponse;
      if (!response.ok) {
        throw new Error(data.error || "Could not save the profile header");
      }
      const theme = normalizeProfileTheme(data.profileTheme);
      setSaved(theme);
      setDraft(theme);
      setStatus("Profile header saved.");
      toast.success("Profile header saved");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save";
      setStatus("");
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (!saved.headerUrl) return;
    if (!window.confirm("Remove your profile header image? This cannot be undone.")) {
      return;
    }
    setStatus("Removing header image…");
    try {
      const response = await fetch("/api/user/profile-header", { method: "DELETE" });
      const data = (await response.json()) as ThemeResponse;
      if (!response.ok) {
        throw new Error(data.error || "Could not remove the header image");
      }
      const theme = normalizeProfileTheme(data.profileTheme);
      setSaved(theme);
      setDraft(theme);
      setBrokenDraftUrl(null);
      setStatus("Header image removed.");
      toast.success("Header image removed");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not remove";
      setStatus("");
      toast.error(message);
    }
  };

  const handleReset = () => {
    setDraft(saved);
    setStatus("Unsaved changes discarded.");
  };

  const headerImage =
    draft.headerUrl && brokenDraftUrl !== draft.headerUrl ? draft.headerUrl : null;
  const text = getHeaderTextClasses(Boolean(headerImage));
  const candidateHeaders = Array.from(
    new Set([saved.headerUrl, draft.headerUrl].filter(Boolean) as string[]),
  );

  return (
    <div
      id="section-profile-header"
      className="p-6 rounded-2xl backdrop-blur-sm bg-gradient-to-br from-purple-500/10 via-pink-500/5 to-violet-500/10 border border-purple-500/20 mb-8 scroll-mt-24"
    >
      <div className="flex items-start gap-3 mb-4">
        <div className="w-10 h-10 shrink-0 rounded-xl bg-purple-500/20 flex items-center justify-center">
          <Crown className="w-5 h-5 text-purple-600 dark:text-purple-400" aria-hidden="true" />
        </div>
        <div>
          <h3 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-white">
            Profile header
          </h3>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
            A header image behind your profile card, with an overlay so your name and bio
            stay readable. Preview below updates live — save when you like it.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="p-4 rounded-xl bg-white/40 dark:bg-zinc-900/40 border border-zinc-200/60 dark:border-zinc-800/60" aria-live="polite" aria-busy="true">
          <div className="animate-pulse space-y-3">
            <div className="h-24 rounded-lg bg-gray-200 dark:bg-gray-700" />
            <div className="h-4 w-1/2 rounded bg-gray-200 dark:bg-gray-700" />
          </div>
          <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
            Loading your profile header settings…
          </p>
        </div>
      ) : loadError ? (
        <div
          className="flex items-center justify-between gap-2 text-sm text-red-600 dark:text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg p-3"
          role="alert"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setRetryCount((c) => c + 1)}
            className="shrink-0 underline hover:no-underline"
          >
            Retry
          </button>
        </div>
      ) : !isPremium ? (
        <div className="rounded-xl border border-dashed border-purple-500/40 bg-white/50 dark:bg-zinc-900/40 p-4">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Profile header images, overlays, blur and framing are part of{" "}
            <span className="font-medium text-purple-700 dark:text-purple-300">Premium</span>.
            Your profile currently shows the plain card — nothing is hidden or broken.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Link
              href="/premium"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium transition-colors"
            >
              <Crown className="w-4 h-4" aria-hidden="true" />
              See Premium
            </Link>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              Editing stays disabled until your subscription is active.
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Live preview — same backdrop component and overlay math as the
              real profile header card. */}
          <div
            className={clsx(
              "relative p-6 rounded-2xl bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800",
              text.card,
            )}
          >
            <ProfileHeaderBackdrop
              theme={draft}
              onError={() => setBrokenDraftUrl(draft.headerUrl)}
            />
            <div
              className="relative z-10 flex flex-col sm:flex-row gap-4"
              style={headerImage ? { textShadow: "0 1px 3px rgba(0,0,0,0.55)" } : undefined}
            >
              <div className="w-[86px] flex-shrink-0">
                <PremiumAvatar
                  src={identity.avatar}
                  alt={`${identity.username}'s avatar`}
                  size={80}
                  isPremium
                  frame={(identity.avatarFrame as AvatarFrameType) ?? null}
                  className="rounded-lg"
                />
              </div>
              <div className="flex-grow min-w-0 space-y-2">
                <h4 className={clsx("text-xl font-medium break-words", text.heading)}>
                  <PremiumUsername
                    username={identity.username}
                    isPremium
                    nicknameStyle={identity.nicknameStyle}
                  />
                </h4>
                <p className={clsx("text-sm", text.body)}>
                  This is how your bio sits on the header. Two lines are plenty.
                </p>
                <p className={clsx("text-xs", text.meta)}>
                  Member since {new Date().getFullYear()}
                  <span aria-hidden="true" className={clsx("mx-2", text.metaSeparator)}>
                    ·
                  </span>
                  Last seen today
                </p>
              </div>
            </div>
          </div>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            Preview only — your real card sits at <code>/user/{identity.username}</code>.
          </p>

          {/* Banner privacy — belongs to this section, because it controls
              exactly this image on the compact public surfaces. */}
          <div className="flex items-start justify-between gap-4 rounded-xl border border-zinc-200/70 dark:border-zinc-800 bg-white/40 dark:bg-zinc-900/40 p-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-gray-800 dark:text-gray-200">
                Show banner on public pages
              </p>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-relaxed">
                Behind your identity block on <code>/users</code> cards and under
                your posts. Your profile page always shows it.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
              <input
                type="checkbox"
                className="sr-only peer"
                checked={bannerVisible}
                onChange={() => void onBannerVisibilityChange?.(!bannerVisible)}
                aria-label="Show banner on public pages"
              />
              <div className="w-9 h-5 bg-gray-200 peer-focus:outline-hidden peer-focus:ring-4 peer-focus:ring-purple-300 dark:peer-focus:ring-purple-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-purple-600"></div>
            </label>
          </div>

          {/* Image source */}
          <div>
            <span className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-2">
              Header image
            </span>
            {candidateHeaders.length > 0 ? (
              <div className="flex flex-wrap gap-3 mb-3">
                {candidateHeaders.map((url) => {
                  const active = draft.headerUrl === url;
                  return (
                    <button
                      key={url}
                      type="button"
                      onClick={() => {
                        setBrokenDraftUrl(null);
                        patchDraft({ headerUrl: url });
                      }}
                      aria-pressed={active}
                      aria-label={active ? "Header image in use" : "Use this header image"}
                      className={clsx(
                        "relative h-16 w-24 rounded-lg overflow-hidden border-2 transition-colors",
                        active
                          ? "border-purple-500"
                          : "border-zinc-300 dark:border-zinc-700 hover:border-purple-400",
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- local upload */}
                      <img src={url} alt="" aria-hidden="true" className="h-full w-full object-cover" />
                      {active && (
                        <span className="absolute bottom-1 right-1 text-[10px] px-1.5 py-0.5 rounded bg-purple-600 text-white">
                          In use
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                No header image yet. Upload a JPG, PNG, WebP or animated GIF
                (max {MAX_MB} MB).
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                id="profile-header-file"
                type="file"
                accept={ACCEPTED_TYPES.join(",")}
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                disabled={uploading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleUpload(file);
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className={clsx(
                  "inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors",
                  uploading
                    ? "bg-purple-600/60 text-white cursor-not-allowed"
                    : "bg-purple-600 hover:bg-purple-700 text-white",
                )}
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ImageUp className="w-4 h-4" aria-hidden="true" />
                )}
                {uploading ? "Uploading…" : draft.headerUrl ? "Replace image" : "Upload image"}
              </button>
              <span className="text-xs text-gray-500 dark:text-gray-400">
                JPG, PNG, WebP or GIF · max {MAX_MB} MB · resized to max 1600 px wide
              </span>
            </div>
          </div>

          {/* Overlay */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="profile-header-overlay"
                className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1.5"
              >
                Overlay
              </label>
              <select
                id="profile-header-overlay"
                value={draft.headerOverlay}
                onChange={(event) =>
                  patchDraft({ headerOverlay: event.target.value as ProfileHeaderOverlay })
                }
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white/80 dark:bg-zinc-900/80 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
              >
                {PROFILE_HEADER_OVERLAYS.map((overlay) => (
                  <option key={overlay} value={overlay}>
                    {PROFILE_HEADER_OVERLAY_LABELS[overlay]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="profile-header-opacity"
                className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1.5"
              >
                Overlay strength: {draft.headerOpacity}%
              </label>
              <input
                id="profile-header-opacity"
                type="range"
                min={0}
                max={100}
                step={5}
                value={draft.headerOpacity}
                onChange={(event) => patchDraft({ headerOpacity: Number(event.target.value) })}
                className="w-full accent-purple-600"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="profile-header-blur"
                className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-1.5"
              >
                Blur: {draft.headerBlur} px
              </label>
              <input
                id="profile-header-blur"
                type="range"
                min={0}
                max={20}
                step={1}
                value={draft.headerBlur}
                onChange={(event) => patchDraft({ headerBlur: Number(event.target.value) })}
                className="w-full accent-purple-600"
              />
            </div>
          </div>

          {/* Position */}
          <fieldset>
            <legend className="block text-sm font-medium text-gray-800 dark:text-gray-200 mb-2">
              Image focus
            </legend>
            <div className="inline-grid grid-cols-3 gap-1.5" role="group" aria-label="Image focus anchor">
              {PROFILE_HEADER_POSITIONS.map((position) => {
                const active = draft.headerPosition === position.value;
                return (
                  <button
                    key={position.value}
                    type="button"
                    onClick={() => patchDraft({ headerPosition: position.value })}
                    aria-pressed={active}
                    aria-label={position.label}
                    title={position.label}
                    className={clsx(
                      "h-9 w-9 rounded-md border transition-colors",
                      active
                        ? "border-purple-500 bg-purple-500/30"
                        : "border-zinc-300 dark:border-zinc-700 hover:border-purple-400",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={clsx(
                        "block h-1.5 w-1.5 rounded-full mx-auto",
                        active ? "bg-purple-600 dark:bg-purple-300" : "bg-zinc-400 dark:bg-zinc-500",
                      )}
                    />
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || !dirty}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              {saving ? "Saving…" : dirty ? "Save" : "Saved"}
            </button>
            <button
              type="button"
              onClick={() => void handleRemove()}
              disabled={!saved.headerUrl}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-red-500/40 text-red-600 dark:text-red-300 hover:bg-red-500/10 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              Remove
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={!dirty}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-gray-700 dark:text-gray-300 hover:border-purple-400 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Reset
            </button>
            <span className="text-xs text-gray-500 dark:text-gray-400" aria-live="polite">
              {status}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
