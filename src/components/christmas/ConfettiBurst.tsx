"use client";

import styles from "./Anniversary.module.css";

/**
 * One-shot confetti burst for the gear/anniversary logo click.
 *
 * Pure CSS particles: no canvas, no timers, no randomness at render time. The
 * geometry is fixed at module scope and every burst remounts the layer via
 * `key`, which restarts the (fill-mode: forwards) animation. Reduced motion is
 * handled twice: the parent does not trigger a burst, and the CSS media query
 * hides the layer.
 */

const COLORS = ["#dc2626", "#fbbf24", "#16a34a", "#fef3c7", "#f87171"];

const COUNT = 24;

type Particle = {
  dx: number;
  dy: number;
  spin: number;
  delay: number;
  width: number;
  height: number;
  color: string;
};

/** Deterministic fan of particles — same burst every time, nothing to mismatch. */
const PARTICLES: Particle[] = Array.from({ length: COUNT }, (_, i) => {
  const angle = (i / COUNT) * Math.PI * 2 + (i % 3) * 0.18;
  const distance = 64 + (i % 5) * 16;
  return {
    dx: Math.round(Math.cos(angle) * distance),
    dy: Math.round(Math.sin(angle) * distance + 24),
    spin: 160 + (i % 7) * 70,
    delay: (i % 4) * 35,
    width: i % 3 === 0 ? 6 : 4,
    height: i % 3 === 0 ? 4 : 7,
    color: COLORS[i % COLORS.length],
  };
});

export function ConfettiBurst({ burst }: { burst: number }) {
  if (burst <= 0) return null;

  return (
    <div className={styles.confettiLayer} aria-hidden="true" key={burst}>
      {PARTICLES.map((p, i) => (
        <span
          key={i}
          className={styles.confettiParticle}
          style={{
            width: p.width,
            height: p.height,
            background: p.color,
            animationDelay: `${p.delay}ms`,
            ["--dx" as string]: `${p.dx}px`,
            ["--dy" as string]: `${p.dy}px`,
            ["--spin" as string]: `${p.spin}deg`,
          }}
        />
      ))}
    </div>
  );
}
