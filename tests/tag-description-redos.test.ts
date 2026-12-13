import { describe, expect, it } from "vitest";
import { normalizeTagDescription } from "@/lib/tag-description";

/**
 * Regression guard for CodeQL js/polynomial-redos (alert #18).
 *
 * `normalizeTagDescription` used to strip markup with `/<[^>]*>/g`. Because
 * `[^>]` also matches `<`, a description full of `<` characters made the
 * regex rescan the rest of the string for every opening bracket - quadratic
 * work on user-submitted input. The scanner that replaced it must stay linear
 * and keep the old output.
 */
describe("normalizeTagDescription markup stripping", () => {
  const strip = (input: string) => {
    const result = normalizeTagDescription(input);
    if (!result.ok) throw new Error(`unexpected error ${result.error}`);
    return result.value;
  };

  it("replaces a closed tag with a space", () => {
    expect(strip("<b>hello</b>")).toBe("hello");
    expect(strip("a<br/>b")).toBe("a b");
    expect(strip("<!-- note -->text")).toBe("text");
  });

  it("strips to the first closing bracket, like the old regex", () => {
    expect(strip("a<b c<d>e")).toBe("a e");
  });

  it("keeps an unterminated '<' as text", () => {
    expect(strip("a < b")).toBe("a < b");
    expect(strip("<<<")).toBe("<<<");
  });

  it("handles a flood of '<' in linear time", () => {
    const attack = "<".repeat(120_000);
    const started = performance.now();
    const result = normalizeTagDescription(attack);
    const elapsed = performance.now() - started;

    // Linear scan finishes in single-digit milliseconds; the quadratic regex
    // took seconds for this input. The value is over the length cap, which is
    // checked after stripping, so the error proves the scan completed.
    expect(elapsed).toBeLessThan(1_000);
    expect(result).toEqual({ ok: false, error: "too_long" });
  });

  it("strips thousands of tags without blowing up", () => {
    const many = "<b>x</b>".repeat(5_000);
    const started = performance.now();
    const result = normalizeTagDescription(many);
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(1_000);
    expect(result).toEqual({ ok: false, error: "too_long" });
  });
});

describe("normalizeTagDescription control characters", () => {
  it("detects them on every call (no stateful global regex)", () => {
    const input = "bell\u0007here";
    expect(normalizeTagDescription(input)).toEqual({
      ok: false,
      error: "control_characters",
    });
    // A global regex with .test() would have advanced lastIndex and missed the
    // second call.
    expect(normalizeTagDescription(input)).toEqual({
      ok: false,
      error: "control_characters",
    });
    expect(normalizeTagDescription(input)).toEqual({
      ok: false,
      error: "control_characters",
    });
  });
});
