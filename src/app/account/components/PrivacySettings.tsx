"use client";

import { useState, useEffect, useRef, useCallback } from "react";

interface PrivacySettingsData {
  isProfilePrivate: boolean;
  showBio: boolean;
  showComments: boolean;
  showLikes: boolean;
  showDislikes: boolean;
  showFavorites: boolean;
  showUploads: boolean;
  // Search-engine visibility. Same key as everywhere else
  // (PUT /api/user privacySettings.allowSearchIndexing) — only the placement moved here.
  allowSearchIndexing?: boolean;
  /**
   * Banner on /users cards and the /post uploader box. Edited in the
   * "Profile header" section, not here - it is listed only so the shared
   * privacy payload keeps its shape.
   */
  showProfileHeader?: boolean;
  /** Show the recent-visitors list on my public profile. */
  showVisitors?: boolean;
  /** Premium: browse profiles invisibly (visits never shown publicly). */
  invisibleBrowsing?: boolean;
}

interface PrivacySettingsProps {
  privacySettings: PrivacySettingsData;
  onSave: (settings: PrivacySettingsData) => Promise<void>;
  /** Effective premium state; gates the invisible-browsing toggle. */
  premium?: boolean;
}

type SaveStatus = "idle" | "saving" | "saved" | "error";

export function PrivacySettings({
  privacySettings,
  onSave,
  premium = false,
}: PrivacySettingsProps) {
  const [settings, setSettings] =
    useState<PrivacySettingsData>(privacySettings);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInitialMount = useRef(true);

  useEffect(() => {
    setSettings(privacySettings);
  }, [privacySettings]);

  const debouncedSave = useCallback(
    (newSettings: PrivacySettingsData) => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
      setSaveStatus("saving");
      debounceRef.current = setTimeout(async () => {
        try {
          await onSave(newSettings);
          setSaveStatus("saved");
          setTimeout(() => setSaveStatus("idle"), 2000);
        } catch (error) {
          console.warn("Privacy settings save failed:", error);
          setSaveStatus("error");
        }
      }, 500);
    },
    [onSave],
  );

  const toggleSetting = (setting: keyof PrivacySettingsData) => {
    const newSettings = {
      ...settings,
      [setting]: !settings[setting],
    };
    setSettings(newSettings);
    isInitialMount.current = false;
    debouncedSave(newSettings);
  };

  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  // Labels for the flags shown here. `showProfileHeader` is edited in the
  // Profile header section, so it is deliberately absent (the grid filters it).
  const labels: Record<string, string> = {
    showBio: "Show bio",
    showComments: "Show comments",
    showLikes: "Show likes",
    showDislikes: "Show dislikes",
    showFavorites: "Show favorites",
    showUploads: "Show uploads",
  };

  return (
    <div id="section-privacy" className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 scroll-mt-24">
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400">
          Privacy Settings
        </h3>
        <span className="text-xs font-medium" aria-live="polite">
          {saveStatus === "saving" && (
            <span className="text-yellow-600 dark:text-yellow-400">
              Saving...
            </span>
          )}
          {saveStatus === "saved" && (
            <span className="text-green-600 dark:text-green-400">Saved</span>
          )}
          {saveStatus === "error" && (
            <span className="text-red-600 dark:text-red-400">Error saving</span>
          )}
        </span>
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
        Who can see your profile content. Search-engine visibility is a separate
        group below.
      </p>
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Private profile
        </p>
        <label className="relative inline-flex items-center cursor-pointer">
          <input
            type="checkbox"
            className="sr-only peer"
            checked={settings.isProfilePrivate}
            onChange={() => toggleSetting("isProfilePrivate")}
          />
          <div className="w-9 h-5 bg-gray-200 peer-focus:outline-hidden peer-focus:ring-4 peer-focus:ring-purple-300 dark:peer-focus:ring-purple-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-purple-600"></div>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        {Object.entries(settings)
          .filter(([key]) => key !== "isProfilePrivate" &&
            key !== "allowSearchIndexing" &&
            key !== "showProfileHeader" &&
            key !== "showVisitors" &&
            key !== "invisibleBrowsing")
          .map(([key, value]) => (
            <label key={key} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value}
                onChange={() => toggleSetting(key as keyof PrivacySettingsData)}
                disabled={settings.isProfilePrivate}
                className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-purple-600 focus:ring-purple-500 dark:focus:ring-purple-600 dark:bg-gray-700 transition-colors cursor-pointer"
              />
              <span className="text-gray-600 dark:text-gray-400">
                {labels[key]}
              </span>
            </label>
          ))}
      </div>

      {/* Profile visitors — who appears on the public profile. */}
      <div className="mt-5 pt-4 border-t border-gray-200/70 dark:border-gray-700/50">
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">
          Profile visitors
        </p>
        <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed mb-3">
          Your profile page shows the last eight recent visitors. Visits are
          always recorded internally; these toggles only control what is shown
          publicly.
        </p>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
              Show recent visitors on my profile
            </p>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                className="sr-only peer"
                checked={settings.showVisitors !== false}
                onChange={() => toggleSetting("showVisitors")}
                aria-label="Show recent visitors on my profile"
              />
              <div className="w-9 h-5 bg-gray-200 peer-focus:outline-hidden peer-focus:ring-4 peer-focus:ring-purple-300 dark:peer-focus:ring-purple-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-purple-600"></div>
            </label>
          </div>
          <div className="flex items-center justify-between gap-4">
            <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
              Browse profiles invisibly
              <span className="ml-1.5 rounded-full border border-purple-500/30 bg-purple-500/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-purple-700 dark:text-purple-300">
                PREMIUM
              </span>
              {!premium && (
                <span className="block mt-0.5">
                  Needs an active subscription.{" "}
                  <a href="/premium" className="underline hover:no-underline">
                    See Premium
                  </a>
                </span>
              )}
            </p>
            <label className="relative inline-flex items-center cursor-pointer shrink-0">
              <input
                type="checkbox"
                className="sr-only peer"
                checked={settings.invisibleBrowsing === true}
                onChange={() => toggleSetting("invisibleBrowsing")}
                disabled={!premium}
                aria-label="Browse profiles invisibly (Premium)"
              />
              <div className="w-9 h-5 bg-gray-200 peer-focus:outline-hidden peer-focus:ring-4 peer-focus:ring-purple-300 dark:peer-focus:ring-purple-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-purple-600 peer-disabled:opacity-40"></div>
            </label>
          </div>
        </div>
      </div>

      {/* Search visibility — own group, same key (privacySettings.allowSearchIndexing) */}
      <div className="mt-5 pt-4 border-t border-gray-200/70 dark:border-gray-700/50">
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">
          Search visibility
        </p>
        <div className="flex items-center justify-between gap-4">
          <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
            Let search engines find me. When disabled, your profile will not
            appear in Google or other search results.
          </p>
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              className="sr-only peer"
              checked={settings.allowSearchIndexing !== false}
              onChange={() => toggleSetting("allowSearchIndexing")}
              aria-label="Let search engines find me"
            />
            <div className="w-9 h-5 bg-gray-200 peer-focus:outline-hidden peer-focus:ring-4 peer-focus:ring-purple-300 dark:peer-focus:ring-purple-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-gray-600 peer-checked:bg-purple-600"></div>
          </label>
        </div>
      </div>
    </div>
  );
}
