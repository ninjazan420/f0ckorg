import { describe, it, expect, afterEach, vi } from "vitest";
import {
  expectedAmountCents,
  isStalePremiumEvent,
  premiumEventTimestamp,
} from "@/lib/stripe";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("plan mapping", () => {
  it("converts every catalog price to minor units", () => {
    expect(expectedAmountCents("monthly")).toBe(299);
    expect(expectedAmountCents("quarterly")).toBe(799);
    expect(expectedAmountCents("halfyearly")).toBe(1499);
    expect(expectedAmountCents("yearly")).toBe(2499);
  });

  it("returns null for a plan that is not in the catalog", () => {
    expect(expectedAmountCents("weekly")).toBeNull();
    expect(expectedAmountCents("")).toBeNull();
  });

  it("maps configured Stripe price ids back to their plan key", async () => {
    vi.stubEnv("STRIPE_MONTHLY_PLAN_ID", "price_monthly_test");
    vi.stubEnv("STRIPE_YEARLY_PLAN_ID", "price_yearly_test");
    const { planForPriceId } = await import("@/lib/stripe");

    expect(planForPriceId("price_monthly_test")).toBe("monthly");
    expect(planForPriceId("price_yearly_test")).toBe("yearly");
    // Unconfigured plans stay unmapped instead of guessing.
    expect(planForPriceId("price_quarterly_test")).toBeNull();
    expect(planForPriceId(null)).toBeNull();
    expect(planForPriceId(undefined)).toBeNull();
    expect(planForPriceId("")).toBeNull();
  });

  it("maps nothing when no price ids are configured", async () => {
    vi.stubEnv("STRIPE_MONTHLY_PLAN_ID", "");
    const { planForPriceId } = await import("@/lib/stripe");
    expect(planForPriceId("")).toBeNull();
    expect(planForPriceId("price_monthly_test")).toBeNull();
  });
});

describe("premium event ordering (idempotency)", () => {
  const T = new Date("2026-05-01T10:00:00Z").getTime();

  it("treats a missing or unparsable last event as 'nothing applied yet'", () => {
    expect(premiumEventTimestamp(null)).toBe(0);
    expect(premiumEventTimestamp(undefined)).toBe(0);
    expect(premiumEventTimestamp("")).toBe(0);
    expect(premiumEventTimestamp("garbage")).toBe(0);

    expect(isStalePremiumEvent(undefined, T)).toBe(false);
    expect(isStalePremiumEvent("garbage", T)).toBe(false);
  });

  it("accepts Date, ISO string and epoch milliseconds", () => {
    expect(premiumEventTimestamp(new Date(T))).toBe(T);
    expect(premiumEventTimestamp(new Date(T).toISOString())).toBe(T);
    expect(premiumEventTimestamp(T)).toBe(T);
  });

  it("flags events older than the newest applied one", () => {
    expect(isStalePremiumEvent(new Date(T), T - 1000)).toBe(true);
    expect(isStalePremiumEvent(T, T - 1)).toBe(true);
    expect(isStalePremiumEvent(new Date(T).toISOString(), T - 1)).toBe(true);
  });

  it("does not flag events at or after the newest applied one", () => {
    expect(isStalePremiumEvent(new Date(T), T)).toBe(false);
    expect(isStalePremiumEvent(new Date(T), T + 1000)).toBe(false);
  });
});
