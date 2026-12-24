/**
 * Pure rules for Premium gifts (points gifts and paid profile gifts).
 * No database, no Node crypto here.
 */
import { PREMIUM_REDEEM_ALLOWED_DAYS, PREMIUM_POINT_COST_PER_DAY } from "@/lib/premium-points";

export const PREMIUM_GIFT_TOKEN_PREFIX = "f0ckgift_";
export const PREMIUM_GIFT_TOKEN_HEX_LENGTH = 48;

export const PREMIUM_GIFT_MODES = ["username", "link"] as const;
export type PremiumGiftMode = (typeof PREMIUM_GIFT_MODES)[number];

export const PREMIUM_GIFT_SOURCES = ["points", "stripe", "monero"] as const;
export type PremiumGiftSource = (typeof PREMIUM_GIFT_SOURCES)[number];

export const PREMIUM_GIFT_ALLOWED_DAYS = PREMIUM_REDEEM_ALLOWED_DAYS;
export type PremiumGiftDays = (typeof PREMIUM_GIFT_ALLOWED_DAYS)[number];

export function isPremiumGiftMode(value: unknown): value is PremiumGiftMode {
  return typeof value === "string" && (PREMIUM_GIFT_MODES as readonly string[]).includes(value);
}

export function isPremiumGiftDays(value: unknown): value is PremiumGiftDays {
  return (
    typeof value === "number" &&
    (PREMIUM_GIFT_ALLOWED_DAYS as readonly number[]).includes(value)
  );
}

export function isGiftLinkToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    new RegExp(`^${PREMIUM_GIFT_TOKEN_PREFIX}[0-9a-f]{${PREMIUM_GIFT_TOKEN_HEX_LENGTH}}$`).test(
      value,
    )
  );
}

export function premiumGiftCost(days: number): number {
  return days * PREMIUM_POINT_COST_PER_DAY;
}

export function premiumGiftModeLabel(mode: PremiumGiftMode): string {
  return mode === "username" ? "username" : "gift link";
}

/** Days/months label for a paid Stripe/Monero plan gift. */
export function paidPlanLabel(plan: string | null | undefined): string {
  switch (plan) {
    case "monthly":
      return "Monthly";
    case "quarterly":
      return "3 Months";
    case "halfyearly":
      return "6 Months";
    case "yearly":
      return "Yearly";
    default:
      return plan || "Premium";
  }
}

/**
 * Convert a paid gift's major-unit amount into the stored invoice minor-unit
 * convention: XMR is stored as XMR (never divided), fiat is stored in cents.
 */
export function premiumGiftInvoiceAmount(
  amountMajor: number,
  currency: string | null | undefined,
): number {
  const amount = Number.isFinite(amountMajor) ? amountMajor : 0;
  const cur = String(currency || "").toLowerCase();
  return cur === "xmr" ? amount : Math.round(amount * 100);
}
