import { describe, it, expect } from "vitest";
import { PREMIUM_TIERS } from "@/lib/stripe";
import { FREE_POOL_LIMIT } from "@/lib/pool-limit";
import { FREE_TAG_FAVORITE_LIMIT } from "@/lib/tag-limit";

describe("premium tier pool/tag-favorite caps (ON/OFF matrix source)", () => {
  it("free tier is capped: 5 pools / 20 tag favorites", () => {
    expect(PREMIUM_TIERS.free.maxPools).toBe(5);
    expect(PREMIUM_TIERS.free.maxTagFavorites).toBe(20);
  });

  it("every paid tier is unlimited (-1) for pools and tag favorites", () => {
    for (const tier of ["basic", "pro", "enterprise"]) {
      expect(PREMIUM_TIERS[tier].maxPools).toBe(-1);
      expect(PREMIUM_TIERS[tier].maxTagFavorites).toBe(-1);
    }
  });

  it("enforcement constants follow the free tier (single source of truth)", () => {
    expect(FREE_POOL_LIMIT).toBe(PREMIUM_TIERS.free.maxPools);
    expect(FREE_TAG_FAVORITE_LIMIT).toBe(
      PREMIUM_TIERS.free.maxTagFavorites,
    );
  });

  it("limit sentinel contract: -1 means unlimited, non-negative means capped", () => {
    for (const tier of Object.values(PREMIUM_TIERS)) {
      for (const cap of [tier.maxPools, tier.maxTagFavorites]) {
        expect(cap === -1 || cap >= 0).toBe(true);
      }
    }
  });
});
