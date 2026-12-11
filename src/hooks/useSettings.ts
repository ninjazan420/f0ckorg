"use client";

import { useState, useEffect, useCallback } from "react";

/**
 * EINE klare Quelle für Verhaltens-Settings (GIF-/Video-Autoplay, Mute, Blur, Theme-Flag).
 *
 * Quellen-Hierarchie:
 *  1. Backend (`GET /api/user` → `displaySettings`) — kanonisch für
 *     eingeloggte User (cross-device). Wird beim Mount geladen.
 *  2. localStorage (`"settings"`) — sofort verfügbar (kein UI-Flash),
 *     Fallback für Gäste + Cache.
 *  3. Defaults (`DEFAULT_SETTINGS`).
 *
 * LIVE-Befund: vorher las jede Komponente nur localStorage-Defaults
 * (`autoplayGifs: false`), die Settings-Seite schrieb daneben in eigenem
 * State, ThemeContext las wieder separat — Änderungen propagierten
 * seitenweit schlicht nicht. Jetzt: jede Änderung geht durch
 * `updateSetting`, wird sofort persistiert (local + debounced Backend-PUT)
 * und per `settings-changed`-Event + `storage`-Event an ALLE Hook-Instanzen,
 * ThemeContext und andere Tabs verteilt.
 */

export interface BehaviorSettings {
  darkTheme: boolean;
  blurNsfw: boolean;
  autoplayGifs: boolean;
  autoplayVideos: boolean;
  muteAutoplay: boolean;
}

export const DEFAULT_SETTINGS: BehaviorSettings = {
  darkTheme: true,
  blurNsfw: true,
  autoplayGifs: true,
  autoplayVideos: true,
  muteAutoplay: true,
};

/** Same-tab broadcast: `storage`-Events feuern nur cross-tab. */
export const SETTINGS_EVENT = "f0ck:settings-changed";

const STORAGE_KEY = "settings";

function pickKnown(raw: any): Partial<BehaviorSettings> {
  if (!raw || typeof raw !== "object") return {};
  const out: Partial<BehaviorSettings> = {};
  for (const key of Object.keys(DEFAULT_SETTINGS) as Array<
    keyof BehaviorSettings
  >) {
    if (typeof raw[key] === "boolean") out[key] = raw[key];
  }
  return out;
}

/** Synchroner Read für ThemeContext & Initial-State (kein Flash). */
export function readStoredSettings(): BehaviorSettings {
  if (typeof window === "undefined") return { ...DEFAULT_SETTINGS };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...pickKnown(JSON.parse(raw)) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeStoredSettings(settings: BehaviorSettings) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...parsed, ...settings }),
    );
  } catch {
    /* storage is best-effort */
  }
}

export function broadcastSettings() {
  try {
    window.dispatchEvent(new CustomEvent(SETTINGS_EVENT));
  } catch {
    /* noop */
  }
}

// Debounced Backend-Sync (ein Timer pro Session, kein Request-Storm bei Toggles).
let backendTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleBackendSync(settings: BehaviorSettings) {
  if (typeof window === "undefined") return;
  if (backendTimer) clearTimeout(backendTimer);
  backendTimer = setTimeout(() => {
    backendTimer = null;
    fetch("/api/user", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        displaySettings: {
          blurNsfw: settings.blurNsfw,
          autoplayGifs: settings.autoplayGifs,
          autoplayVideos: settings.autoplayVideos,
          muteAutoplay: settings.muteAutoplay,
        },
      }),
    }).catch(() => {
      /* Gäste (401) + Offline: localStorage bleibt Quelle — kein Fehler-UI */
    });
  }, 800);
}

export function useSettings() {
  // Lazy init aus localStorage: sofortige Anwendung, kein Default-Flash.
  const [settings, setSettings] = useState<BehaviorSettings>(readStoredSettings);
  const [isLoaded, setIsLoaded] = useState(false);

  // Backend laden (kanonisch für eingeloggte User) + auf externe
  // Änderungen hören (andere Tabs via storage, gleiche Tab via Event).
  useEffect(() => {
    let cancelled = false;

    const pullFromBackend = async () => {
      try {
        const res = await fetch("/api/user", { cache: "no-store" });
        if (!res.ok) return; // Gast/401 → localStorage bleibt Quelle
        const data = await res.json();
        const backend = pickKnown(data?.displaySettings);
        if (cancelled || Object.keys(backend).length === 0) return;
        setSettings((prev) => {
          const merged = { ...prev, ...backend };
          writeStoredSettings(merged);
          return merged;
        });
      } catch {
        /* offline → Fallback bleibt */
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    };

    const syncFromStorage = () => {
      setSettings(readStoredSettings());
    };

    pullFromBackend().finally(() => {
      if (!cancelled) setIsLoaded(true);
    });
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener(SETTINGS_EVENT, syncFromStorage);
    return () => {
      cancelled = true;
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener(SETTINGS_EVENT, syncFromStorage);
    };
  }, []);

  // EINE Schreibstelle: State + localStorage + Broadcast + Backend.
  const updateSetting = useCallback(
    <K extends keyof BehaviorSettings>(key: K, value: BehaviorSettings[K]) => {
      setSettings((prev) => {
        if (prev[key] === value) return prev;
        const next = { ...prev, [key]: value };
        writeStoredSettings(next);
        scheduleBackendSync(next);
        return next;
      });
      // Außerhalb des Setters broadcasten (sofortige seitenweite Anwendung,
      // auch für Komponenten, die gerade nicht re-rendern).
      queueMicrotask(broadcastSettings);
    },
    [],
  );

  return { settings, updateSetting, isLoaded };
}

/** `prefers-reduced-motion`: hartes Veto gegen jegliches Autoplay (a11y). */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}
