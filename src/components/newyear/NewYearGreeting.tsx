"use client";

import {
  useEffect,
  useId,
  useState,
  type CSSProperties,
  type JSX,
} from "react";
import styles from "./NewYearGreeting.module.css";

/**
 * New Year homepage overlay greeting.
 *
 * Cycles "Happy New Year" through several languages with a pure CSS/React
 * text animation (per-character blur + translateY + 3D flip + gradient
 * shimmer). No animation library, no external assets.
 */

export interface NewYearGreetingProps {
  /** When true the timer runs and the greeting is visible. */
  active: boolean;
  /** Rotation interval in milliseconds. Defaults to 4000. */
  intervalMs?: number;
  className?: string;
}

interface Greeting {
  lang: string;
  text: string;
}

const GREETINGS: readonly Greeting[] = [
  { lang: "de", text: "Frohes neues Jahr!" },
  { lang: "en", text: "Happy New Year!" },
  { lang: "es", text: "¡Feliz Año Nuevo!" },
  { lang: "fr", text: "Bonne année !" },
  { lang: "ja", text: "あけましておめでとう！" },
  { lang: "pt", text: "Feliz Ano Novo!" },
  { lang: "it", text: "Buon anno!" },
  { lang: "nl", text: "Gelukkig nieuwjaar!" },
];

const DEFAULT_INTERVAL_MS = 4000;
/** How long before the swap the exit animation starts. */
const EXIT_LEAD_MS = 420;
/** Hard floor so the cycle timers can never go negative. */
const MIN_INTERVAL_MS = 1200;

type Phase = "enter" | "exit";

export function NewYearGreeting({
  active,
  intervalMs = DEFAULT_INTERVAL_MS,
  className,
}: NewYearGreetingProps): JSX.Element {
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>("enter");
  const rawId = useId();
  const gradientId = `ny-star-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  useEffect(() => {
    if (!active) {
      // Reset while hidden so the next activation always starts clean.
      setIndex(0);
      setPhase("enter");
      return;
    }

    const safeInterval =
      Number.isFinite(intervalMs) && intervalMs > 0
        ? intervalMs
        : DEFAULT_INTERVAL_MS;
    const cycleMs = Math.max(MIN_INTERVAL_MS, safeInterval);
    const lead = Math.min(EXIT_LEAD_MS, Math.round(cycleMs * 0.22));

    let exitTimer: number | undefined;
    let swapTimer: number | undefined;
    let disposed = false;

    setIndex(0);
    setPhase("enter");

    const scheduleCycle = () => {
      exitTimer = window.setTimeout(() => {
        if (!disposed) setPhase("exit");
      }, cycleMs - lead);

      swapTimer = window.setTimeout(() => {
        if (disposed) return;
        setIndex((current) => (current + 1) % GREETINGS.length);
        setPhase("enter");
        scheduleCycle();
      }, cycleMs);
    };

    scheduleCycle();

    return () => {
      disposed = true;
      if (exitTimer !== undefined) window.clearTimeout(exitTimer);
      if (swapTimer !== undefined) window.clearTimeout(swapTimer);
    };
  }, [active, intervalMs]);

  const greeting = GREETINGS[index] ?? GREETINGS[0];
  // Array.from splits on code points: accents, emoji and Japanese chars stay intact.
  const characters = Array.from(greeting.text);
  const rootClassName = className ? `${styles.root} ${className}` : styles.root;

  return (
    <div
      className={rootClassName}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className={styles.srOnly}>{active ? greeting.text : ""}</span>

      {active ? (
        <div className={styles.inner} aria-hidden="true">
          <span className={styles.pill}>
            <svg
              className={styles.pillStar}
              viewBox="0 0 24 24"
              fill="none"
              focusable="false"
              aria-hidden="true"
            >
              <path
                d="M12 1.5 L14.4 8.2 L21.5 8.6 L15.9 13 L17.8 19.9 L12 16 L6.2 19.9 L8.1 13 L2.5 8.6 L9.6 8.2 Z"
                fill={`url(#${gradientId})`}
              />
              <defs>
                <linearGradient
                  id={gradientId}
                  x1="4"
                  y1="2"
                  x2="20"
                  y2="20"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop stopColor="#fff6dc" />
                  <stop offset="0.55" stopColor="#ffd27a" />
                  <stop offset="1" stopColor="#ff8fbe" />
                </linearGradient>
              </defs>
            </svg>
            <span>New Year 2027</span>
          </span>

          <div key={index} className={styles.stage} data-phase={phase}>
            <span className={styles.glow} />
            <p className={styles.greeting} lang={greeting.lang}>
              {characters.map((character, i) =>
                character === " " ? (
                  <span key={`${i}-space`} className={styles.space} />
                ) : (
                  <span
                    key={`${i}-${character}`}
                    className={styles.char}
                    style={{ "--i": i } as CSSProperties}
                  >
                    {character}
                  </span>
                ),
              )}
            </p>
          </div>

          <span className={styles.footer}>
            <span className={styles.dot} />
            <span>from f0ck.org</span>
            <span className={styles.dot} />
          </span>
        </div>
      ) : null}
    </div>
  );
}

export default NewYearGreeting;
