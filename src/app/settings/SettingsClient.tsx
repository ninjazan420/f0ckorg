"use client";
import { Footer } from "@/components/Footer";
import { useTheme } from "@/context/ThemeContext";
import { RandomLogo } from "@/components/RandomLogo";
import { useState, ChangeEvent, useEffect, useCallback } from "react";
import { SettingsPremium } from "./SettingsPremium";
import { WebhookSettings } from "./WebhookSettings";
import { DataExport } from "./DataExport";
import { PushNotificationSettings } from "./PushNotificationSettings";
import { ContentFiltersSettings } from "./ContentFiltersSettings";
import Switch from "@/components/ui/Switch";
import { useSettings } from "@/hooks/useSettings";
import { useSession } from "next-auth/react";
import { sanitizeNotificationSettings } from "@/lib/notificationSettings";

interface SettingsClientProps {
  userRole: "user" | "premium" | "moderator" | "admin" | "banned";
}

const SettingRow = ({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
}) => (
  <div className="group flex items-center justify-between py-3.5 px-3 rounded-xl transition-colors duration-200 hover:bg-purple-500/5 dark:hover:bg-purple-500/5 last:border-0">
    <div className="flex flex-col gap-0.5 pr-4">
      <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
        {label}
      </span>
      {description && (
        <span
          id={`${label}-description`}
          className="text-xs text-gray-600 dark:text-gray-400 leading-relaxed"
        >
          {description}
        </span>
      )}
    </div>
    <Switch
      checked={checked}
      onChange={onChange}
      disabled={disabled}
      aria-label={label}
      aria-describedby={description ? `${label}-description` : undefined}
    />
  </div>
);

const SectionCard = ({
  title,
  emoji,
  children,
  variant = "default",
}: {
  title: string;
  emoji?: string;
  children: React.ReactNode;
  variant?: "default" | "premium";
}) => (
  <section
    className={`rounded-2xl backdrop-blur-sm border transition-all duration-300 p-5 ${
      variant === "premium"
        ? "bg-gradient-to-br from-purple-500/10 via-pink-500/5 to-violet-500/10 border-purple-500/20"
        : "bg-white/50 dark:bg-white/5 border-gray-200/50 dark:border-white/10"
    }`}
  >
    <h2 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2 mb-4 font-[family-name:var(--font-space-grotesk)]">
      {emoji && <span className="text-base">{emoji}</span>}
      {title}
    </h2>
    <div className="divide-y divide-gray-100 dark:divide-white/5">
      {children}
    </div>
  </section>
);

export default function SettingsClient({
  userRole = "user",
}: SettingsClientProps) {
  const { theme, toggleTheme } = useTheme();
  // Verhaltens-Settings (Autoplay/Blur) kommen aus der EINEN Quelle useSettings
  // (Backend + localStorage + Live-Broadcast) — kein paralleler Local-State mehr.
  const { settings: behaviorSettings, updateSetting } = useSettings();
  const { data: session } = useSession();
  const [settings, setSettings] = useState({
    nickname: "",
    nicknameStyle: undefined as { type: "solid" | "gradient" | "animated"; value: string | string[] } | undefined,
    font: undefined as string | undefined,
    avatarFrame: undefined as "glow" | "fire" | "ice" | "emerald" | "neon" | "gold" | "rainbow" | null | undefined,
    premium: {
      maxGifSize: false,
      keepOriginalVideoQuality: false,
      hideAds: false,
      pools: {
        enabled: false,
        privatePools: false,
      },
      tags: {
        favorites: false,
        customCategories: false,
      },
    },
    notifications: {
      comments: true,
      replies: true,
      likes: true,
      favorites: true,
      mentions: true,
      system: true,
      newFollowers: true,
      dms: true,
      tagUpdates: true,
      premiumGifts: true,
    },
  });

  const [isSavingPremium, setIsSavingPremium] = useState(false);

  // Save premium settings to backend
  const savePremiumSettings = useCallback(async (newSettings: typeof settings) => {
    setIsSavingPremium(true);
    try {
      await fetch("/api/user", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          premiumSettings: {
            nicknameStyle: newSettings.nicknameStyle || null,
            avatarFrame: newSettings.avatarFrame || null,
            font: newSettings.font || null,
            hideAds: newSettings.premium.hideAds,
            maxGifSize: newSettings.premium.maxGifSize,
            keepOriginalVideoQuality: newSettings.premium.keepOriginalVideoQuality,
          },
        }),
      });
    } catch (error) {
      console.error("Failed to save premium settings:", error);
    } finally {
      setIsSavingPremium(false);
    }
  }, []);

  const getStoredSettings = () => {
    try {
      const rawSettings = localStorage.getItem("settings");
      if (!rawSettings) return {};
      return JSON.parse(rawSettings);
    } catch (error) {
      console.error("Failed to parse settings from localStorage:", error);
      return {};
    }
  };

  useEffect(() => {
    const parsedSettings = getStoredSettings();
    // Only seed premium/notification fields here — privacy lives in /account
    // (ProfileData.privacySettings) and behavior (autoplay/blur/theme) belongs
    // to useSettings (backend + broadcast). Single owner per key.
    // Legacy dead keys (ex-"Enhanced Notifications"/"Private Messaging"
    // toggles) are stripped so stale localStorage can't resurrect them.
    const storedPremium = { ...(parsedSettings.premium || {}) };
    delete storedPremium.notifications;
    delete storedPremium.messaging;
    setSettings((prev) => ({
      ...prev,
      premium: {
        ...prev.premium,
        ...storedPremium,
      },
      notifications: sanitizeNotificationSettings({
        ...parsedSettings.notifications,
      }),
      ...(parsedSettings.nicknameStyle && { nicknameStyle: parsedSettings.nicknameStyle }),
      ...(parsedSettings.nickname && { nickname: parsedSettings.nickname }),
      ...(parsedSettings.font && { font: parsedSettings.font }),
      ...(parsedSettings.avatarFrame !== undefined && { avatarFrame: parsedSettings.avatarFrame }),
    }));

    // Load premium settings + notification preferences from backend
    fetch("/api/user", { cache: "no-store" })
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (data?.notificationSettings) {
          const serverPrefs = sanitizeNotificationSettings(
            data.notificationSettings,
          );
          setSettings((prev) => ({
            ...prev,
            notifications: serverPrefs,
          }));
        }
        if (data?.premiumSettings) {
          setSettings((prev) => ({
            ...prev,
            nicknameStyle: data.premiumSettings.nicknameStyle || prev.nicknameStyle,
            avatarFrame: data.premiumSettings.avatarFrame || prev.avatarFrame,
            font: data.premiumSettings.font || prev.font,
            premium: {
              ...prev.premium,
              hideAds: data.premiumSettings.hideAds ?? prev.premium.hideAds,
              maxGifSize: data.premiumSettings.maxGifSize ?? prev.premium.maxGifSize,
              keepOriginalVideoQuality: data.premiumSettings.keepOriginalVideoQuality ?? prev.premium.keepOriginalVideoQuality,
            },
          }));
        }
      })
      .catch(() => {});
  }, []);

  // Behavior toggles (autoplay/blur): single write path — useSettings
  // persists (local + backend), ThemeContext and all views follow live.
  const handleBehaviorChange =
    (setting: "blurNsfw" | "autoplayGifs" | "autoplayVideos" | "muteAutoplay") =>
    (e: ChangeEvent<HTMLInputElement>) => {
      updateSetting(setting, e.target.checked);
    };

  // Per-type notification opt-outs: single owner is the backend
  // (PUT /api/user { notificationSettings }); enforced server-side by
  // NotificationService.createNotification. localStorage is not used.
  const handleNotificationChange =
    (setting: "comments" | "replies" | "likes" | "favorites" | "mentions" | "system" | "newFollowers" | "dms" | "tagUpdates" | "premiumGifts") =>
    (e: ChangeEvent<HTMLInputElement>) => {
      const newValue = e.target.checked;
      setSettings((prev) => {
        const next = {
          ...prev,
          notifications: { ...prev.notifications, [setting]: newValue },
        };
        fetch("/api/user", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            notificationSettings: next.notifications,
          }),
        }).catch((error) => {
          console.error("Failed to save notification setting:", error);
        });
        return next;
      });
    };

  // Persist premium settings to localStorage
  useEffect(() => {
    const parsedSettings = getStoredSettings();
    localStorage.setItem(
      "settings",
      JSON.stringify({
        ...parsedSettings,
        premium: settings.premium,
        nickname: settings.nickname,
        nicknameStyle: settings.nicknameStyle,
        font: settings.font,
        avatarFrame: settings.avatarFrame,
      }),
    );
  }, [settings.premium, settings.nickname, settings.nicknameStyle, settings.font, settings.avatarFrame]);

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-3xl flex-grow">
        <h1 className="text-3xl font-bold mb-10 text-center text-gray-900 dark:text-white font-[family-name:var(--font-space-grotesk)]">
          Settings
        </h1>

        <div className="space-y-5">
          <div id="section-subscription" className="scroll-mt-24">
          <SectionCard title="Premium Features" emoji="💎" variant="premium">
            <SettingsPremium
              settings={settings as any}
              setSettings={(updater: any) => {
                setSettings((prev: any) => {
                  const newSettings = typeof updater === "function"
                    ? updater(prev)
                    : { ...prev, ...updater };
                  return newSettings;
                });
              }}
              userRole={userRole}
              onSave={savePremiumSettings}
            />
          </SectionCard>
          </div>

          <div id="section-behavior" className="scroll-mt-24">
          <SectionCard title="General" emoji="⚙️">
            <SettingRow
              label="Dark Mode"
              description="Switch between light and dark themes"
              checked={theme === "dark"}
              onChange={toggleTheme}
            />
            <SettingRow
              label="Blur NSFW Content"
              description="Blur images marked as not safe for work"
              checked={behaviorSettings.blurNsfw}
              onChange={handleBehaviorChange("blurNsfw")}
            />
            <SettingRow
              label="Auto-play GIFs"
              description="Automatically play animated GIFs"
              checked={behaviorSettings.autoplayGifs}
              onChange={handleBehaviorChange("autoplayGifs")}
            />
            <SettingRow
              label="Autoplay Videos"
              description="Automatically start video playback"
              checked={behaviorSettings.autoplayVideos}
              onChange={handleBehaviorChange("autoplayVideos")}
            />
            <SettingRow
              label="Mute Autoplay Videos"
              description="Start videos muted when autoplaying"
              checked={behaviorSettings.muteAutoplay}
              onChange={handleBehaviorChange("muteAutoplay")}
            />
          </SectionCard>
          </div>

          <div id="section-content-filters" className="scroll-mt-24">
          <SectionCard title="Content filters" emoji="🚫">
            <ContentFiltersSettings />
          </SectionCard>
          </div>

          <SectionCard title="Notifications" emoji="🔔">
            <SettingRow
              label="Comments"
              description="Get notified when someone comments on your posts"
              checked={settings.notifications.comments}
              onChange={handleNotificationChange("comments")}
            />
            <SettingRow
              label="Comment Replies"
              description="Get notified when someone replies to your comment"
              checked={settings.notifications.replies}
              onChange={handleNotificationChange("replies")}
            />
            <SettingRow
              label="Mentions"
              description="Get notified when someone mentions you in a comment"
              checked={settings.notifications.mentions}
              onChange={handleNotificationChange("mentions")}
            />
            <SettingRow
              label="Likes"
              description="Get notified when someone likes your post"
              checked={settings.notifications.likes}
              onChange={handleNotificationChange("likes")}
            />
            <SettingRow
              label="Favorites"
              description="Get notified when someone favorites your post"
              checked={settings.notifications.favorites}
              onChange={handleNotificationChange("favorites")}
            />
            <SettingRow
              label="System Updates"
              description="Get notified about important system updates"
              checked={settings.notifications.system}
              onChange={handleNotificationChange("system")}
            />
            <SettingRow
              label="New Followers"
              description="Get notified when someone follows you"
              checked={settings.notifications.newFollowers}
              onChange={handleNotificationChange("newFollowers")}
            />
            <SettingRow
              label="Direct Messages"
              description="Get notified when someone sends you a message"
              checked={settings.notifications.dms}
              onChange={handleNotificationChange("dms")}
            />
            <SettingRow
              label="Tag Updates"
              description="Get notified about new posts in tags you favorited"
              checked={settings.notifications.tagUpdates}
              onChange={handleNotificationChange("tagUpdates")}
            />
            <SettingRow
              label="Premium Gifts"
              description="Get notified when you receive, send or redeem a Premium gift"
              checked={settings.notifications.premiumGifts}
              onChange={handleNotificationChange("premiumGifts")}
            />

            {/* Browser push for the notification types above. Own opt-in:
                the push service worker is only registered after the user
                grants the Notification permission from here or the bell. */}
            <PushNotificationSettings />
          </SectionCard>

          {session?.user && (
            <SectionCard title="Webhooks" emoji="🔗">
              <div className="px-3 py-2">
                <WebhookSettings />
              </div>
            </SectionCard>
          )}

          {session?.user && (
            <SectionCard title="Export Data" emoji="📦">
              <div className="px-3 py-2">
                <DataExport />
              </div>
            </SectionCard>
          )}
        </div>
      </div>

      <Footer />
    </div>
  );
}
