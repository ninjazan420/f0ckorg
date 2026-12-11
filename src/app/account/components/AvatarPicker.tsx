"use client";

import { useState, useRef, useEffect } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { Pencil, Trash2, Loader2, Sparkles } from "lucide-react";
import { getImageUrlWithCacheBuster } from "@/lib/utils";
import { PremiumAvatar } from "@/components/PremiumAvatar";
import {
  AVATAR_FREE_MAX_BYTES,
  AVATAR_PREMIUM_MAX_BYTES,
  isAnimatedAvatarUrl,
  isPremiumAvatarUser,
} from "@/lib/avatar";

interface AvatarPickerProps {
  username: string;
  currentAvatar: string | null;
  onAvatarChanged: (newAvatarUrl: string | null) => void;
}

const FREE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PREMIUM_TYPES = [...FREE_TYPES, "image/gif"];

function formatMb(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export function AvatarPicker({
  username,
  currentAvatar,
  onAvatarChanged,
}: AvatarPickerProps) {
  const { data: session, update: updateSession } = useSession();
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requiresPremium, setRequiresPremium] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [displayAvatar, setDisplayAvatar] = useState<string | null>(
    currentAvatar,
  );
  const [forceRender, setForceRender] = useState(0);

  const sessionUser = session?.user as unknown as {
    role?: string | null;
    isPremium?: boolean | null;
    premium?: { isActive?: boolean | null } | null;
  } | undefined;
  // Same tier logic as the server (role premium/admin/moderator or active subscription).
  const isPremium = isPremiumAvatarUser(sessionUser);
  const maxBytes = isPremium ? AVATAR_PREMIUM_MAX_BYTES : AVATAR_FREE_MAX_BYTES;
  const allowedTypes = isPremium ? PREMIUM_TYPES : FREE_TYPES;

  // Update display when currentAvatar changes
  useEffect(() => {
    setDisplayAvatar(currentAvatar);
    setForceRender((prev) => prev + 1);
  }, [currentAvatar]);

  // Function to get default avatar URL
  const getDefaultAvatarUrl = () => {
    return `/images/defaultavatar.png`;
  };

  // Improved function to upload avatar
  const uploadAvatar = async (file: File) => {
    setIsUploading(true);
    setError(null);
    setRequiresPremium(false);

    try {
      const formData = new FormData();
      formData.append("avatar", file);

      const response = await fetch("/api/user/avatar", {
        method: "POST",
        body: formData,
        cache: "no-store",
        headers: {
          "Cache-Control": "no-cache",
        },
      });

      const text = await response.text();

      // Check if response is empty
      if (!text) {
        throw new Error("Empty response received from server");
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        console.error("Error parsing response:", e, "Response text:", text);
        throw new Error("Invalid server response format");
      }

      if (!response.ok || !data.success) {
        if (data.requiresPremium) setRequiresPremium(true);
        throw new Error(data.error || "Failed to upload avatar");
      }

      // Add a unique timestamp to ensure the browser loads the new image
      const timestamp = Date.now();
      const newAvatarUrl = data.avatarUrl.includes("?")
        ? `${data.avatarUrl}&t=${timestamp}`
        : `${data.avatarUrl}?t=${timestamp}`;

      // Update local display
      setDisplayAvatar(newAvatarUrl);
      setForceRender((prev) => prev + 1);

      // Call the provided callback function with the new avatar URL
      onAvatarChanged(newAvatarUrl);

      // Trigger session update to propagate changes to other components (like Navbar)
      await updateSession({
        ...session,
        user: {
          ...session?.user,
          avatar: data.avatarUrl, // Use clean URL for session
        },
      });

      // Wait a bit for the file to be fully written and accessible
      await new Promise((resolve) => setTimeout(resolve, 500));

      // Dispatch a global event to update all avatar displays
      window.dispatchEvent(
        new CustomEvent("avatar-updated", {
          detail: {
            newAvatarUrl: data.avatarUrl, // Use the original URL without timestamp for session update
            timestamp: timestamp,
          },
        }),
      );

      // No page reload - we'll update the UI without disrupting the user experience
    } catch (err) {
      console.error("Avatar upload error:", err);
      setError(
        err instanceof Error ? err.message : "Unknown error during upload",
      );
    } finally {
      setIsUploading(false);
    }
  };

  // Improved function to delete avatar
  const deleteAvatar = async () => {
    if (!displayAvatar || displayAvatar.includes("defaultavatar")) return;

    setIsUploading(true);
    setError(null);
    setRequiresPremium(false);

    try {
      const response = await fetch("/api/user/avatar", {
        method: "DELETE",
        cache: "no-store",
        headers: {
          "Cache-Control": "no-cache",
        },
      });

      const text = await response.text();

      // Check if response is empty
      if (!text) {
        throw new Error("Empty response received from server");
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        console.error("Error parsing response:", e, "Response text:", text);
        throw new Error("Invalid server response format");
      }

      if (!response.ok || !data.success) {
        throw new Error(data.error || "Failed to delete avatar");
      }

      // Update local display
      setDisplayAvatar(null);
      setForceRender((prev) => prev + 1);

      // Call the provided callback function with null to reset to default
      onAvatarChanged(null);

      // Wait a bit for the deletion to be processed
      await new Promise((resolve) => setTimeout(resolve, 300));

      // Dispatch a global event to update all avatar displays
      window.dispatchEvent(
        new CustomEvent("avatar-updated", {
          detail: {
            newAvatarUrl: null,
            timestamp: Date.now(),
          },
        }),
      );

      // No page reload - we'll update the UI without disrupting the user experience
    } catch (err) {
      console.error("Avatar deletion error:", err);
      setError(
        err instanceof Error ? err.message : "Unknown error during deletion",
      );
    } finally {
      setIsUploading(false);
    }
  };

  // Function to handle file upload — tier-aware client validation
  // (server re-validates by magic number + tier, this is only UX).
  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset input so the same file can be picked again after an error
    event.target.value = "";
    if (!file) return;

    if (file.size > maxBytes) {
      setRequiresPremium(false);
      setError(
        `Image must not exceed ${formatMb(maxBytes)} (${isPremium ? "Premium" : "free"} limit).`,
      );
      return;
    }

    if (!allowedTypes.includes(file.type)) {
      if (file.type === "image/gif" && !isPremium) {
        setRequiresPremium(true);
        setError(
          "Animated GIF avatars require Premium. Upgrade to use GIF avatars, or upload a static JPG, PNG or WEBP image.",
        );
      } else {
        setRequiresPremium(false);
        setError(
          isPremium
            ? "Please upload an image in JPG, PNG, GIF or WEBP format"
            : "Please upload a static image in JPG, PNG or WEBP format",
        );
      }
      return;
    }

    uploadAvatar(file);
  };

  // Dynamically determine if the avatar should be displayed
  const hasAvatar =
    Boolean(displayAvatar) && !displayAvatar?.includes("defaultavatar");
  const avatarSrc = hasAvatar
    ? getImageUrlWithCacheBuster(displayAvatar as string)
    : getDefaultAvatarUrl();
  const avatarAnimated = hasAvatar && isAnimatedAvatarUrl(avatarSrc);

  return (
    <div className="relative group">
      <div
        className="w-32 h-32 rounded-full overflow-hidden bg-gray-200 dark:bg-gray-700"
        role="img"
        aria-label={`${username || "User"}'s avatar${avatarAnimated ? " (animated)" : ""}`}
      >
        {isUploading ? (
          <div
            className="w-full h-full flex items-center justify-center bg-gray-200 dark:bg-gray-700"
            role="status"
            aria-label="Uploading avatar"
          >
            <Loader2 className="w-8 h-8 text-purple-600 animate-spin" />
          </div>
        ) : (
          /* PremiumAvatar preserves GIF animation and swaps in the static
             `_static.jpg` poster when the OS requests reduced motion. The
             outer circle clips it; no frame here (frame preview lives on
             /premium). `key` forces a reload after upload/delete. */
          <PremiumAvatar
            key={forceRender}
            src={avatarSrc}
            alt={`${username || "User"}'s avatar${avatarAnimated ? " (animated)" : ""}`}
            size={128}
            priority
          />
        )}
      </div>

      {/* Tier hint */}
      <p className="mt-2 text-xs text-gray-500 dark:text-gray-400 max-w-32">
        {isPremium ? (
          <>Premium: static or animated GIF up to {formatMb(maxBytes)}.</>
        ) : (
          <>
            Static JPG, PNG or WEBP up to {formatMb(maxBytes)}.{" "}
            <Link
              href="/premium"
              className="text-purple-600 dark:text-purple-400 hover:underline font-medium inline-flex items-center gap-0.5"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              GIF avatars with Premium
            </Link>
          </>
        )}
      </p>

      {/* Avatar Controls — pill buttons below the hint, in the same style
          family as "Edit Profile" on the account page. They used to float
          as round icons on the avatar's bottom-right corner, which collided
          with the tier hint text underneath. */}
      <div className="mt-3 space-y-1.5">
        <button
          onClick={() => fileInputRef.current?.click()}
          className="w-full py-1.5 px-3 text-xs rounded-lg text-center bg-gray-200 hover:bg-gray-300 dark:bg-gray-800 dark:hover:bg-gray-700 transition-all transform hover:scale-[1.02] active:scale-[0.98] inline-flex items-center justify-center gap-1.5"
          disabled={isUploading}
          title={isPremium ? "Upload avatar (JPG, PNG, GIF, WEBP)" : "Upload avatar (JPG, PNG, WEBP)"}
        >
          <Pencil className="w-3 h-3" aria-hidden="true" />
          {hasAvatar ? "Change avatar" : "Upload avatar"}
        </button>

        {hasAvatar && (
          <button
            onClick={deleteAvatar}
            className="w-full py-1.5 px-3 text-xs rounded-lg text-center bg-red-50 hover:bg-red-100 dark:bg-red-900/20 dark:hover:bg-red-900/40 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800/50 transition-all transform hover:scale-[1.02] active:scale-[0.98] inline-flex items-center justify-center gap-1.5"
            disabled={isUploading}
          >
            <Trash2 className="w-3 h-3" aria-hidden="true" />
            Remove avatar
          </button>
        )}
      </div>

      {/* Hidden file input element */}
      <input
        type="file"
        ref={fileInputRef}
        className="hidden"
        accept={allowedTypes.join(",")}
        onChange={handleFileChange}
        aria-label="Choose avatar image"
      />

      {/* Error message */}
      {error && (
        <div className="mt-2 text-sm text-red-500 max-w-48" role="alert">
          <p>{error}</p>
          {requiresPremium && (
            <Link
              href="/premium"
              className="mt-1 inline-flex items-center gap-1 text-purple-600 dark:text-purple-400 hover:underline font-medium"
            >
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              Upgrade to Premium
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
