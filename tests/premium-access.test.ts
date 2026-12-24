import { describe, it, expect } from "vitest";
import {
  isBannedRole,
  isEffectivePremium,
  isStaffRole,
  premiumBonusMs,
  premiumEffectiveEnd,
} from "@/lib/premium-access";

/**
 * The premium page, pool/tag limits and private pools all decide entitlement
 * through `isEffectivePremium`. These tests pin the rules that a role-only
 * check gets wrong: an expired paid period, an unparsable end date and a
 * banned account must never keep premium alive.
 */
const NOW = new Date(2026, 5, 15, 12, 0, 0).getTime();
const inDays = (days: number) => new Date(NOW + days * 24 * 60 * 60 * 1000);

describe("isEffectivePremium", () => {
  it("has no access without a user", () => {
    expect(isEffectivePremium(null, NOW)).toBe(false);
    expect(isEffectivePremium(undefined, NOW)).toBe(false);
  });

  it("lets staff through unconditionally", () => {
    expect(
      isEffectivePremium(
        { role: "admin", premium: { isActive: false, endDate: inDays(-30) } },
        NOW,
      ),
    ).toBe(true);
    expect(
      isEffectivePremium(
        { role: "moderator", premium: { isActive: false, endDate: inDays(-30) } },
        NOW,
      ),
    ).toBe(true);
  });

  it("grants an active subscription with a future end date", () => {
    expect(
      isEffectivePremium(
        { role: "premium", premium: { isActive: true, endDate: inDays(3) } },
        NOW,
      ),
    ).toBe(true);
  });

  it("treats an active subscription without an end date as lifetime", () => {
    expect(
      isEffectivePremium({ role: "premium", premium: { isActive: true } }, NOW),
    ).toBe(true);
  });

  it("revokes when the paid period has ended, even if role and isActive still say premium", () => {
    // The missed-cancellation-webhook case: nothing cleared the flags.
    expect(
      isEffectivePremium(
        {
          role: "premium",
          isPremium: true,
          premium: { isActive: true, endDate: inDays(-1) },
        },
        NOW,
      ),
    ).toBe(false);
    // Exactly at the boundary the period is over.
    expect(
      isEffectivePremium(
        { role: "premium", premium: { isActive: true, endDate: new Date(NOW) } },
        NOW,
      ),
    ).toBe(false);
  });

  it("fails closed on an unparsable end date", () => {
    expect(
      isEffectivePremium(
        { role: "premium", premium: { isActive: true, endDate: "not-a-date" } },
        NOW,
      ),
    ).toBe(false);
  });

  it("accepts endDate as Date, ISO string or epoch milliseconds", () => {
    const target = inDays(10);
    for (const endDate of [target, target.toISOString(), target.getTime()]) {
      expect(
        isEffectivePremium(
          { role: "premium", premium: { isActive: true, endDate } },
          NOW,
        ),
      ).toBe(true);
    }
  });

  it("adds stacked bonusMs to the effective end date", () => {
    const base = inDays(10);
    const bonusMs = 5 * 24 * 60 * 60 * 1000;
    expect(premiumBonusMs(undefined)).toBe(0);
    expect(premiumBonusMs(-50)).toBe(0);
    expect(premiumBonusMs("not-a-number")).toBe(0);
    expect(premiumBonusMs(bonusMs)).toBe(bonusMs);

    const effective = premiumEffectiveEnd({ endDate: base, bonusMs });
    expect(effective.present).toBe(true);
    expect(effective.time).toBe(base.getTime() + bonusMs);

    // Base period already timed out, but gifted bonus days keep access alive.
    expect(
      isEffectivePremium(
        {
          role: "premium",
          premium: {
            isActive: true,
            endDate: inDays(-2),
            bonusMs: 5 * 24 * 60 * 60 * 1000,
          },
        },
        NOW,
      ),
    ).toBe(true);
    // Once base + bonus are over, access fails closed again.
    expect(
      isEffectivePremium(
        {
          role: "premium",
          premium: {
            isActive: true,
            endDate: inDays(-10),
            bonusMs: 5 * 24 * 60 * 60 * 1000,
          },
        },
        NOW,
      ),
    ).toBe(false);
  });

  it("does not count an inactive subscription with a future end date", () => {
    expect(
      isEffectivePremium(
        { role: "user", premium: { isActive: false, endDate: inDays(10) } },
        NOW,
      ),
    ).toBe(false);
    // A stale role alone is not enough once a paid period is on record.
    expect(
      isEffectivePremium(
        { role: "premium", premium: { isActive: false, endDate: inDays(10) } },
        NOW,
      ),
    ).toBe(false);
  });

  it("keeps legacy grants without any paid period working", () => {
    expect(isEffectivePremium({ role: "premium" }, NOW)).toBe(true);
    expect(isEffectivePremium({ role: "user", isPremium: true }, NOW)).toBe(true);
    expect(
      isEffectivePremium({ role: "user", premium: { isActive: false } }, NOW),
    ).toBe(false);
  });

  it("never grants premium to a banned account, whatever is left on it", () => {
    expect(
      isEffectivePremium(
        { role: "banned", premium: { isActive: true, endDate: inDays(30) } },
        NOW,
      ),
    ).toBe(false);
    expect(
      isEffectivePremium({ role: "banned", isPremium: true }, NOW),
    ).toBe(false);
  });
});

describe("role helpers", () => {
  it("recognises staff and banned roles exactly", () => {
    expect(isStaffRole("admin")).toBe(true);
    expect(isStaffRole("moderator")).toBe(true);
    expect(isStaffRole("premium")).toBe(false);
    expect(isStaffRole("banned")).toBe(false);
    expect(isStaffRole(null)).toBe(false);

    expect(isBannedRole("banned")).toBe(true);
    expect(isBannedRole("premium")).toBe(false);
    expect(isBannedRole(undefined)).toBe(false);
  });
});
