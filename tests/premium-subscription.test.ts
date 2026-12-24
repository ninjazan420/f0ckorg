import { describe, it, expect } from "vitest";
import {
  formatHistoryAmount,
  normalizeHistory,
  normalizeSubscription,
  planLabel,
  planPriceUsd,
  type SubscriptionSource,
} from "@/lib/premium-subscription";

/**
 * The subscription center is only honest if the derivation is honest.
 * These tests pin the rules the 6.x UI got wrong: a stale `isActive` after
 * `endDate`, Monero tickets labelled as cancellable, and invoice amounts
 * divided by 100 regardless of currency.
 *
 * Pure unit tests - no database, no network.
 */

const NOW = new Date("2026-06-15T12:00:00Z").getTime();
const inDays = (days: number) => new Date(NOW + days * 24 * 60 * 60 * 1000);

describe("plan catalog", () => {
  it("labels and prices all four plans", () => {
    expect(planLabel("monthly")).toBe("Monthly");
    expect(planLabel("quarterly")).toBe("3 Months");
    expect(planLabel("halfyearly")).toBe("6 Months");
    expect(planLabel("yearly")).toBe("Yearly");
    expect(planPriceUsd("monthly")).toBe(2.99);
    expect(planPriceUsd("quarterly")).toBe(7.99);
    expect(planPriceUsd("halfyearly")).toBe(14.99);
    expect(planPriceUsd("yearly")).toBe(24.99);
  });

  it("returns null for unknown/absent plans", () => {
    expect(planLabel("weekly")).toBeNull();
    expect(planLabel(null)).toBeNull();
    expect(planPriceUsd(undefined)).toBeNull();
  });
});

describe("normalizeSubscription", () => {
  it("reports an active Stripe subscription", () => {
    const source: SubscriptionSource = {
      role: "premium",
      premium: {
        isActive: true,
        plan: "yearly",
        subscriptionId: "sub_123",
        startDate: inDays(-10),
        endDate: inDays(355),
        cancelAtPeriodEnd: false,
      },
    };

    const sub = normalizeSubscription(source, { now: NOW });

    expect(sub.provider).toBe("stripe");
    expect(sub.status).toBe("active");
    expect(sub.plan).toBe("yearly");
    expect(sub.planLabel).toBe("Yearly");
    expect(sub.priceUsd).toBe(24.99);
    expect(sub.startedAt).toBe(inDays(-10).toISOString());
    expect(sub.currentPeriodEnd).toBe(inDays(355).toISOString());
    expect(sub.canCancel).toBe(true);
    expect(sub.canReactivate).toBe(false);
  });

  it("reports a subscription that is cancelling at period end", () => {
    const sub = normalizeSubscription(
      {
        role: "premium",
        premium: {
          isActive: true,
          plan: "quarterly",
          subscriptionId: "sub_123",
          startDate: inDays(-5),
          endDate: inDays(85),
          cancelAtPeriodEnd: true,
        },
      },
      { now: NOW },
    );

    expect(sub.status).toBe("cancelling");
    expect(sub.cancelAtPeriodEnd).toBe(true);
    expect(sub.canCancel).toBe(false);
    expect(sub.canReactivate).toBe(true);
  });

  it("reports expired when endDate has passed, even with a stale isActive", () => {
    const sub = normalizeSubscription(
      {
        role: "premium",
        premium: {
          isActive: true,
          plan: "monthly",
          subscriptionId: "sub_123",
          endDate: inDays(-1),
        },
      },
      { now: NOW },
    );

    expect(sub.status).toBe("expired");
    expect(sub.canCancel).toBe(false);
    expect(sub.canReactivate).toBe(false);
  });

  it("fails closed on an unparsable endDate", () => {
    const sub = normalizeSubscription(
      {
        role: "premium",
        premium: { isActive: true, plan: "monthly", endDate: "not-a-date" },
      },
      { now: NOW },
    );

    expect(sub.status).toBe("expired");
  });

  it("reports Monero as active with no self-service cancellation", () => {
    const sub = normalizeSubscription(
      {
        role: "premium",
        premium: {
          isActive: true,
          plan: "monthly",
          startDate: inDays(-2),
          endDate: inDays(28),
          cancelAtPeriodEnd: false,
          invoices: [
            {
              id: "xmr_abc",
              amount: 0.01196,
              currency: "xmr",
              status: "paid",
              created: inDays(-2),
            },
          ],
        },
      },
      { now: NOW },
    );

    expect(sub.provider).toBe("monero");
    expect(sub.status).toBe("active");
    expect(sub.canCancel).toBe(false);
    expect(sub.canReactivate).toBe(false);
  });

  it("treats a confirmed Monero ticket as XMR evidence", () => {
    const sub = normalizeSubscription(
      {
        role: "premium",
        premium: {
          isActive: true,
          plan: "yearly",
          endDate: inDays(300),
        },
      },
      { now: NOW, payments: [{ status: "confirmed" }] },
    );

    expect(sub.provider).toBe("monero");
    expect(sub.status).toBe("active");
    expect(sub.canCancel).toBe(false);
  });

  it("reports staff access with nothing to cancel", () => {
    const sub = normalizeSubscription(
      { role: "admin", premium: null },
      { now: NOW },
    );

    expect(sub.provider).toBe("staff");
    expect(sub.status).toBe("active");
    expect(sub.canCancel).toBe(false);
    expect(sub.canReactivate).toBe(false);
    expect(sub.currentPeriodEnd).toBeNull();
  });

  it("reports staff access even with stale expired billing fields", () => {
    const sub = normalizeSubscription(
      {
        role: "admin",
        premium: {
          isActive: true,
          plan: "monthly",
          subscriptionId: "sub_old",
          startDate: inDays(-400),
          endDate: inDays(-30),
          cancelAtPeriodEnd: false,
        },
      },
      { now: NOW },
    );

    expect(sub.provider).toBe("staff");
    expect(sub.status).toBe("active");
    expect(sub.plan).toBeNull();
    expect(sub.planLabel).toBeNull();
    expect(sub.priceUsd).toBeNull();
    expect(sub.startedAt).toBeNull();
    expect(sub.currentPeriodEnd).toBeNull();
    expect(sub.canCancel).toBe(false);
    expect(sub.canReactivate).toBe(false);

    const mod = normalizeSubscription(
      { role: "moderator", premium: { isActive: false, endDate: inDays(-5) } },
      { now: NOW },
    );
    expect(mod.provider).toBe("staff");
    expect(mod.status).toBe("active");
    expect(mod.canCancel).toBe(false);
  });

  it("reports none when there is no billing and no entitlement", () => {
    const sub = normalizeSubscription(
      { role: "user", premium: { isActive: false } },
      { now: NOW },
    );

    expect(sub.provider).toBeNull();
    expect(sub.status).toBe("none");
    expect(sub.plan).toBeNull();
    expect(sub.canCancel).toBe(false);
  });

  it("keeps a legacy role grant working without inventing a provider", () => {
    const sub = normalizeSubscription(
      { role: "premium", isPremium: true, premium: null },
      { now: NOW },
    );

    expect(sub.status).toBe("active");
    expect(sub.provider).toBeNull();
    expect(sub.currentPeriodEnd).toBeNull();
  });

  it("reports the effective end date including stacked bonusMs", () => {
    const baseEnd = inDays(10);
    const bonusMs = 7 * 24 * 60 * 60 * 1000;
    const sub = normalizeSubscription(
      {
        role: "premium",
        premium: {
          isActive: true,
          plan: "yearly",
          subscriptionId: "sub_123",
          startDate: inDays(-10),
          endDate: baseEnd,
          bonusMs,
        },
      },
      { now: NOW },
    );
    expect(sub.status).toBe("active");
    expect(sub.provider).toBe("stripe");
    expect(sub.currentPeriodEnd).toBe(
      new Date(baseEnd.getTime() + bonusMs).toISOString(),
    );
    expect(sub.canCancel).toBe(true);

    // Base exited but bonus still running -> still active.
    const boosted = normalizeSubscription(
      {
        role: "premium",
        premium: {
          isActive: true,
          subscriptionId: "sub_123",
          endDate: inDays(-2),
          bonusMs: 5 * 24 * 60 * 60 * 1000,
        },
      },
      { now: NOW },
    );
    expect(boosted.status).toBe("active");
    expect(boosted.currentPeriodEnd).toBe(
      new Date(inDays(-2).getTime() + 5 * 24 * 60 * 60 * 1000).toISOString(),
    );
  });

  it("treats a future endDate as a paid period even when isActive is false", () => {
    const sub = normalizeSubscription(
      {
        role: "user",
        premium: {
          isActive: false,
          plan: "halfyearly",
          endDate: inDays(100),
        },
      },
      { now: NOW },
    );

    expect(sub.status).toBe("active");
    expect(sub.planLabel).toBe("6 Months");
  });
});

describe("normalizeHistory", () => {
  it("divides Stripe cents but leaves XMR amounts untouched", () => {
    const history = normalizeHistory({
      invoices: [
        {
          id: "in_1",
          amount: 299,
          currency: "usd",
          status: "paid",
          created: inDays(-30),
          invoiceUrl: "https://stripe.test/inv/in_1",
        },
        {
          id: "xmr_1",
          amount: 0.01196,
          currency: "xmr",
          status: "paid",
          created: inDays(-10),
        },
      ],
    });

    const stripeEntry = history.find((entry) => entry.id === "in_1");
    const moneroEntry = history.find((entry) => entry.id === "xmr_1");

    expect(stripeEntry).toMatchObject({
      provider: "stripe",
      amount: 2.99,
      currency: "usd",
    });
    expect(stripeEntry?.invoiceUrl).toBe("https://stripe.test/inv/in_1");
    expect(moneroEntry).toMatchObject({
      provider: "monero",
      // Never 0.0001196 — this is the 6.x bug.
      amount: 0.01196,
      currency: "xmr",
    });
  });

  it("sorts newest first and bounds the list", () => {
    const history = normalizeHistory({
      invoices: [
        { id: "old", amount: 100, currency: "usd", status: "paid", created: inDays(-40) },
        { id: "new", amount: 100, currency: "usd", status: "paid", created: inDays(-1) },
      ],
      limit: 1,
    });

    expect(history).toHaveLength(1);
    expect(history[0].id).toBe("new");
  });

  it("collapses an XMR ticket and its mirrored invoice into one entry", () => {
    const history = normalizeHistory({
      invoices: [
        {
          id: "xmr_abc",
          amount: 0.5,
          currency: "xmr",
          status: "paid",
          created: inDays(-3),
        },
      ],
      payments: [
        {
          _id: "abc",
          plan: "halfyearly",
          xmrAmount: 0.5,
          status: "confirmed",
          createdAt: inDays(-4),
          confirmedAt: inDays(-3),
          txHash: "a".repeat(64),
        },
      ],
    });

    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      id: "xmr_abc",
      provider: "monero",
      amount: 0.5,
      status: "paid",
      txHash: "a".repeat(64),
      planLabel: "6 Months",
    });
  });

  it("maps Monero ticket statuses onto the invoice vocabulary", () => {
    const history = normalizeHistory({
      payments: [
        { id: "p1", plan: "monthly", xmrAmount: 0.01, status: "pending", createdAt: inDays(-1) },
        { id: "p2", plan: "monthly", xmrAmount: 0.01, status: "rejected", createdAt: inDays(-2) },
        { id: "p3", plan: "monthly", xmrAmount: 0.01, status: "expired", createdAt: inDays(-3) },
      ],
    });

    expect(history.map((entry) => entry.status)).toEqual([
      "pending",
      "rejected",
      "expired",
    ]);
  });

  it("omits links that are not present", () => {
    const history = normalizeHistory({
      invoices: [
        { id: "in_2", amount: 799, currency: "eur", status: "paid", created: inDays(-5) },
      ],
    });

    expect(history[0].invoiceUrl).toBeUndefined();
    expect(history[0].receiptUrl).toBeUndefined();
  });

  it("uses the fallback plan label for invoice entries", () => {
    const history = normalizeHistory({
      invoices: [
        { id: "in_3", amount: 2499, currency: "usd", status: "paid", created: inDays(-2) },
      ],
      fallbackPlan: "yearly",
    });

    expect(history[0].planLabel).toBe("Yearly");
    expect(history[0].amount).toBe(24.99);
  });
});

describe("formatHistoryAmount", () => {
  it("formats XMR with six decimals and never divides it", () => {
    expect(formatHistoryAmount({ amount: 0.01196, currency: "xmr" })).toBe(
      "0.011960 XMR",
    );
    expect(formatHistoryAmount({ amount: 1, currency: "XMR" })).toBe(
      "1.000000 XMR",
    );
  });

  it("formats fiat already in major units", () => {
    expect(formatHistoryAmount({ amount: 2.99, currency: "usd" })).toBe("$2.99");
    expect(formatHistoryAmount({ amount: 7.99, currency: "eur" })).toBe("€7.99");
  });

  it("keeps an unknown currency code readable", () => {
    // Intl renders unknown codes as "<CODE> <amount>"; the helper must not throw.
    expect(formatHistoryAmount({ amount: 12.5, currency: "ZZZ" })).toBe(
      "ZZZ 12.50",
    );
  });
});
