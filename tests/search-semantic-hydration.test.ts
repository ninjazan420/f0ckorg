import { describe, expect, it } from "vitest";
import { buildSearchQuery, normalizeSearchParams } from "@/lib/search";

describe("semantic hydration filter", () => {
  const params = normalizeSearchParams(new URLSearchParams("q=cat"));

  it("re-applies the literal text filter in text mode", () => {
    const filter = buildSearchQuery(params, { readable: ["safe"] });
    expect(filter.$or).toBeDefined();
  });

  it("skips the text filter when hydrating vector hits", () => {
    const filter = buildSearchQuery(params, {
      readable: ["safe"],
      ids: [1, 2, 3],
      skipText: true,
    });
    expect(filter.$or).toBeUndefined();
    expect(filter.id).toEqual({ $in: [1, 2, 3] });
  });
});
