import { describe, it, expect } from "vitest";
import {
  getNicknameAnimClass,
  getNicknameInlineStyle,
  normalizeNicknameStyle,
} from "@/lib/premiumStyles";

describe("normalizeNicknameStyle stored shapes", () => {
  it("keeps array gradients", () => {
    expect(
      normalizeNicknameStyle({ type: "gradient", value: ["purple-400", "pink-600"] }),
    ).toEqual({ type: "gradient", value: ["purple-400", "pink-600"] });
  });

  it("splits pipe-delimited gradient strings", () => {
    expect(
      normalizeNicknameStyle({ type: "gradient", value: "purple-400|pink-600" }),
    ).toEqual({ type: "gradient", value: ["purple-400", "pink-600"] });
  });

  it("splits comma- and space-delimited gradient strings", () => {
    expect(
      normalizeNicknameStyle({ type: "gradient", value: "purple-400,pink-600" }),
    ).toEqual({ type: "gradient", value: ["purple-400", "pink-600"] });
    expect(
      normalizeNicknameStyle({ type: "gradient", value: "purple-400 pink-600" }),
    ).toEqual({ type: "gradient", value: ["purple-400", "pink-600"] });
  });

  it("parses JSON-encoded styles", () => {
    expect(
      normalizeNicknameStyle(
        JSON.stringify({ type: "gradient", value: ["cyan-400", "blue-600"] }),
      ),
    ).toEqual({ type: "gradient", value: ["cyan-400", "blue-600"] });
  });

  it("keeps single gradient values (fallback handled at render)", () => {
    expect(
      normalizeNicknameStyle({ type: "gradient", value: "purple-400" }),
    ).toEqual({ type: "gradient", value: ["purple-400"] });
  });

  it("rejects unknown types (readable fallback, never invisible text)", () => {
    expect(
      normalizeNicknameStyle({ type: "mystery", value: "x" } as any),
    ).toBeNull();
    expect(normalizeNicknameStyle(null)).toBeNull();
    expect(normalizeNicknameStyle(undefined)).toBeNull();
    expect(normalizeNicknameStyle("")).toBeNull();
  });
});

describe("getNicknameInlineStyle never renders blocks", () => {
  const gradientForms: Array<{ type: "gradient"; value: string | string[] }> = [
    { type: "gradient", value: ["purple-400", "pink-600"] },
    { type: "gradient", value: "purple-400|pink-600" },
    { type: "gradient", value: "purple-400,pink-600" },
    { type: "gradient", value: "purple-400 pink-600" },
    { type: "gradient", value: "purple-400" },
  ];

  it.each(gradientForms)("gradient form %j uses backgroundImage + text clip", (form) => {
    const s = getNicknameInlineStyle(form as any) as Record<string, unknown>;
    // The `background` shorthand resets background-clip → solid block.
    expect("background" in s).toBe(false);
    expect(typeof s.backgroundImage).toBe("string");
    expect(String(s.backgroundImage)).toContain("linear-gradient");
    expect(s.backgroundClip).toBe("text");
    expect(s.WebkitBackgroundClip).toBe("text");
    expect(s.color).toBe("transparent");
  });

  it("JSON-encoded gradient renders the same as the object form", () => {
    const fromObj = getNicknameInlineStyle({
      type: "gradient",
      value: ["cyan-400", "blue-600"],
    });
    const fromJson = getNicknameInlineStyle(
      JSON.stringify({ type: "gradient", value: "cyan-400|blue-600" }),
    );
    expect(fromJson).toEqual(fromObj);
  });

  it.each(["sparkle", "rainbow", "shine", "pulse"])(
    "animated '%s' uses backgroundImage + text clip",
    (v) => {
      const s = getNicknameInlineStyle({ type: "animated", value: v } as any) as Record<
        string,
        unknown
      >;
      expect("background" in s).toBe(false);
      expect(typeof s.backgroundImage).toBe("string");
      expect(s.backgroundClip).toBe("text");
      expect(s.color).toBe("transparent");
    },
  );

  it("unknown animated value falls back to sparkle (visible text)", () => {
    const s = getNicknameInlineStyle({ type: "animated", value: "nope" } as any) as Record<
      string,
      unknown
    >;
    expect(typeof s.backgroundImage).toBe("string");
    expect(s.backgroundClip).toBe("text");
    expect(getNicknameAnimClass({ type: "animated", value: "nope" } as any)).toBe(
      "premium-name-sparkle",
    );
  });

  it("unknown solid color returns no transparent fill (readable fallback)", () => {
    const s = getNicknameInlineStyle({ type: "solid", value: "nope-999" }) as Record<
      string,
      unknown
    >;
    expect(s.color).not.toBe("transparent");
    expect(s.backgroundImage).toBeUndefined();
  });
});
