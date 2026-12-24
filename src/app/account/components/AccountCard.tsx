"use client";

import { useState, useEffect, useCallback, useRef } from 'react';
import { useSession } from 'next-auth/react';
import Image from 'next/image';
import Link from 'next/link';
import { AvatarPicker } from './AvatarPicker';
import { PremiumPanel } from './PremiumPanel';
import { ProfileThemeEditor } from './ProfileThemeEditor';
import { ReactElement } from 'react';
import { toast } from 'sonner';
import { getImageUrlWithCacheBuster } from '@/lib/utils';
import { ProfileHeader } from "./ProfileHeader";
import { ProfileInfo } from "./ProfileInfo";
import { PrivacySettings } from "./PrivacySettings";
import { SecurityIntegrations } from "./SecurityIntegrations";
import { PasswordChangeSection } from "./PasswordChangeSection";
import { RecentActivity } from "./RecentActivity";
import { DeleteAccountSection } from "./DeleteAccountSection";
import { GiftPremiumButton } from "@/components/GiftPremiumModal";
import { PointsCalculator } from "@/components/PointsCalculator";
import { invalidatePremiumSettings } from "@/hooks/usePremiumSettings";

interface ActivityItem {
  id: string;
  type: "comment" | "like" | "favorite" | "upload" | "post" | "tag";
  text: string;
  date: string;
  emoji: string;
  content?: string;
  post: {
    id: string | null;
    title: string;
    imageUrl: string;
    type: "image" | "video" | "gif";
    nsfw?: boolean;
    numericId?: string | number | null;
  };
}

interface ProfileData {
  nickname: string;
  bio: string;

  joinDate: string;
  lastLogin: string; // Newly added
  uploads: number;
  favorites: number;
  likedPosts: number;
  dislikedPosts: number;
  comments: number; // Added this property
  tags: number; // Added this property
  pools: number; // Added this property
  privacySettings: {
    isProfilePrivate: boolean;
    showBio: boolean;
    showComments: boolean;
    showLikes: boolean;
    showDislikes: boolean;
    showFavorites: boolean;
    showUploads: boolean;
    // Same key as /settings used before the move — only the placement changed.
    allowSearchIndexing: boolean;
    /** Premium banner on /users cards and the /post uploader box. */
    showProfileHeader: boolean;
    showVisitors: boolean;
    invisibleBrowsing: boolean;
  };
  recentActivity: ActivityItem[];
  /** Active time-limited restrictions (server: GET /api/user). */
  restrictions?: {
    uploads: { active: boolean; until: string | null; permanent: boolean; reason?: string | null };
    comments: { active: boolean; until: string | null; permanent: boolean; reason?: string | null };
  } | null;
  email: string;
  createdAt: string;
  lastSeen: string;
}

export function AccountCard() {
  const { data: session, update: updateSession } = useSession();
  const userId = session?.user?.id ?? null;
  const hasLoadedProfileRef = useRef(false);

  const [profile, setProfile] = useState<ProfileData>({
    nickname: "", // Initialize empty
    bio: "",

    joinDate: "2023-12-24",
    lastLogin: "2024-01-10T15:45:00", // Newly added
    uploads: 0,
    favorites: 0,
    likedPosts: 0,
    dislikedPosts: 0,
    comments: 0, // Initialize with 0
    tags: 0, // Initialize with 0
    pools: 0, // Initialize with 0
    restrictions: null,
    privacySettings: {
      isProfilePrivate: false,
      showBio: true,
      showComments: true,
      showLikes: true,
      showDislikes: true,
      showFavorites: true,
      showUploads: true,
      allowSearchIndexing: true,
      showProfileHeader: true,
      showVisitors: true,
      invisibleBrowsing: false,
    },
    recentActivity: [],
    email: "",
    createdAt: new Date().toISOString(),
    lastSeen: new Date().toISOString(),
  });

  const [avatarUrl, setAvatarUrl] = useState<string | null>(
    session?.user?.avatar || null,
  );

  const [userInfo, setUserInfo] = useState({
    hasPassword: false,
    discordId: null as string | null,
    githubId: null as string | null,
  });

  const [activityLoading, setActivityLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [isSignedOut, setIsSignedOut] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  // Refresh session after OAuth account linking to update avatar/ids
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("discord-linked") === "true" || params.get("github-linked") === "true") {
      // Clean URL
      window.history.replaceState({}, "", window.location.pathname);
      // Refresh session to get latest user data
      updateSession().catch(console.error);
    }
  }, [updateSession]);

  // Separate effect for user data and avatar (higher priority)
  useEffect(() => {
    const fetchUserData = async () => {
      try {
        // Skeleton only on the very first load; background refreshes keep the
        // current profile visible instead of flashing the placeholder.
        if (!hasLoadedProfileRef.current) setProfileLoading(true);
        setProfileError("");
        const response = await fetch("/api/user", {
          method: "GET",
          headers: {
            "Cache-Control": "no-cache",
          },
        });

        if (response.status === 401) {
          setIsSignedOut(true);
          return;
        }

        if (!response.ok) {
          throw new Error("Failed to fetch user data");
        }

        const userData = await response.json();

        setProfile((prev) => ({
          ...prev,
          nickname: userData.username || userData.name || "",
          bio: userData.bio || "",
          email: userData.email || "",
          createdAt: userData.createdAt || new Date().toISOString(),
          lastSeen: userData.lastSeen || new Date().toISOString(),
          uploads: userData.stats?.uploads || 0,
          favorites: userData.stats?.favorites || 0,
          likedPosts: userData.stats?.likes || 0,
          dislikedPosts: userData.stats?.dislikes || 0,
          comments: userData.stats?.comments || 0,
          tags: userData.stats?.tags || 0,
          pools: userData.stats?.pools || 0,
          restrictions: userData.restrictions ?? null,
          privacySettings: {
            isProfilePrivate: !!userData.privacySettings?.isProfilePrivate,
            showBio: userData.privacySettings?.showBio !== false,
            showComments: userData.privacySettings?.showComments !== false,
            showLikes: userData.privacySettings?.showLikes !== false,
            showDislikes: userData.privacySettings?.showDislikes !== false,
            showFavorites: userData.privacySettings?.showFavorites !== false,
            showUploads: userData.privacySettings?.showUploads !== false,
            allowSearchIndexing: userData.privacySettings?.allowSearchIndexing !== false,
            showProfileHeader: userData.privacySettings?.showProfileHeader !== false,
            showVisitors: userData.privacySettings?.showVisitors !== false,
            invisibleBrowsing: userData.privacySettings?.invisibleBrowsing === true,
          },
        }));

        setAvatarUrl(userData.avatar || userData.avatarUrl || null);

        setUserInfo({
          hasPassword: userData.hasPassword || false,
          discordId: userData.discordId || null,
          githubId: userData.githubId || null,
        });
      } catch (error) {
        console.error("Error fetching user data:", error);
        if (!hasLoadedProfileRef.current) {
          setProfileError("Could not load your profile. Check your connection and retry.");
        }
      } finally {
        hasLoadedProfileRef.current = true;
        setProfileLoading(false);
      }
    };

    if (userId) {
      fetchUserData();
    }
    // Deliberately NOT the session object: next-auth produces a new identity
    // on every focus/interval refetch, which used to restart this load (and
    // its skeleton) constantly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, retryCount]);

  const [redeemingDays, setRedeemingDays] = useState<number | null>(null);

  const handleRedeemPoints = async (days: 1 | 7 | 30) => {
    if (redeemingDays !== null) return;
    setRedeemingDays(days);
    try {
      const response = await fetch("/api/user/premium-points", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Cache-Control": "no-cache" },
        body: JSON.stringify({
          days,
          requestId:
            typeof crypto !== "undefined" && "randomUUID" in crypto
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        toast.error(data?.error || "Redemption failed. Please try again.");
        return;
      }
      toast.success(
        `${days} Premium day${days === 1 ? "" : "s"} added — active until ${data.endDate ? new Date(data.endDate).toLocaleDateString("en-US") : "soon"}.`,
      );
      setPremiumActive(true);
      invalidatePremiumSettings();
      void updateSession().catch(() => undefined);
      const refreshed = await fetch("/api/user/premium-points", {
        cache: "no-store",
      }).catch(() => null);
      if (refreshed?.ok) {
        const summary = await refreshed.json().catch(() => null);
        if (summary) {
          setPointsSummary({
            balance: Number(summary.balance) || 0,
            earnedToday: Number(summary.earnedToday) || 0,
          });
        }
      } else if (typeof data.balanceAfter === "number") {
        setPointsSummary((prev) =>
          prev ? { ...prev, balance: data.balanceAfter } : prev,
        );
      }
    } catch (error) {
      console.error("Error redeeming points:", error);
      toast.error("Redemption failed. Please try again.");
    } finally {
      setRedeemingDays(null);
    }
  };

  // Premium points + effective premium state (points card + visitor toggle).
  useEffect(() => {
    if (!session?.user) return;
    let cancelled = false;

    const load = async () => {
      try {
        const [pointsRes, premiumRes] = await Promise.all([
          fetch("/api/user/premium-points", { cache: "no-store" }).catch(() => null),
          fetch("/api/user/premium", { cache: "no-store" }).catch(() => null),
        ]);
        if (cancelled) return;
        if (pointsRes?.ok) {
          const data = await pointsRes.json().catch(() => null);
          if (data && !cancelled) {
            setPointsSummary({
              balance: Number(data.balance) || 0,
              earnedToday: Number(data.earnedToday) || 0,
            });
          }
        }
        if (premiumRes?.ok) {
          const data = await premiumRes.json().catch(() => null);
          if (data && !cancelled) setPremiumActive(data.isPremium === true);
        }
      } catch {
        // Points/premium chips are decoration; never break the account page.
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [session]);

  // Separate effect for activity feed (lower priority)
  useEffect(() => {
    const fetchActivity = async () => {
      if (!session?.user || profileLoading) return;

      try {
        setActivityLoading(true);
        const response = await fetch("/api/user/activity");
        if (!response.ok) {
          throw new Error("Failed to fetch activity");
        }

        const data = await response.json();

        setProfile((prev) => ({
          ...prev,
          recentActivity: data.activities || [],
        }));
      } catch (error) {
        console.error("Error fetching activity:", error);
      } finally {
        setActivityLoading(false);
      }
    };

    // Only fetch activity after profile data is loaded
    if (!profileLoading && userId) {
      fetchActivity();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, profileLoading]);

  const [isEditing, setIsEditing] = useState(false);
  const [pointsSummary, setPointsSummary] = useState<{
    balance: number;
    earnedToday: number;
  } | null>(null);
  const [premiumActive, setPremiumActive] = useState(false);

  // Improved handleSave function
  const handleSave = async () => {
    try {
      if (!session?.user) {
        console.error("No session found");
        return;
      }

      // Show loading toast
      const loadingToast = toast.loading("Saving profile...");

      // Prepare update data
      const updateData = {
        username: profile.nickname,
        name: profile.nickname,
        bio: profile.bio,
        email: profile.email,
        privacySettings: profile.privacySettings,
      };

      // Send update request
      const response = await fetch("/api/user", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
        },
        body: JSON.stringify(updateData),
      });

      // Handle error response
      if (!response.ok) {
        const data = await response.json();
        toast.dismiss(loadingToast);
        throw new Error(data.error || "Error saving profile");
      }

      // Parse response data
      const updatedData = await response.json();

      // Update local state with server data
      setProfile((prev) => ({
        ...prev,
        nickname: updatedData.username || prev.nickname,
        email: updatedData.email || prev.email,
        bio: updatedData.bio || prev.bio,
      }));

      // Update session with data from API response
      await updateSession({
        ...session,
        user: {
          ...session.user,
          name: updatedData.username || session.user.name,
          username: updatedData.username || session.user.username,
          email: updatedData.email || session.user.email,
          bio: updatedData.bio, // Use response directly from server
        },
      });

      // Force a session refresh to ensure all data is updated
      setTimeout(() => {
        updateSession().catch((error) =>
          console.error("Failed to refresh session:", error),
        );
      }, 100);

      // Dismiss loading toast and show success message
      toast.dismiss(loadingToast);
      toast.success("Profile updated successfully");

      // Exit editing mode
      setIsEditing(false);
    } catch (error) {
      console.error("Error saving profile:", error);
      toast.error(
        error instanceof Error ? error.message : "Failed to save profile",
      );
    }
  };

  // Improved handleReset function to restore original values
  const handleReset = () => {
    // Fetch the latest user data to restore original values
    if (session?.user) {
      fetch("/api/user")
        .then((response) => {
          if (response.ok) {
            return response.json();
          }
          throw new Error("Failed to fetch user data");
        })
        .then((userData) => {
          // Restore original values from the server
          setProfile((prev) => ({
            ...prev,
            nickname: userData.username || userData.name || "",
            bio: userData.bio || "",
            email: userData.email || "",
            restrictions: userData.restrictions ?? null,
            privacySettings: {
              isProfilePrivate: !!userData.privacySettings?.isProfilePrivate,
              showBio: userData.privacySettings?.showBio !== false,
              showComments: userData.privacySettings?.showComments !== false,
              showLikes: userData.privacySettings?.showLikes !== false,
              showDislikes: userData.privacySettings?.showDislikes !== false,
              showFavorites: userData.privacySettings?.showFavorites !== false,
              showUploads: userData.privacySettings?.showUploads !== false,
              allowSearchIndexing: userData.privacySettings?.allowSearchIndexing !== false,
              showProfileHeader: userData.privacySettings?.showProfileHeader !== false,
              showVisitors: userData.privacySettings?.showVisitors !== false,
              invisibleBrowsing: userData.privacySettings?.invisibleBrowsing === true,
            },
          }));
        })
        .catch((error) => {
          console.error("Error fetching user data for reset:", error);
        });
    }

    // Exit editing mode
    setIsEditing(false);
  };

  const handlePrivacySave = async (
    newSettings: Omit<
      ProfileData["privacySettings"],
      | "allowSearchIndexing"
      | "showProfileHeader"
      | "showVisitors"
      | "invisibleBrowsing"
    > & {
      allowSearchIndexing?: boolean;
      showProfileHeader?: boolean;
      showVisitors?: boolean;
      invisibleBrowsing?: boolean;
    },
  ) => {
    // Normalize the optional flags (backend + ProfileData treat missing as
    // enabled: `!== false`). `showProfileHeader` is edited in the Profile
    // header section; a partial save keeps whatever is stored.
    const normalized: ProfileData["privacySettings"] = {
      ...newSettings,
      allowSearchIndexing: newSettings.allowSearchIndexing !== false,
      showProfileHeader:
        newSettings.showProfileHeader ??
        profile.privacySettings.showProfileHeader,
      showVisitors:
        newSettings.showVisitors ?? profile.privacySettings.showVisitors,
      invisibleBrowsing:
        newSettings.invisibleBrowsing ??
        profile.privacySettings.invisibleBrowsing,
    };
    const response = await fetch("/api/user", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-cache",
      },
      body: JSON.stringify({ privacySettings: normalized }),
    });

    if (!response.ok) {
      throw new Error("Failed to save privacy settings");
    }

    setProfile((prev) => ({
      ...prev,
      privacySettings: normalized,
    }));
  };

  // Banner visibility (privacySettings.showProfileHeader). Lives in the
  // "Profile header" section, so the toggle and the image it controls are
  // never apart.
  const handleBannerVisibilityChange = async (visible: boolean) => {
    const previous = profile.privacySettings.showProfileHeader;
    setProfile((prev) => ({
      ...prev,
      privacySettings: { ...prev.privacySettings, showProfileHeader: visible },
    }));

    try {
      const response = await fetch("/api/user", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-cache",
        },
        body: JSON.stringify({ privacySettings: { showProfileHeader: visible } }),
      });
      if (!response.ok) throw new Error("Failed to save banner visibility");
    } catch (error) {
      console.error("Error saving banner visibility:", error);
      setProfile((prev) => ({
        ...prev,
        privacySettings: { ...prev.privacySettings, showProfileHeader: previous },
      }));
      toast.error("Could not save the banner setting. Try again.");
    }
  };

  // Avatar functions
  const handleAvatarChange = async (newAvatarUrl: string | null) => {
    setAvatarUrl(newAvatarUrl);

    // Update session immediately with new avatar
    if (session?.user) {
      try {
        await updateSession({
          ...session,
          user: {
            ...session.user,
            avatar: newAvatarUrl,
          },
        });
      } catch (error) {
        console.error("Failed to update session:", error);
      }
    }
  };

  const getAvatarUrl = () => {
    return avatarUrl || `/images/defaultavatar.png`;
  };

  const handleBioChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const text = e.target.value;
    if (text.length <= 250) {
      setProfile((prev) => ({ ...prev, bio: text }));
    }
  };

  return (
    <div className="space-y-6">
      {profileLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8" aria-live="polite" aria-busy="true">
          {[0, 1].map((i) => (
            <div key={i} className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 animate-pulse">
              <div className="h-5 w-40 rounded bg-gray-200 dark:bg-gray-700 mb-4" />
              <div className="space-y-3">
                <div className="h-10 rounded-lg bg-gray-200 dark:bg-gray-700" />
                <div className="h-10 rounded-lg bg-gray-200 dark:bg-gray-700" />
                <div className="h-20 rounded-lg bg-gray-200 dark:bg-gray-700" />
              </div>
            </div>
          ))}
          <p className="text-xs text-gray-400 lg:col-span-2">Loading your profile...</p>
        </div>
      ) : isSignedOut ? (
        <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 text-center">
          <h2 className="text-xl font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-white mb-2">
            Sign in to manage your account
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
            Your profile, privacy and login settings live here once you are signed in.
          </p>
          <Link
            href="/login"
            className="inline-block px-4 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-medium transition-all text-sm"
          >
            Sign in
          </Link>
        </div>
      ) : profileError ? (
        <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-2 text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg p-3" role="alert">
            <span>{profileError}</span>
            <button onClick={() => setRetryCount((c) => c + 1)} className="shrink-0 underline hover:no-underline">
              Retry
            </button>
          </div>
        </div>
      ) : (
      <>
      {/* Active time-limited restrictions: uploads/comments the staff has
          paused for this account. Shown first so the user sees the state (and
          the end date) instead of a bare 403 on the next try. */}
      {profile.restrictions &&
        (profile.restrictions.uploads.active || profile.restrictions.comments.active) && (
          <div
            role="alert"
            className="rounded-2xl border border-red-500/30 bg-red-500/10 p-4"
          >
            <p className="text-sm font-semibold text-red-700 dark:text-red-300">
              Your account is temporarily restricted
            </p>
            <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-red-600 dark:text-red-300/90">
              {profile.restrictions.uploads.active && (
                <li>
                  <strong>Uploads</strong> are suspended
                  {profile.restrictions.uploads.permanent
                    ? " permanently"
                    : profile.restrictions.uploads.until
                      ? ` until ${new Date(profile.restrictions.uploads.until).toLocaleString("en-US", {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}`
                      : ""}
                  .
                  {profile.restrictions.uploads.reason
                    ? ` Reason: ${profile.restrictions.uploads.reason}`
                    : ""}
                </li>
              )}
              {profile.restrictions.comments.active && (
                <li>
                  <strong>Comments</strong> are paused
                  {profile.restrictions.comments.permanent
                    ? " permanently"
                    : profile.restrictions.comments.until
                      ? ` until ${new Date(profile.restrictions.comments.until).toLocaleString("en-US", {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}`
                      : ""}
                  .
                  {profile.restrictions.comments.reason
                    ? ` Reason: ${profile.restrictions.comments.reason}`
                    : ""}
                </li>
              )}
            </ul>
            <p className="mt-1.5 text-[11px] text-red-500/80 dark:text-red-300/70">
              Likes, reactions and browsing stay available. Contact the team if
              you think this is a mistake.
            </p>
          </div>
        )}

      {/* Profile Section — one full-width card: avatar + buttons on the left,
          the nickname/email/bio fields on the right (the old two-column grid
          left the columns at wildly different heights and burned vertical
          space for nothing). Privacy settings sit directly below. */}
      <div id="section-profile" className="mb-6 scroll-mt-24">
        <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800">
          <div className="flex flex-col md:flex-row gap-6">
            {/* Left — avatar, upload + actions */}
            <div className="w-full md:w-44 flex-shrink-0">
              <ProfileHeader
                nickname={profile.nickname}
                avatarUrl={avatarUrl}
                isEditing={isEditing}
                setIsEditing={setIsEditing}
                handleSave={handleSave}
                handleReset={handleReset}
                handleAvatarChange={handleAvatarChange}
                getAvatarUrl={getAvatarUrl}
              />
            </div>

            {/* Right — the account-style fields */}
            <div className="flex-1 min-w-0 md:border-l md:border-gray-200 md:dark:border-gray-700 md:pl-6">
              <ProfileInfo
                profile={profile}
                setProfile={(newProfile) =>
                  setProfile((prevProfile) => ({
                    ...prevProfile,
                    ...newProfile,
                  }))
                }
                isEditing={isEditing}
                handleBioChange={(bio) =>
                  handleBioChange({
                    target: { value: bio },
                  } as React.ChangeEvent<HTMLTextAreaElement>)
                }
              />
            </div>
          </div>
        </div>
      </div>

      {/* Password — above Login and Connections, the password is the more
          basic of the two login questions */}
      <div id="section-password" className="mb-6 scroll-mt-24">
        <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800">
          <h3 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400">
            Password
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-5">
            Change the password you sign in with, or set one when you registered
            through Discord or GitHub.
          </p>
          <PasswordChangeSection
            userEmail={profile.email}
            hasPassword={userInfo.hasPassword}
            isDiscordUser={!!userInfo.discordId}
            onPasswordSet={() =>
              setUserInfo((prev) => ({ ...prev, hasPassword: true }))
            }
          />
        </div>
      </div>

      {/* Login and Connections — Discord + GitHub */}
      <div id="section-security" className="mb-8 scroll-mt-24">
        <SecurityIntegrations userInfo={userInfo} setUserInfo={setUserInfo} />
      </div>

      {/* Premium Panel */}
      <PremiumPanel />

      {/* Premium points (7.1): earned by uploads, comments, likes and favorites.
          Redeem points for Premium days or gift Premium to someone else. */}
      <div id="section-premium-points" className="mb-8 scroll-mt-24">
      {pointsSummary && (
        <div className="rounded-2xl border border-purple-500/25 bg-gradient-to-r from-purple-500/10 via-pink-500/10 to-orange-500/10 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                Premium points
              </h3>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                Earned today:{" "}
                <span className="font-semibold text-purple-600 dark:text-purple-300">
                  {pointsSummary.earnedToday}
                </span>
              </p>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold tabular-nums text-purple-700 dark:text-purple-300">
                {pointsSummary.balance.toLocaleString("en-US")}
              </div>
              <div className="text-[11px] uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Points balance
              </div>
            </div>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
            Uploads, comments, likes and favorites slowly fill your balance
            (full rules in the Premium FAQ). 250 points buy one Premium day.
            Redeem them on your own account or gift them to a friend — by
            username or as a one-time gift link.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {([1, 7, 30] as const).map((days) => {
              const cost = days * 250;
              const affordable = pointsSummary.balance >= cost;
              return (
                <button
                  key={days}
                  type="button"
                  disabled={!affordable || redeemingDays !== null}
                  onClick={() => void handleRedeemPoints(days)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-purple-600 to-pink-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition enabled:hover:from-purple-500 enabled:hover:to-pink-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {redeemingDays === days ? "Redeeming…" : `${days}d Premium`}
                  <span className="rounded-full bg-white/20 px-1.5 py-px text-[10px] tabular-nums">
                    {cost} pts
                  </span>
                </button>
              );
            })}
            <GiftPremiumButton
              label="Gift Premium"
              className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-white/60 px-3 py-1.5 text-xs font-semibold text-purple-700 shadow-sm transition hover:bg-purple-500/10 disabled:cursor-not-allowed disabled:opacity-50 dark:border-purple-400/30 dark:bg-white/5 dark:text-purple-300 dark:hover:bg-purple-500/15"
              onPointsBalanceChange={(balance) =>
                setPointsSummary((prev) =>
                  prev ? { ...prev, balance } : prev,
                )
              }
            />
          </div>
          <PointsCalculator balance={pointsSummary.balance} />
        </div>
      )}
      </div>

      {/* Premium profile header — upload + live preview (honest upsell for
          non-premium accounts instead of a dead UI). */}
      <ProfileThemeEditor
        bannerVisible={profile.privacySettings.showProfileHeader}
        onBannerVisibilityChange={handleBannerVisibilityChange}
      />

      {/* Privacy Settings — same width as everything else */}
      <div id="section-privacy" className="mb-6 scroll-mt-24">
        <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800">
          <h3 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400 mb-4">
            Privacy
          </h3>
          <PrivacySettings
            privacySettings={profile.privacySettings}
            onSave={handlePrivacySave}
            premium={premiumActive}
          />
        </div>
      </div>


      {/* Full Width User Statistics Box */}
      <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 mb-8">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400">
            Your Statistics
          </h3>
          <Link
            href="/account/stats"
            className="text-sm text-purple-600 dark:text-purple-400 hover:underline font-medium"
          >
            My Stats
          </Link>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
          <a
            href={`/posts?uploader=${profile.nickname}`}
            className="text-center p-3 rounded-2xl bg-white/50 dark:bg-zinc-800/50 border border-zinc-200/50 dark:border-zinc-700/50 hover:bg-white/70 dark:hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <div className="text-2xl font-bold text-purple-600 dark:text-purple-400">
              {profile.uploads}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              Uploads
            </div>
          </a>

          <a
            href={`/comments?author=${profile.nickname}`}
            className="text-center p-3 rounded-2xl bg-white/50 dark:bg-zinc-800/50 border border-zinc-200/50 dark:border-zinc-700/50 hover:bg-white/70 dark:hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <div className="text-2xl font-bold text-blue-600 dark:text-blue-400">
              {profile.comments}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              Comments
            </div>
          </a>

          <a
            href={`/posts?liked_by=${profile.nickname}`}
            className="text-center p-3 rounded-2xl bg-white/50 dark:bg-zinc-800/50 border border-zinc-200/50 dark:border-zinc-700/50 hover:bg-white/70 dark:hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <div className="text-2xl font-bold text-green-600 dark:text-green-400">
              {profile.likedPosts}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              Likes
            </div>
          </a>

          <a
            href={`/posts?favorited_by=${profile.nickname}`}
            className="text-center p-3 rounded-2xl bg-white/50 dark:bg-zinc-800/50 border border-zinc-200/50 dark:border-zinc-700/50 hover:bg-white/70 dark:hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <div className="text-2xl font-bold text-pink-600 dark:text-pink-400">
              {profile.favorites}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              Favorites
            </div>
          </a>

          <a
            href={`/tags?creator=${profile.nickname}`}
            className="text-center p-3 rounded-2xl bg-white/50 dark:bg-zinc-800/50 border border-zinc-200/50 dark:border-zinc-700/50 hover:bg-white/70 dark:hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <div className="text-2xl font-bold text-orange-600 dark:text-orange-400">
              {profile.tags}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              Tags Created
            </div>
          </a>

          <a
            href={`/pools?creator=${profile.nickname}`}
            className="text-center p-3 rounded-2xl bg-white/50 dark:bg-zinc-800/50 border border-zinc-200/50 dark:border-zinc-700/50 hover:bg-white/70 dark:hover:bg-zinc-800/70 transition-colors cursor-pointer"
          >
            <div className="text-2xl font-bold text-cyan-600 dark:text-cyan-400">
              {profile.pools}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wide">
              Pools
            </div>
          </a>
        </div>

        <div className="mt-4 pt-4 border-t border-gray-200/50 dark:border-gray-700/50">
          <div className="text-center">
            <div className="text-sm text-gray-600 dark:text-gray-400">
              Member since{" "}
              {new Date(profile.createdAt).toLocaleDateString("en-US", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              Last seen{" "}
              {new Date(profile.lastSeen).toLocaleDateString("en-US", {
                year: "numeric",
                month: "short",
                day: "numeric",
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Full Width Recent Activity */}
      <RecentActivity
        activities={profile.recentActivity}
        activityLoading={activityLoading}
      />

      {/* Irreversible self-service account deletion (typed confirmation). */}
      <DeleteAccountSection username={profile.nickname} />
      </>
      )}
    </div>
  );
}
