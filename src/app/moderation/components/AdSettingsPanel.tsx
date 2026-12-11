"use client";

import { useState, useEffect } from "react";

interface AdConfig {
  enabled: boolean;
  text: string;
  linkUrl: string;
  linkText: string;
  imageUrl: string;
}

export function AdSettingsPanel() {
  const [ad, setAd] = useState<AdConfig>({
    enabled: true,
    text: "",
    linkUrl: "/premium",
    linkText: "Go Premium — ad-free",
    imageUrl: "",
  });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    // Load from API
    fetch("/api/site-config")
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (data?.adBanner) setAd(data.adBanner);
      })
      .catch(() => {
        // Fallback to localStorage
        try {
          const stored = localStorage.getItem("site_ad_config");
          if (stored) setAd(JSON.parse(stored));
        } catch { console.warn('Ignoring corrupted local ad config'); }
      });
  }, []);

  const handleSave = async () => {
    try {
      const res = await fetch("/api/site-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adBanner: ad }),
      });
      if (res.ok) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      }
    } catch (error) {
      console.error("Failed to save ad config:", error);
    }
  };

  const inputClass = "w-full px-3 py-2 text-sm rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 focus:ring-1 focus:ring-purple-500";

  return (
    <div className="p-5 rounded-xl bg-white/50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700/30">
      <h2 className="text-sm font-bold uppercase tracking-wider text-yellow-600 dark:text-yellow-400 mb-4">
        📢 Ad Banner Settings
      </h2>
      <p className="text-xs text-gray-500 mb-4">Configure the sponsored banner shown to non-premium users in the footer.</p>

      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={ad.enabled}
            onChange={(e) => setAd({ ...ad, enabled: e.target.checked })}
            className="rounded" />
          <span className="text-gray-700 dark:text-gray-300">Show ad banner</span>
        </label>

        <div>
          <label className="text-xs text-gray-500 mb-1 block">Banner text (label)</label>
          <input type="text" value={ad.text} onChange={(e) => setAd({ ...ad, text: e.target.value })}
            placeholder="Sponsored" className={inputClass} />
        </div>

        <div>
          <label className="text-xs text-gray-500 mb-1 block">Link URL</label>
          <input type="text" value={ad.linkUrl} onChange={(e) => setAd({ ...ad, linkUrl: e.target.value })}
            placeholder="/premium" className={inputClass} />
        </div>

        <div>
          <label className="text-xs text-gray-500 mb-1 block">Link text</label>
          <input type="text" value={ad.linkText} onChange={(e) => setAd({ ...ad, linkText: e.target.value })}
            placeholder="Go Premium — ad-free" className={inputClass} />
        </div>

        <div>
          <label className="text-xs text-gray-500 mb-1 block">Image URL (optional)</label>
          <input type="text" value={ad.imageUrl} onChange={(e) => setAd({ ...ad, imageUrl: e.target.value })}
            placeholder="https://example.com/ad.png" className={inputClass} />
        </div>

        <div className="pt-2">
          <button onClick={handleSave}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-yellow-500/20 text-yellow-600 border border-yellow-500/30 hover:bg-yellow-500/30 transition-all">
            {saved ? "✓ Saved" : "Save Ad Settings"}
          </button>
        </div>

        {/* Preview */}
        <div className="mt-4 p-3 rounded-lg bg-gray-100 dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
          <div className="text-xs text-gray-400 mb-2">Preview:</div>
          <div className="flex items-center justify-center gap-3 py-2 text-xs text-gray-500">
            {ad.imageUrl && <img src={ad.imageUrl} alt="" className="h-4 rounded" />}
            <span className="uppercase tracking-widest text-[10px]">{ad.text || "Sponsored"}</span>
            <span>·</span>
            <span className="text-purple-600 dark:text-purple-400">{ad.linkText}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
