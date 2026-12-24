import { describe, it, expect, beforeAll } from "vitest";
import {
  PREMIUM_GIFT_ALLOWED_DAYS,
  PREMIUM_GIFT_TOKEN_PREFIX,
  isGiftLinkToken,
  isPremiumGiftDays,
  isPremiumGiftMode,
  paidPlanLabel,
  premiumGiftCost,
  premiumGiftInvoiceAmount,
} from "@/lib/premium-gifts";
import { effectivePremium, toPublicPremiumBadge } from "@/lib/public-post";
import { viewerHidesAds } from "@/lib/premium-limits";
import { PREMIUM_POINT_COST_PER_DAY, maxAffordablePremiumDays } from "@/lib/premium-points";
import {
  decryptGiftToken,
  encryptGiftToken,
  generateGiftToken,
  hashGiftToken,
} from "@/lib/premium-gift-crypto";
import { escapeEmailHtml, renderEmailLayout } from "@/lib/email-template";
import {
  buildGiftLinkCreatedEmail,
  buildGiftRedeemedGiverEmail,
  buildGiftReceivedEmail,
  buildPaidGiftReceiptEmail,
} from "@/lib/premium-gift-emails";
import { buildPushPayload } from "@/lib/pushPayload";
import { buildStaffNotificationMail } from "@/lib/contact-email";

beforeAll(() => {
  process.env.NEXTAUTH_SECRET = process.env.NEXTAUTH_SECRET || "test-secret-for-gift-tests";
});

describe("premium gift pure rules", () => {
  it("allows only 1, 7 and 30 days at 250 points/day", () => {
    expect([...PREMIUM_GIFT_ALLOWED_DAYS]).toEqual([1, 7, 30]);
    expect(PREMIUM_POINT_COST_PER_DAY).toBe(250);
    expect(premiumGiftCost(1)).toBe(250);
    expect(premiumGiftCost(7)).toBe(1750);
    expect(premiumGiftCost(30)).toBe(7500);
    expect(isPremiumGiftDays(1)).toBe(true);
    expect(isPremiumGiftDays(7)).toBe(true);
    expect(isPremiumGiftDays(30)).toBe(true);
    expect(isPremiumGiftDays(2)).toBe(false);
    expect(isPremiumGiftDays(0)).toBe(false);
    expect(isPremiumGiftDays("7")).toBe(false);
  });

  it("accepts only username/link modes and labels paid plans", () => {
    expect(isPremiumGiftMode("username")).toBe(true);
    expect(isPremiumGiftMode("link")).toBe(true);
    expect(isPremiumGiftMode("email")).toBe(false);
    expect(isPremiumGiftMode(null)).toBe(false);
    expect(paidPlanLabel("monthly")).toBe("Monthly");
    expect(paidPlanLabel("quarterly")).toBe("3 Months");
    expect(paidPlanLabel("halfyearly")).toBe("6 Months");
    expect(paidPlanLabel("yearly")).toBe("Yearly");
  });

  it("stores fiat gift invoice amounts in cents but leaves XMR untouched", () => {
    expect(premiumGiftInvoiceAmount(2.99, "usd")).toBe(299);
    expect(premiumGiftInvoiceAmount(24.99, "USD")).toBe(2499);
    expect(premiumGiftInvoiceAmount(0.01196, "xmr")).toBeCloseTo(0.01196, 8);
    expect(premiumGiftInvoiceAmount(Number.NaN, "usd")).toBe(0);
  });

  it("keeps banned accounts without premium in the public projection", () => {
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    expect(
      effectivePremium("banned", { isActive: true, endDate: future }),
    ).toBe(false);
    expect(effectivePremium("admin", { isActive: false, endDate: new Date(0) })).toBe(true);
    expect(effectivePremium("premium", { isActive: true, endDate: future })).toBe(true);
    expect(effectivePremium("premium", { isActive: true, endDate: new Date(0) })).toBe(false);
  });

  it("sanitizes public premium badges and never leaks billing fields", () => {
    const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const badge = toPublicPremiumBadge("user", {
      isActive: true,
      endDate: future,
      nicknameStyle: { type: "solid", value: "purple-500" },
      avatarFrame: "gold",
      font: "font-mono",
      customerId: "cus_secret",
      invoices: [{ id: "in_secret", amount: 299 }],
    } as any);
    expect(badge).toEqual({
      isActive: true,
      nicknameStyle: { type: "solid", value: "purple-500" },
      avatarFrame: "gold",
      font: "font-mono",
    });
    expect(JSON.stringify(badge)).not.toContain("cus_secret");
    expect(JSON.stringify(badge)).not.toContain("in_secret");
    expect(
      toPublicPremiumBadge("premium", { isActive: true, endDate: new Date(0) }),
    ).toBe(false);
    expect(toPublicPremiumBadge("banned", true)).toBe(false);
  });

  it("hides ads for any effective premium boolean, not only role names", () => {
    expect(viewerHidesAds(true, undefined)).toBe(true);
    expect(viewerHidesAds(true, false)).toBe(false);
    expect(viewerHidesAds(false, true)).toBe(false);
    expect(viewerHidesAds("admin", undefined)).toBe(true);
  });

  it("maxAffordablePremiumDays ignores remainders and invalid input", () => {
    expect(maxAffordablePremiumDays(0)).toBe(0);
    expect(maxAffordablePremiumDays(249)).toBe(0);
    expect(maxAffordablePremiumDays(250)).toBe(1);
    expect(maxAffordablePremiumDays(749)).toBe(2);
    expect(maxAffordablePremiumDays(750)).toBe(3);
    expect(maxAffordablePremiumDays(7500)).toBe(30);
    expect(maxAffordablePremiumDays(-100)).toBe(0);
    expect(maxAffordablePremiumDays(Number.NaN)).toBe(0);
  });
});

describe("premium gift link tokens", () => {
  it("generates prefixed random tokens accepted by the validator", () => {
    const token = generateGiftToken();
    expect(token.startsWith(PREMIUM_GIFT_TOKEN_PREFIX)).toBe(true);
    expect(isGiftLinkToken(token)).toBe(true);
    expect(isGiftLinkToken(`${token}x`)).toBe(false);
    expect(isGiftLinkToken("not-a-token")).toBe(false);
    expect(generateGiftToken()).not.toBe(token);
  });

  it("hashes deterministically and encrypts/decrypts round-trip", () => {
    const token = generateGiftToken();
    expect(hashGiftToken(token)).toBe(hashGiftToken(token));
    expect(hashGiftToken(token)).toHaveLength(64);
    expect(hashGiftToken(token)).not.toBe(token);

    const encrypted = encryptGiftToken(token);
    expect(encrypted).not.toContain(token);
    expect(decryptGiftToken(encrypted)).toBe(token);
  });

  it("rejects tampered or malformed encrypted tokens", () => {
    const token = generateGiftToken();
    const encrypted = encryptGiftToken(token);
    const parts = encrypted.split(":");
    const flippedIv = `${parts[1][0] === "A" ? "B" : "A"}${parts[1].slice(1)}`;
    const tampered = [parts[0], flippedIv, parts[2], parts[3]].join(":");
    expect(decryptGiftToken(tampered)).toBeNull();
    const flippedTag = `${parts[2][0] === "A" ? "B" : "A"}${parts[2].slice(1)}`;
    expect(
      decryptGiftToken([parts[0], parts[1], flippedTag, parts[3]].join(":")),
    ).toBeNull();
    expect(decryptGiftToken("garbage")).toBeNull();
    expect(decryptGiftToken(null)).toBeNull();
  });
});

describe("modern email layout + gift mails", () => {
  it("escapes interpolated values", () => {
    expect(escapeEmailHtml(`<a href="x">'&`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;",
    );
    const html = renderEmailLayout({
      title: "Hello <world>",
      intro: "A & B",
      cta: { label: "Go", url: "https://f0ck.org/account" },
    });
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Hello &lt;world&gt;");
    expect(html).toContain("A &amp; B");
    expect(html).not.toContain("<world>");
  });

  it("builds gift emails with escaped usernames and gift details", () => {
    const received = buildGiftReceivedEmail({
      recipientUsername: "<b>friend</b>",
      giverName: "Giver & Co",
      days: 7,
      endDate: "2026-12-31T00:00:00.000Z",
    });
    expect(received.subject).toContain("7 Premium days");
    expect(received.html).toContain("&lt;b&gt;friend&lt;/b&gt;");
    expect(received.html).not.toContain("<b>friend</b>");
    expect(received.html).toContain("Giver &amp; Co");
    expect(received.html).toContain("Dec 31, 2026");

    const link = buildGiftLinkCreatedEmail({
      giverUsername: "alice",
      days: 1,
      pointsCost: 250,
      giftUrl: "https://f0ck.org/gift/f0ckgift_abc",
    });
    expect(link.html).toContain("https://f0ck.org/gift/f0ckgift_abc");
    expect(link.html).toContain("250 pts");
    expect(link.text).toContain("https://f0ck.org/gift/f0ckgift_abc");

    const redeemed = buildGiftRedeemedGiverEmail({
      giverUsername: "alice",
      recipientUsername: "bob",
      days: 30,
      endDate: "2027-01-30T00:00:00.000Z",
    });
    expect(redeemed.subject).toContain("@bob");
    expect(redeemed.html).toContain("30 Premium days");

    const receipt = buildPaidGiftReceiptEmail({
      giverUsername: "alice",
      recipientUsername: "bob",
      planLabel: "3 Months",
      amountLabel: "$7.99",
      providerLabel: "Card (Stripe)",
      endDate: "2027-03-01T00:00:00.000Z",
    });
    expect(receipt.html).toContain("$7.99");
    expect(receipt.html).toContain("Card (Stripe)");
  });

  it("refactored contact ticket mail escapes user input in modern layout", () => {
    const mail = buildStaffNotificationMail({
      ticketId: "507f1f77bcf86cd799439011",
      ticketNumber: "F0CK-TEST01",
      category: "abuse" as any,
      priority: "high",
      subject: "<script>alert(1)</script>",
      message: "hello <img src=x onerror=alert(1)>",
      createdAt: new Date("2026-12-24T10:00:00.000Z"),
    });
    expect(mail.html).toContain("<!DOCTYPE html>");
    expect(mail.html).toContain("F0CK-TEST01");
    expect(mail.html).not.toContain("<script>alert(1)</script>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});

describe("premium gift push payload", () => {
  it("deep-links to the account points anchor with a safe body", () => {
    const payload = buildPushPayload({
      type: "premiumGift",
      content: "🎁 alice gifted you 7 Premium days!",
      data: { giftId: "abc123", giftRole: "gift_received" },
    });
    expect(payload.url).toBe("/account#section-premium-points");
    expect(payload.title).toBe("Premium gift");
    expect(payload.body).toContain("7 Premium days");
    expect(payload.tag).toContain("premiumGift");
  });
});
