/**
 * Pure normalizer for the live premium subscription center (WS D, 7.0.0).
 *
 * Everything the account page, settings card and `/premium` subscription tab
 * show is derived here from two real sources:
 *
 *   - the `premium` subdocument (Stripe state written by the webhook and the
 *     cancel/reactivate route, plus Monero confirmations written by the admin
 *     review route), and
 *   - the user's `MoneroPayment` tickets.
 *
 * No database, no network, no `Date.now()` unless a caller omits `now` - so the
 * rules are unit-testable in isolation (tests/premium-subscription.test.ts).
 *
 * Money convention for history entries:
 *   - Stripe invoices are stored in minor units (CENTS) -> normalized to major
 *     units here, once.
 *   - Monero entries are already XMR (major units) and are never divided.
 * The 6.x UI divided every invoice amount by 100, which turned a 0.01196 XMR
 * payment into 0.0001196 XMR. `normalizeHistory` is the single place that
 * decides cents vs XMR, keyed on the entry's own currency.
 */

import { getMoneroPlan } from "@/lib/monero";
import {
  isEffectivePremium,
  isStaffRole,
  premiumEffectiveEnd,
  type PremiumAccessUser,
} from "@/lib/premium-entitlement";

export type PremiumPlanId = "monthly" | "quarterly" | "halfyearly" | "yearly";

export const PREMIUM_PLAN_IDS: readonly PremiumPlanId[] = [
  "monthly",
  "quarterly",
  "halfyearly",
  "yearly",
];

export function isPremiumPlanId(value: unknown): value is PremiumPlanId {
  return (
    typeof value === "string" &&
    (PREMIUM_PLAN_IDS as readonly string[]).includes(value)
  );
}

/** Human label for a plan key. `null` when the plan is unknown/absent. */
export function planLabel(plan: string | null | undefined): string | null {
  const config = getMoneroPlan(plan ?? undefined);
  return config ? config.label : null;
}

/** Catalog price in USD for a plan key. */
export function planPriceUsd(plan: string | null | undefined): number | null {
  const config = getMoneroPlan(plan ?? undefined);
  return config ? config.usd : null;
}

export type SubscriptionProvider = "stripe" | "monero" | "staff" | null;
export type SubscriptionStatus = "active" | "cancelling" | "expired" | "none";

export interface NormalizedSubscription {
  provider: SubscriptionProvider;
  status: SubscriptionStatus;
  plan: PremiumPlanId | null;
  planLabel: string | null;
  priceUsd: number | null;
  /** ISO string, or null when unknown. */
  startedAt: string | null;
  /** Stripe current period end / Monero expiry. ISO string, or null. */
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** True only when a real, API-backed cancellation exists (Stripe). */
  canCancel: boolean;
  /** True only when a real, API-backed reactivation exists (Stripe). */
  canReactivate: boolean;
}

export interface PremiumInvoiceLike {
  id?: string | null;
  amount?: number | null;
  currency?: string | null;
  status?: string | null;
  created?: Date | string | number | null;
  invoiceUrl?: string | null;
  receiptUrl?: string | null;
}

export interface PremiumStateLike {
  isActive?: boolean | null;
  plan?: string | null;
  startDate?: Date | string | number | null;
  endDate?: Date | string | number | null;
  /** Extra gift/points duration stacked after endDate (milliseconds). */
  bonusMs?: number | null;
  cancelAtPeriodEnd?: boolean | null;
  subscriptionId?: string | null;
  customerId?: string | null;
  stripeStatus?: string | null;
  invoices?: PremiumInvoiceLike[] | null;
}

export interface SubscriptionSource extends PremiumAccessUser {
  premium?: PremiumStateLike | null;
}

/** The subset of a `MoneroPayment` ticket the normalizer reads. */
export interface MoneroTicketLike {
  _id?: unknown;
  id?: string | null;
  plan?: string | null;
  usdAmount?: number | null;
  xmrAmount?: number | null;
  status?: string | null;
  createdAt?: Date | string | number | null;
  confirmedAt?: Date | string | number | null;
  txHash?: string | null;
}

export interface NormalizeSubscriptionOptions {
  /** Confirmed tickets are the evidence that a period was paid in XMR. */
  payments?: readonly MoneroTicketLike[];
  now?: number;
}

export interface NormalizedHistoryEntry {
  id: string;
  provider: "stripe" | "monero";
  /** ISO string. */
  date: string;
  /** Major units: Stripe cents/100, XMR as stored. */
  amount: number;
  currency: string;
  status: string;
  invoiceUrl?: string;
  receiptUrl?: string;
  txHash?: string;
  planLabel?: string;
}

export interface NormalizeHistoryInput {
  invoices?: readonly PremiumInvoiceLike[] | null;
  payments?: readonly MoneroTicketLike[] | null;
  /** Plan of the current subscription, used for invoice entries (they carry none). */
  fallbackPlan?: string | null;
  limit?: number;
}

const DEFAULT_HISTORY_LIMIT = 50;

function toIso(value: Date | string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isFinite(time) ? date.toISOString() : null;
}

function ticketId(ticket: MoneroTicketLike): string | null {
  if (typeof ticket.id === "string" && ticket.id) return ticket.id;
  const raw = ticket._id;
  if (typeof raw === "string" && raw) return raw;
  if (raw && typeof (raw as { toString?: unknown }).toString === "function") {
    const value = (raw as { toString(): string }).toString();
    return value && value !== "[object Object]" ? value : null;
  }
  return null;
}

/** Map a Monero ticket status onto the invoice status vocabulary. */
function ticketStatus(status: string | null | undefined): string {
  switch (status) {
    case "confirmed":
      return "paid";
    case "rejected":
      return "rejected";
    case "expired":
      return "expired";
    case "pending":
      return "pending";
    default:
      return status || "unknown";
  }
}

function hasXmrEvidence(
  premium: PremiumStateLike | null | undefined,
  payments: readonly MoneroTicketLike[],
): boolean {
  const invoiceIsXmr = (premium?.invoices ?? []).some(
    (invoice) =>
      typeof invoice?.currency === "string" &&
      invoice.currency.toLowerCase() === "xmr",
  );
  if (invoiceIsXmr) return true;
  return payments.some((payment) => payment.status === "confirmed");
}

/**
 * Live subscription state derived from the stored premium subdocument.
 *
 * `status` follows `isEffectivePremium` for the entitlement decision, but is
 * explicit about *why*: a paid period whose `endDate` has passed reads
 * "expired" even while a stale `isActive` flag or a leftover "premium" role
 * still says otherwise.
 */
export function normalizeSubscription(
  source: SubscriptionSource | null | undefined,
  options: NormalizeSubscriptionOptions = {},
): NormalizedSubscription {
  const now = options.now ?? Date.now();
  const payments = options.payments ?? [];
  const premium = source?.premium ?? null;
  const role = source?.role ?? null;

  // Staff (admin / moderator) always have Premium through their role. Any
  // leftover billing fields on the document (an old endDate or subscriptionId
  // from before the role, or a former subscription) must never show them as
  // "expired" or offer billing actions that do not apply.
  if (isStaffRole(role)) {
    return {
      provider: "staff",
      status: "active",
      plan: null,
      planLabel: null,
      priceUsd: null,
      startedAt: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      canCancel: false,
      canReactivate: false,
    };
  }

  const plan = isPremiumPlanId(premium?.plan) ? premium?.plan : null;
  const subscriptionId =
    typeof premium?.subscriptionId === "string" && premium.subscriptionId
      ? premium.subscriptionId
      : null;
  const { present: endPresent, time: endTime } = premiumEffectiveEnd(premium);
  const endDateIso =
    endPresent && endTime !== null
      ? new Date(endTime).toISOString()
      : toIso(premium?.endDate);
  const startDateIso = toIso(premium?.startDate);

  const isActiveFlag = premium?.isActive === true;
  const cancelAtPeriodEnd = premium?.cancelAtPeriodEnd === true;

  // Provider: real billing wins, then Monero evidence. (Staff returned above.)
  let provider: SubscriptionProvider = null;
  if (subscriptionId) {
    provider = "stripe";
  } else if (plan && hasXmrEvidence(premium, payments)) {
    provider = "monero";
  }
  // Anything else (a manual DB grant with no Stripe id and no XMR invoice)
  // keeps `provider: null`: there is no provider to call and inventing one
  // would be a lie. The status below still reflects the running period.

  // Status: expiry always wins over a stale flag.
  let status: SubscriptionStatus = "none";
  const expired = endPresent && (endTime === null || endTime <= now);
  const periodRunning = !endPresent || (endTime !== null && endTime > now);

  if (expired) {
    status = "expired";
  } else if (cancelAtPeriodEnd && isActiveFlag && periodRunning) {
    status = "cancelling";
  } else if (isActiveFlag && periodRunning) {
    status = "active";
  } else if (plan && endPresent && periodRunning) {
    // A future endDate is a real paid period even if isActive was left false.
    status = "active";
  } else if (isEffectivePremium(source, now)) {
    // Legacy role grant with no paid period on record.
    status = "active";
  }

  const planId = plan ?? null;

  return {
    provider,
    status,
    plan: planId,
    planLabel: planLabel(planId),
    priceUsd: planPriceUsd(planId),
    startedAt: startDateIso,
    currentPeriodEnd: endDateIso,
    cancelAtPeriodEnd,
    canCancel:
      provider === "stripe" && !!subscriptionId && status === "active",
    canReactivate:
      provider === "stripe" &&
      !!subscriptionId &&
      status === "cancelling",
  };
}

/**
 * Merge Stripe invoices and Monero tickets into one newest-first history.
 *
 * Dedupe: the Monero confirmation route also appends an invoice entry with the
 * id `xmr_<ticketId>`; the ticket and that invoice describe the same payment,
 * so they collapse into a single entry.
 */
export function normalizeHistory(
  input: NormalizeHistoryInput,
): NormalizedHistoryEntry[] {
  const limit =
    typeof input.limit === "number" && input.limit > 0
      ? Math.floor(input.limit)
      : DEFAULT_HISTORY_LIMIT;
  const fallbackLabel = planLabel(input.fallbackPlan ?? null);
  const byId = new Map<string, NormalizedHistoryEntry>();

  for (const invoice of input.invoices ?? []) {
    if (!invoice || typeof invoice.id !== "string" || !invoice.id) continue;
    const rawAmount = Number(invoice.amount);
    if (!Number.isFinite(rawAmount)) continue;

    const currency = (invoice.currency || "usd").toLowerCase();
    const isXmr = currency === "xmr";
    const amount = isXmr ? rawAmount : rawAmount / 100;

    byId.set(invoice.id, {
      id: invoice.id,
      provider: isXmr ? "monero" : "stripe",
      date: toIso(invoice.created) ?? new Date(0).toISOString(),
      amount,
      currency,
      status: invoice.status || "unknown",
      ...(invoice.invoiceUrl ? { invoiceUrl: invoice.invoiceUrl } : {}),
      ...(invoice.receiptUrl ? { receiptUrl: invoice.receiptUrl } : {}),
      ...(fallbackLabel ? { planLabel: fallbackLabel } : {}),
    });
  }

  for (const payment of input.payments ?? []) {
    const id = ticketId(payment);
    if (!id) continue;
    const amount = Number(payment.xmrAmount);
    if (!Number.isFinite(amount)) continue;
    const entryId = `xmr_${id}`;
    const label = planLabel(payment.plan ?? null);
    const existing = byId.get(entryId);

    byId.set(entryId, {
      id: entryId,
      provider: "monero",
      date:
        toIso(payment.confirmedAt) ??
        toIso(payment.createdAt) ??
        existing?.date ??
        new Date(0).toISOString(),
      amount,
      currency: "xmr",
      status: ticketStatus(payment.status),
      ...(payment.txHash ? { txHash: payment.txHash } : {}),
      ...(label ? { planLabel: label } : existing?.planLabel
        ? { planLabel: existing.planLabel }
        : {}),
    });
  }

  return [...byId.values()]
    .sort((a, b) => {
      const at = new Date(a.date).getTime();
      const bt = new Date(b.date).getTime();
      return bt - at;
    })
    .slice(0, limit);
}

/**
 * Display string for a history amount.
 *
 * XMR keeps the full six decimals the payment UI uses; fiat (Stripe) values
 * are already in major units after normalization, so they are never divided
 * again.
 */
export function formatHistoryAmount(
  entry: Pick<NormalizedHistoryEntry, "amount" | "currency">,
): string {
  if (entry.currency.toLowerCase() === "xmr") {
    return `${entry.amount.toFixed(6)} XMR`;
  }
  const currency = entry.currency.toUpperCase();
  try {
    // Intl uses U+00A0 in some outputs (e.g. an unknown code: "ZZZ 12.50");
    // normalise it so logs, copy-paste and tests see a plain space.
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    })
      .format(entry.amount)
      .replace(/\u00a0/g, " ");
  } catch {
    return `${entry.amount.toFixed(2)} ${currency}`;
  }
}
