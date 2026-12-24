"use client";

import { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import {
  DEFAULT_AVATAR_FRAME,
  DEFAULT_NICK_STYLE,
  type AvatarFrameType,
  type NicknameStyle,
} from "@/lib/premiumStyles";

interface PremiumSettings {
  /** Effective premium entitlement from the server (staff + active periods). */
  isPremium?: boolean;
  nicknameStyle?: NicknameStyle | null;
  avatarFrame?: AvatarFrameType | null;
  font?: string | null;
  hideAds?: boolean;
  maxGifSize?: boolean;
  keepOriginalVideoQuality?: boolean;
}

// Per-user cache so a logout/login (or account switch) never leaks the
// previous user's premium settings into the new session.
const cachedByUser = new Map<string, PremiumSettings>();
const fetchPromiseByUser = new Map<string, Promise<PremiumSettings>>();

function cacheKey(sessionUserId: string | undefined | null): string {
  return sessionUserId || "__anonymous__";
}

async function fetchPremiumSettings(userId: string): Promise<PremiumSettings> {
  const existing = cachedByUser.get(userId);
  if (existing) return existing;
  const inFlight = fetchPromiseByUser.get(userId);
  if (inFlight) return inFlight;

  const promise = (async () => {
    try {
      const res = await fetch("/api/user", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        const fetched: PremiumSettings = {
          isPremium: data.premium === true,
          nicknameStyle: data.premiumSettings?.nicknameStyle || null,
          avatarFrame: data.premiumSettings?.avatarFrame || null,
          font: data.premiumSettings?.font || null,
          hideAds: data.premiumSettings?.hideAds || false,
          maxGifSize: data.premiumSettings?.maxGifSize || false,
          keepOriginalVideoQuality:
            data.premiumSettings?.keepOriginalVideoQuality || false,
        };
        cachedByUser.set(userId, fetched);
        return fetched;
      }
    } catch {
      // Silent fail - premium effects just won't show from backend
    }
    return {};
  })();

  fetchPromiseByUser.set(userId, promise);
  const result = await promise;
  fetchPromiseByUser.delete(userId);
  return result;
}

export function usePremiumSettings(): PremiumSettings {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const key = cacheKey(userId);

  const [settings, setSettings] = useState<PremiumSettings>(
    cachedByUser.get(key) || {},
  );

  useEffect(() => {
    if (!session?.user) {
      setSettings({});
      return;
    }

    const role = session.user.role || "";
    const premiumLike = ["premium", "admin", "moderator"].includes(role);

    // Default-on: premium/mod/admin get defaults until backend responds
    if (premiumLike) {
      setSettings((prev) => ({
        ...prev,
        nicknameStyle: prev.nicknameStyle || DEFAULT_NICK_STYLE,
        avatarFrame: prev.avatarFrame || DEFAULT_AVATAR_FRAME,
      }));
    } else {
      setSettings((prev) => ({ ...prev }));
    }

    let cancelled = false;
    fetchPremiumSettings(key).then((fetched) => {
      if (cancelled) return;
      setSettings((prev) => {
        const fetchedRole = session.user.role || "";
        const premiumLikeNow =
          typeof fetched.isPremium === "boolean"
            ? fetched.isPremium
            : ["premium", "admin", "moderator"].includes(fetchedRole);
        return {
          ...prev,
          ...fetched,
          nicknameStyle:
            fetched.nicknameStyle ||
            (premiumLikeNow ? prev.nicknameStyle || DEFAULT_NICK_STYLE : null),
          avatarFrame:
            fetched.avatarFrame ||
            (premiumLikeNow ? prev.avatarFrame || DEFAULT_AVATAR_FRAME : null),
        };
      });
    });

    return () => {
      cancelled = true;
    };
  }, [session, key]);

  return settings;
}

/** Invalidate cached premium settings (e.g. after a settings save). */
export function invalidatePremiumSettings(userId?: string | null) {
  if (userId) {
    cachedByUser.delete(cacheKey(userId));
  } else {
    cachedByUser.clear();
  }
}