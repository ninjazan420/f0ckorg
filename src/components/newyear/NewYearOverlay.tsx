"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
} from "react";
import { usePathname } from "next/navigation";
import { useSeasonalState } from "@/components/christmas/ChristmasHome";
import { NEW_YEAR_BLOG_HREF, NEW_YEAR_END_MS } from "@/lib/newyear";
import { NewYearScene } from "./NewYearScene";
import FireworksCanvas from "./FireworksCanvas";
import { NewYearGreeting } from "./NewYearGreeting";
import styles from "./NewYearOverlay.module.css";

/* -------------------------------------------------------------------------
 * Cookies / localStorage
 *
 * - `f0ck_ny_overlay_hidden=1` (cookie + localStorage): visitor closed the
 *   New Year overlay for this season; a compact "Show New Year" button brings
 *   it back (and restarts the 3-2-1 countdown).
 * - `f0ck_ny_muted=1` (localStorage): sound preference.
 * ---------------------------------------------------------------------- */

const OVERLAY_HIDDEN_KEY = "f0ck_ny_overlay_hidden";
const MUTED_STORAGE = "f0ck_ny_muted";
const OVERLAY_HIDDEN_EVENT = "f0ck:newyear-overlay-hidden";

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const match = document.cookie
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
  } catch {
    return null;
  }
}

function writeSeasonCookie(name: string, value: string): void {
  if (typeof document === "undefined") return;
  const maxAge = Math.max(
    60,
    Math.floor((NEW_YEAR_END_MS - Date.now()) / 1000),
  );
  const secure =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
}

function clearCookie(name: string): void {
  if (typeof document === "undefined") return;
  const secure =
    typeof window !== "undefined" && window.location.protocol === "https:"
      ? "; Secure"
      : "";
  document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax${secure}`;
}

function readStoredFlag(key: string): boolean {
  try {
    return (
      typeof window !== "undefined" && window.localStorage.getItem(key) === "1"
    );
  } catch {
    return false;
  }
}

function writeStoredFlag(key: string, enabled: boolean): void {
  try {
    if (typeof window === "undefined") return;
    if (enabled) window.localStorage.setItem(key, "1");
    else window.localStorage.removeItem(key);
  } catch {
    // storage unavailable - cookie/state still works for this tab
  }
}

/**
 * Visibility state of the fullscreen New Year overlay only.
 * Closing it hides the overlay and shows a "Show New Year" button; the
 * countdown restarts whenever the overlay becomes visible again.
 */
export function useNewYearOverlayHidden(): {
  hidden: boolean;
  setHidden: (hidden: boolean) => void;
} {
  const [hidden, setHiddenState] = useState(false);

  useEffect(() => {
    const sync = () => {
      setHiddenState(
        readCookie(OVERLAY_HIDDEN_KEY) === "1" ||
          readStoredFlag(OVERLAY_HIDDEN_KEY),
      );
    };
    sync();
    window.addEventListener(OVERLAY_HIDDEN_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(OVERLAY_HIDDEN_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setHidden = useCallback((next: boolean) => {
    if (next) {
      writeSeasonCookie(OVERLAY_HIDDEN_KEY, "1");
      writeStoredFlag(OVERLAY_HIDDEN_KEY, true);
    } else {
      clearCookie(OVERLAY_HIDDEN_KEY);
      writeStoredFlag(OVERLAY_HIDDEN_KEY, false);
    }
    setHiddenState(next);
    try {
      window.dispatchEvent(new Event(OVERLAY_HIDDEN_EVENT));
    } catch {
      // ignore
    }
  }, []);

  return { hidden, setHidden };
}

/* -------------------------------------------------------------------------
 * Countdown + audio constants
 * ---------------------------------------------------------------------- */

type Phase = "countdown" | "celebrate";

const COUNTDOWN_FROM = 3;
const COUNTDOWN_STEP_MS = 1000;
const COUNTDOWN_TOTAL_MS = COUNTDOWN_FROM * COUNTDOWN_STEP_MS;

const RING_RADIUS = 88;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const AUDIO_SOURCES = {
  music: "/newyear/music.mp3",
  whoosh: "/newyear/whoosh.mp3",
  boom: "/newyear/boom.mp3",
  crackle: "/newyear/crackle.mp3",
  cheer: "/newyear/cheer.mp3",
} as const;

const AUDIO_VOLUMES = {
  music: 0.3,
  whoosh: 0.55,
  boom: 0.75,
  crackle: 0.6,
  cheer: 0.45,
} as const;

/** `play()` rejects with NotAllowedError when autoplay is blocked. Missing or
 * undecodable assets reject with NotSupportedError and should stay quiet. */
function isAutoplayBlock(err: unknown): boolean {
  if (typeof DOMException !== "undefined" && err instanceof DOMException) {
    return err.name !== "NotSupportedError" && err.name !== "AbortError";
  }
  return true;
}

/* -------------------------------------------------------------------------
 * Fullscreen New Year overlay (homepage only)
 * ---------------------------------------------------------------------- */

export function NewYearOverlay(): JSX.Element | null {
  const pathname = usePathname();
  const { mode } = useSeasonalState();
  const { hidden, setHidden } = useNewYearOverlayHidden();

  // `SeasonalMode` may or may not include "newyear" yet; compare as string.
  const active = (mode as string | null) === "newyear";
  const onHome = pathname === "/";
  const visible = active && onHome && !hidden;
  const showToggleButton = active && onHome && hidden;

  const [phase, setPhase] = useState<Phase>("countdown");
  const [countdownStep, setCountdownStep] = useState(COUNTDOWN_FROM);
  const [burstSignal, setBurstSignal] = useState(0);
  const [muted, setMuted] = useState(false);
  const [needsGesture, setNeedsGesture] = useState(false);

  const musicRef = useRef<HTMLAudioElement | null>(null);
  const whooshRef = useRef<HTMLAudioElement | null>(null);
  const boomRef = useRef<HTMLAudioElement | null>(null);
  const crackleRef = useRef<HTMLAudioElement | null>(null);
  const cheerRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setMuted(readStoredFlag(MUTED_STORAGE));
  }, []);

  // Lock page scrolling while the fullscreen celebration is open so the
  // fixed overlay genuinely owns the whole viewport (and no scrollbar strip
  // stays visible at the right edge). Restore the previous values on close.
  useEffect(() => {
    if (!visible) return;
    const rootOverflow = document.documentElement.style.overflow;
    const bodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = rootOverflow;
      document.body.style.overflow = bodyOverflow;
    };
  }, [visible]);

  const ensureAudio = useCallback((): boolean => {
    if (typeof Audio === "undefined") return false;
    try {
      if (!musicRef.current) {
        const music = new Audio(AUDIO_SOURCES.music);
        music.preload = "auto";
        music.loop = true;
        music.volume = AUDIO_VOLUMES.music;
        musicRef.current = music;
      }
      if (!whooshRef.current) {
        const whoosh = new Audio(AUDIO_SOURCES.whoosh);
        whoosh.preload = "auto";
        whoosh.volume = AUDIO_VOLUMES.whoosh;
        whooshRef.current = whoosh;
      }
      if (!boomRef.current) {
        const boom = new Audio(AUDIO_SOURCES.boom);
        boom.preload = "auto";
        boom.volume = AUDIO_VOLUMES.boom;
        boomRef.current = boom;
      }
      if (!crackleRef.current) {
        const crackle = new Audio(AUDIO_SOURCES.crackle);
        crackle.preload = "auto";
        crackle.volume = AUDIO_VOLUMES.crackle;
        crackleRef.current = crackle;
      }
      if (!cheerRef.current) {
        const cheer = new Audio(AUDIO_SOURCES.cheer);
        cheer.preload = "auto";
        cheer.volume = AUDIO_VOLUMES.cheer;
        cheerRef.current = cheer;
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  // Preload while the overlay is on screen (countdown gives us ~3s head start).
  useEffect(() => {
    if (!visible) return;
    ensureAudio();
  }, [visible, ensureAudio]);

  // Release media on unmount.
  useEffect(() => {
    return () => {
      const refs = [musicRef, whooshRef, boomRef, crackleRef, cheerRef];
      for (const ref of refs) {
        const audio = ref.current;
        if (!audio) continue;
        try {
          audio.pause();
          audio.removeAttribute("src");
          audio.load();
        } catch {
          // ignore
        }
        ref.current = null;
      }
    };
  }, []);

  // 3-second countdown. Restarts every time the overlay becomes visible again.
  useEffect(() => {
    if (!visible) {
      setPhase("countdown");
      setCountdownStep(COUNTDOWN_FROM);
      return;
    }
    if (phase !== "countdown") return;

    setCountdownStep(COUNTDOWN_FROM);
    const toTwo = window.setTimeout(
      () => setCountdownStep(2),
      COUNTDOWN_STEP_MS,
    );
    const toOne = window.setTimeout(
      () => setCountdownStep(1),
      COUNTDOWN_STEP_MS * 2,
    );
    const finish = window.setTimeout(() => {
      setPhase("celebrate");
      setBurstSignal((n) => n + 1);
    }, COUNTDOWN_TOTAL_MS);

    return () => {
      window.clearTimeout(toTwo);
      window.clearTimeout(toOne);
      window.clearTimeout(finish);
    };
  }, [visible, phase]);

  const celebrating = visible && phase === "celebrate";

  // Audio: starts only once the countdown ends (celebration phase).
  useEffect(() => {
    if (!celebrating || muted) {
      setNeedsGesture(false);
      return;
    }
    if (!ensureAudio()) return;
    if (!musicRef.current) return;

    let cancelled = false;
    let started = false;
    let gestureAttached = false;
    const timers = new Set<number>();

    function later(fn: () => void, ms: number) {
      const id = window.setTimeout(() => {
        timers.delete(id);
        if (!cancelled) fn();
      }, ms);
      timers.add(id);
    }

    function playNow(audio: HTMLAudioElement | null) {
      if (!audio) return;
      try {
        audio.currentTime = 0;
        void audio.play().catch(() => undefined);
      } catch {
        // media not ready / unavailable - stay quiet
      }
    }

    function playLater(audio: HTMLAudioElement | null, ms: number) {
      if (!audio) return;
      later(() => playNow(audio), ms);
    }

    function scheduleAmbient() {
      later(
        () => {
          if (cancelled) return;
          const roll = Math.random();
          if (roll < 0.45) {
            playNow(boomRef.current);
          } else if (roll < 0.8) {
            playNow(crackleRef.current);
          } else {
            playNow(boomRef.current);
            playLater(crackleRef.current, 260 + Math.random() * 240);
          }
          scheduleAmbient();
        },
        5000 + Math.random() * 4000,
      );
    }

    function removeGestureListeners() {
      if (!gestureAttached) return;
      gestureAttached = false;
      window.removeEventListener("pointerdown", onGesture, true);
      window.removeEventListener("keydown", onGesture, true);
      window.removeEventListener("touchstart", onGesture, true);
    }

    function attachGestureListeners() {
      if (gestureAttached || cancelled) return;
      gestureAttached = true;
      window.addEventListener("pointerdown", onGesture, true);
      window.addEventListener("keydown", onGesture, true);
      window.addEventListener("touchstart", onGesture, true);
    }

    function onGesture() {
      removeGestureListeners();
      void attemptStart();
    }

    async function attemptStart() {
      if (cancelled || started) return;
      const music = musicRef.current;
      if (!music) return;
      try {
        await music.play();
      } catch (err) {
        if (cancelled) return;
        if (isAutoplayBlock(err)) {
          setNeedsGesture(true);
          attachGestureListeners();
        }
        return;
      }
      if (cancelled) {
        music.pause();
        return;
      }
      started = true;
      removeGestureListeners();
      setNeedsGesture(false);

      // Opening impact sequence timed to the canvas finale burst: launch
      // whistle, then the deep boom, crowd cheer and firecracker tail.
      playNow(whooshRef.current);
      playLater(boomRef.current, 280);
      playLater(cheerRef.current, 700);
      playLater(crackleRef.current, 1150);

      // Ongoing ambient fireworks for as long as the celebration is visible.
      scheduleAmbient();
    }

    void attemptStart();

    return () => {
      cancelled = true;
      removeGestureListeners();
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
      for (const ref of [musicRef, whooshRef, boomRef, crackleRef, cheerRef]) {
        ref.current?.pause();
      }
    };
  }, [celebrating, muted, ensureAudio]);

  const handleSoundClick = useCallback(() => {
    if (muted) {
      setMuted(false);
      writeStoredFlag(MUTED_STORAGE, false);
      setNeedsGesture(false);
      // Kick playback inside the user gesture; the audio effect takes over.
      if (celebrating) {
        const music = musicRef.current;
        if (music) {
          try {
            void music.play().catch(() => undefined);
          } catch {
            // ignore
          }
        }
      }
      return;
    }
    if (needsGesture) {
      setNeedsGesture(false);
      const music = musicRef.current;
      if (music) {
        try {
          void music.play().catch(() => setNeedsGesture(true));
        } catch {
          setNeedsGesture(true);
        }
      }
      return;
    }
    setMuted(true);
    writeStoredFlag(MUTED_STORAGE, true);
    setNeedsGesture(false);
  }, [celebrating, muted, needsGesture]);

  const handleCloseOverlay = useCallback(() => {
    setHidden(true);
    setNeedsGesture(false);
  }, [setHidden]);

  if (!visible) {
    if (!showToggleButton) return null;
    return (
      <div className={styles.controls} role="group" aria-label="New Year mode">
        <button
          type="button"
          onClick={() => setHidden(false)}
          className={styles.showButton}
          aria-label="Show New Year"
          title="Bring back the New Year celebration"
        >
          🎆 Show New Year
        </button>
      </div>
    );
  }

  const soundOn = !muted && !needsGesture;
  const soundLabel = soundOn ? "Sound off" : "Sound on";
  const soundIcon = soundOn ? "🔊" : "🔇";

  const ringStyle = {
    "--ny-ring-circumference": `${RING_CIRCUMFERENCE}`,
  } as CSSProperties;

  return (
    <div className={styles.overlay} data-phase={phase}>
      <div className={styles.sceneWrap} aria-hidden="true">
        <NewYearScene
          active
          celebrate={celebrating}
          yearHref={celebrating ? NEW_YEAR_BLOG_HREF : undefined}
          className={styles.layerFill}
        />
      </div>

      <div className={styles.backdrop} aria-hidden="true" />

      <div className={styles.fireworksWrap} aria-hidden="true">
        <FireworksCanvas
          active
          celebrate={celebrating}
          burstSignal={burstSignal}
          className={styles.layerFill}
        />
      </div>

      {celebrating ? (
        <>
          <div
            key={`flash-${burstSignal}`}
            className={styles.flash}
            aria-hidden="true"
          />
          <div className={styles.content}>
            <NewYearGreeting active className={styles.greeting} />
          </div>
        </>
      ) : (
        <div
          className={styles.countdown}
          role="status"
          aria-live="assertive"
          aria-atomic="true"
        >
          <span className={styles.srOnly}>
            {`New Year celebration starts in ${countdownStep}`}
          </span>
          <div className={styles.countdownInner} aria-hidden="true">
            <p className={styles.countdownBrand}>
              New Year{" "}
              <span className={styles.countdownBrandYear}>2027</span>
            </p>
            <div className={styles.countdownVisual}>
              <span className={styles.countdownGlow} />
              <svg
                className={styles.countdownRing}
                viewBox="0 0 200 200"
                focusable="false"
              >
                <circle
                  className={styles.countdownRingTrack}
                  cx="100"
                  cy="100"
                  r={RING_RADIUS}
                />
                <circle
                  key={countdownStep}
                  className={styles.countdownRingProgress}
                  cx="100"
                  cy="100"
                  r={RING_RADIUS}
                  style={ringStyle}
                />
              </svg>
              <span key={countdownStep} className={styles.countdownNumber}>
                {countdownStep}
              </span>
            </div>
            <p className={styles.countdownLabel}>Get ready</p>
          </div>
        </div>
      )}

      <div className={styles.controls} role="group" aria-label="New Year mode">
        <span className={styles.controlsBadge} aria-hidden="true">
          🎆 New Year
        </span>
        <button
          type="button"
          onClick={handleSoundClick}
          className={styles.controlBtn}
          aria-pressed={soundOn}
          aria-label={soundLabel}
          title={
            needsGesture && !muted
              ? "Click to start the New Year sound"
              : soundLabel
          }
        >
          <span aria-hidden="true">{soundIcon}</span> {soundLabel}
        </button>
        <button
          type="button"
          onClick={handleCloseOverlay}
          className={styles.controlBtn}
          aria-label="Close New Year overlay"
          title="Close the New Year overlay"
        >
          ✕ <span className={styles.hideLabel}>Close New Year</span>
        </button>
      </div>
    </div>
  );
}
