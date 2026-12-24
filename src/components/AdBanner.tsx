"use client";

import { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { usePremiumSettings } from "@/hooks/usePremiumSettings";
import { viewerHidesAds } from "@/lib/premium-limits";

interface AdBannerProps {
  position?: "top" | "bottom" | "sidebar";
}

interface AdConfig {
  enabled: boolean;
  text: string;
  linkUrl: string;
  linkText: string;
  imageUrl?: string;
}

const defaultAd: AdConfig = {
  enabled: true,
  text: "Sponsored",
  linkUrl: "/premium",
  linkText: "Go Premium — ad-free",
};

export function AdBanner({ position = "bottom" }: AdBannerProps) {
  const { data: session } = useSession();
  const premiumSettings = usePremiumSettings();
  const [ad, setAd] = useState<AdConfig>(defaultAd);
  const [isVisible, setIsVisible] = useState(true);

  useEffect(() => {
    // Try to load ad config from API first, fallback to localStorage
    fetch("/api/site-config")
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (data?.adBanner) setAd({ ...defaultAd, ...data.adBanner });
      })
      .catch(() => {
        // Fallback to localStorage
        try {
          const stored = localStorage.getItem("site_ad_config");
          if (stored) setAd({ ...defaultAd, ...JSON.parse(stored) });
        } catch { console.warn('Ignoring corrupted local ad config'); }
      });
  }, []);

  // Premium "Hide Advertisements" enforcement (Backend flag via
  // /api/user → usePremiumSettings, opt-OUT: hidden unless explicitly
  // disabled). position is part of the public API for future placements.
  void position;
  const viewerPremium =
    premiumSettings.isPremium ??
    ["premium", "admin", "moderator"].includes(session?.user?.role || "");
  const hideForViewer = viewerHidesAds(
    viewerPremium,
    premiumSettings.hideAds,
  );

  if (hideForViewer || !isVisible || !ad.enabled) return null;

  return (
    <div className={`flex items-center justify-center gap-3 py-2 px-4 text-xs text-gray-500 dark:text-gray-400`}>
      {ad.imageUrl && <img src={ad.imageUrl} alt="" className="h-4 rounded" loading="lazy" />}
      <span className="uppercase tracking-widest text-[10px] text-gray-400 dark:text-gray-400">{ad.text || "Sponsored"}</span>
      <span className="hidden sm:inline">·</span>
      <Link href={ad.linkUrl} className="text-purple-600 dark:text-purple-400 hover:underline transition-colors">{ad.linkText}</Link>
      <button onClick={() => setIsVisible(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 ml-1" aria-label="Close">
        <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}
