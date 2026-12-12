"use client";

import styles from "./Anniversary.module.css";

/**
 * Greeting for the 7.0.0 anniversary skin. Sits in the same slot as
 * `AdventGreeting` (one line under the hero headline), so the layout only
 * changes when the mode changes, never while a visitor is on the page.
 */
export function AnniversaryGreeting() {
  return (
    <div className={styles.greetingWrap}>
      <p
        className={styles.greeting}
        aria-label="Happy 7.0.0 anniversary — f0ck.org is out of beta"
      >
        <span className={styles.greetingText}>happy</span>
        <span className={styles.greetingBrand}>7.0.0</span>
        <span className={styles.greetingText}> anniversary</span>
      </p>
    </div>
  );
}

/**
 * Thin gift-ribbon divider. Absolutely positioned at the bottom edge of the
 * hero so it never adds height.
 */
export function RibbonDivider() {
  return (
    <div className={styles.ribbon} aria-hidden="true">
      <span className={styles.ribbonLine} />
      <svg className={styles.ribbonBow} viewBox="0 0 44 22" fill="none">
        <path
          d="M22 11 C 15 3 4 2 2 8 C 0 14 10 18 22 11 Z"
          fill="#dc2626"
          opacity="0.9"
        />
        <path
          d="M22 11 C 29 3 40 2 42 8 C 44 14 34 18 22 11 Z"
          fill="#fbbf24"
          opacity="0.92"
        />
        <circle cx="22" cy="11" r="2.4" fill="#16a34a" opacity="0.9" />
      </svg>
      <span className={styles.ribbonLine} />
    </div>
  );
}
