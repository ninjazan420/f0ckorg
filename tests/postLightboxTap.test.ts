import { describe, it, expect } from "vitest";
import { isTapGesture } from "@/components/PostLightbox";

describe("isTapGesture (lightbox close vs swipe)", () => {
  it("accepts a quick, still tap", () => {
    expect(isTapGesture({ deltaX: 0, deltaY: 0, durationMs: 120 })).toBe(true);
    expect(isTapGesture({ deltaX: 5, deltaY: -4, durationMs: 80 })).toBe(true);
  });

  it("rejects horizontal swipes beyond the movement budget", () => {
    // A >50px swipe navigates (touch handlers) — it must never close.
    expect(isTapGesture({ deltaX: 60, deltaY: 0, durationMs: 100 })).toBe(
      false,
    );
    expect(isTapGesture({ deltaX: -55, deltaY: 3, durationMs: 300 })).toBe(
      false,
    );
  });

  it("rejects mostly-vertical drags too (full diagonal distance)", () => {
    expect(isTapGesture({ deltaX: 2, deltaY: 80, durationMs: 400 })).toBe(false);
  });

  it("rejects long-presses even without movement", () => {
    expect(isTapGesture({ deltaX: 0, deltaY: 0, durationMs: 900 })).toBe(false);
  });

  it("rejects non-finite and negative inputs", () => {
    expect(
      isTapGesture({ deltaX: 0, deltaY: 0, durationMs: Number.NaN }),
    ).toBe(false);
    expect(
      isTapGesture({ deltaX: Number.NaN, deltaY: 0, durationMs: 50 }),
    ).toBe(false);
    expect(isTapGesture({ deltaX: 0, deltaY: 0, durationMs: -10 })).toBe(false);
    expect(
      isTapGesture({
        deltaX: Number.POSITIVE_INFINITY,
        deltaY: 0,
        durationMs: 50,
      }),
    ).toBe(false);
  });

  it("treats the movement budget inclusively", () => {
    // hypot(6, 8) = 10 → exactly at the budget, still a tap.
    expect(isTapGesture({ deltaX: 6, deltaY: 8, durationMs: 200 })).toBe(true);
    // hypot(7, 8) ≈ 10.63 → over the budget.
    expect(isTapGesture({ deltaX: 7, deltaY: 8, durationMs: 200 })).toBe(false);
  });
});
