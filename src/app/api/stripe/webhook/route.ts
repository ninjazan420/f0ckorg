import { NextRequest, NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import {
  expectedAmountCents,
  getStripe,
  isStalePremiumEvent,
  planForPriceId,
  PREMIUM_PLANS,
} from "@/lib/stripe";
import Stripe from "stripe";
import { revalidatePath } from "next/cache";
import { recordPaidPremiumGift } from "@/lib/premium-gift-server";
import {
  premiumBonusMs,
  premiumEffectiveEnd,
} from "@/lib/premium-entitlement";

/**
 * Premium subdocument as stored in Mongo. We write it through the raw
 * collection (see `persistPremiumState`) because the webhook keeps a few
 * bookkeeping keys on it — `lastEventId`, `lastEventAt`, `stripeStatus`,
 * `pending*` — so replays and out-of-order deliveries can be detected. Those
 * keys live in the document without requiring a schema migration.
 */
type PremiumState = Record<string, any>;

type LeanUser = {
  _id: any;
  role?: string;
  premium?: PremiumState | null;
};

/** Roles that must never be downgraded/upgraded by billing events. */
const PROTECTED_ROLES = ["admin", "moderator"];

const BANNED_ROLE = "banned";

const isBanned = (user: LeanUser) => user.role === BANNED_ROLE;

const isProtectedRole = (user: LeanUser) =>
  PROTECTED_ROLES.includes(user.role || "");

/** Convert a Stripe unix timestamp (seconds) into a valid Date, or undefined. */
function toDate(value: unknown): Date | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return new Date(value * 1000);
}

function subscriptionPeriod(subscription: Stripe.Subscription): {
  start?: Date;
  end?: Date;
} {
  const raw = subscription as any;
  const item = raw?.items?.data?.[0];
  // API versions before 2025 expose the period on the subscription, newer ones
  // on the item. Accept both so an API upgrade cannot silently wipe the dates.
  return {
    start: toDate(raw?.current_period_start) ?? toDate(item?.current_period_start),
    end: toDate(raw?.current_period_end) ?? toDate(item?.current_period_end),
  };
}

function customerIdOf(source: any): string | undefined {
  const customer = source?.customer;
  if (!customer) return undefined;
  return typeof customer === "string" ? customer : customer.id;
}

function subscriptionIdOf(source: any): string | undefined {
  const raw = source?.subscription;
  if (!raw) return undefined;
  return typeof raw === "string" ? raw : raw.id;
}

function eventTime(event: Stripe.Event): number {
  return typeof event.created === "number" ? event.created * 1000 : Date.now();
}

/**
 * Stripe does not guarantee delivery order. Every lifecycle event carries a
 * `created` timestamp, so anything older than the newest applied event is a
 * late arrival and must not mutate the subscription state.
 */
function isStaleEvent(premium: PremiumState | null | undefined, event: Stripe.Event) {
  return isStalePremiumEvent(premium?.lastEventAt, eventTime(event));
}

type PriceVerification =
  | { ok: true; plan: string }
  | { ok: false; reason: string; plan: string | null };

/**
 * Fail closed: only subscriptions whose price id and charged amount match a
 * plan in PREMIUM_PLANS may unlock premium.
 */
function verifySubscriptionPricing(
  subscription: Stripe.Subscription,
  hintedPlan: string | undefined,
  context: string,
): PriceVerification {
  const item = (subscription as any)?.items?.data?.[0];
  const price = item?.price;
  const priceId: string | undefined =
    typeof price === "string" ? price : price?.id;
  const unitAmount: number | null =
    typeof price === "object" && price && typeof price.unit_amount === "number"
      ? price.unit_amount
      : null;
  const currency: string | undefined =
    typeof price === "object" && price ? price.currency : undefined;

  const knownPlan = planForPriceId(priceId);
  const hinted =
    hintedPlan && PREMIUM_PLANS[hintedPlan as keyof typeof PREMIUM_PLANS]
      ? hintedPlan
      : undefined;
  const plan = knownPlan || hinted || null;

  if (!plan) {
    console.error(
      `[stripe] ${context}: subscription ${subscription.id} cannot be mapped to a known plan (price=${priceId ?? "unknown"}). Not activating.`,
    );
    return { ok: false, reason: "unknown_plan", plan: null };
  }

  if (knownPlan && hinted && knownPlan !== hinted) {
    console.warn(
      `[stripe] ${context}: metadata plan "${hinted}" disagrees with price-mapped plan "${knownPlan}" for subscription ${subscription.id}; trusting the paid price`,
    );
  }

  const expected = expectedAmountCents(plan);
  if (expected === null) {
    console.error(
      `[stripe] ${context}: plan "${plan}" has no readable price; cannot verify subscription ${subscription.id}. Not activating.`,
    );
    return { ok: false, reason: "plan_price_unreadable", plan };
  }

  if (unitAmount === null) {
    console.error(
      `[stripe] ${context}: subscription ${subscription.id} has no unit_amount (price=${priceId ?? "unknown"}). Not activating.`,
    );
    return { ok: false, reason: "missing_unit_amount", plan };
  }

  if (unitAmount !== expected) {
    console.error(
      `[stripe] ${context}: PRICE MISMATCH for subscription ${subscription.id} — plan "${plan}" expects ${expected} (minor units) but Stripe charges ${unitAmount}. Not activating.`,
    );
    return {
      ok: false,
      reason: `amount_mismatch (expected ${expected}, got ${unitAmount})`,
      plan,
    };
  }

  if (currency) {
    const normalizedCurrency = currency.toLowerCase();
    if (normalizedCurrency !== "usd" && normalizedCurrency !== "eur") {
      console.error(
        `[stripe] ${context}: unsupported currency ${currency.toUpperCase()} for subscription ${subscription.id} (expected USD or EUR). Not activating.`,
      );
      return {
        ok: false,
        reason: `unsupported_currency (${currency})`,
        plan,
      };
    }
  }

  return { ok: true, plan };
}

/**
 * Persist the premium subdocument (and the role when it changes) through the
 * raw collection. This bypasses Mongoose casting so bookkeeping keys that are
 * intentionally not part of the schema survive, while still writing a normal
 * document of the same shape.
 */
async function persistPremiumState(
  user: LeanUser,
  premium: PremiumState,
  role?: string,
): Promise<void> {
  const update: Record<string, any> = { premium, updatedAt: new Date() };
  if (role && role !== user.role) update.role = role;

  await User.collection.updateOne({ _id: user._id }, { $set: update });
  revalidatePath("/account");
}

type PendingOptions = {
  event: Stripe.Event;
  reason: string;
  stripeStatus: string;
  plan?: string | null;
  subscriptionId?: string;
  sessionId?: string;
};

/**
 * Record that a payment/subscription event arrived but must not unlock
 * premium (unsettled checkout, price mismatch, banned account, replay after a
 * newer event). Never touches the role, and never revokes access that was
 * already granted — only bans force premium off.
 */
async function recordPendingPayment(
  user: LeanUser,
  options: PendingOptions,
): Promise<void> {
  const previous = user.premium || {};
  // Late/duplicate events may be recorded for audit, but they must never
  // move the applied-event bookmark backwards (a newer event already won).
  const incomingAt = eventTime(options.event);
  const previousAt = previous.lastEventAt
    ? new Date(previous.lastEventAt).getTime()
    : 0;
  const isOlderEvent = previousAt > 0 && incomingAt < previousAt;
  const premium: PremiumState = {
    ...previous,
    isActive: isBanned(user) ? false : !!previous.isActive,
    stripeStatus: options.stripeStatus,
    lastEventId: isOlderEvent ? previous.lastEventId : options.event.id,
    lastEventType: isOlderEvent ? previous.lastEventType : options.event.type,
    lastEventAt: isOlderEvent
      ? previous.lastEventAt
      : new Date(incomingAt),
    pendingReason: options.reason,
    pendingSince: new Date(),
  };

  if (options.plan) premium.pendingPlan = options.plan;
  if (options.subscriptionId) premium.pendingSubscriptionId = options.subscriptionId;
  if (options.sessionId) premium.pendingSessionId = options.sessionId;

  if (isBanned(user)) {
    console.error(
      `[stripe] recorded billing event for BANNED user ${String(user._id)} (${options.reason}); premium stays inactive and role is unchanged`,
    );
  }

  await persistPremiumState(user, premium);
}

// Resolve a user for a given Stripe subscription, falling back to customer id
// and subscription metadata so activation never silently no-ops.
async function findUserForSubscription(
  subscription: Stripe.Subscription,
): Promise<LeanUser | null> {
  const user = await User.findOne({
    "premium.subscriptionId": subscription.id,
  }).lean();
  if (user) return user as unknown as LeanUser;

  const customerId = customerIdOf(subscription);
  if (customerId) {
    const byCustomer = await User.findOne({
      "premium.customerId": customerId,
    }).lean();
    if (byCustomer) return byCustomer as unknown as LeanUser;
  }

  const metaUserId = subscription.metadata?.userId;
  if (metaUserId && /^[a-f\d]{24}$/i.test(metaUserId)) {
    const byMeta = await User.findById(metaUserId).lean();
    if (byMeta) return byMeta as unknown as LeanUser;
  }

  return null;
}

/**
 * Grant premium. Refuses to touch banned accounts: the payment is recorded in
 * the pending fields, the role stays "banned" and no perks are unlocked.
 */
async function activatePremium(
  user: LeanUser,
  subscription: Stripe.Subscription,
  plan: string,
  options: { event: Stripe.Event; customerId?: string },
): Promise<void> {
  const previous = user.premium || {};
  const period = subscriptionPeriod(subscription);
  const banned = isBanned(user);
  const customerId = options.customerId || customerIdOf(subscription) || previous.customerId;

  // Keep stacked gift/points time (bonusMs) across renewals while the
  // previous effective period has not fully lapsed; a later fresh
  // subscription starts clean instead of reviving an expired bonus.
  const previousBonus = premiumBonusMs(previous.bonusMs);
  const previousEffective = premiumEffectiveEnd(previous);
  const carryBonus =
    previousBonus > 0 &&
    previousEffective.present &&
    previousEffective.time !== null &&
    previousEffective.time > eventTime(options.event);

  const premium: PremiumState = {
    // Seed schema defaults explicitly: this write bypasses Mongoose casting.
    hideAds: previous.hideAds ?? false,
    maxGifSize: previous.maxGifSize ?? false,
    keepOriginalVideoQuality: previous.keepOriginalVideoQuality ?? false,
    tier: previous.tier || "basic",
    ...previous,
    bonusMs: carryBonus ? previousBonus : 0,
    isActive: !banned,
    customerId,
    plan,
    startDate: period.start || previous.startDate,
    endDate: period.end || previous.endDate,
    cancelAtPeriodEnd: !!subscription.cancel_at_period_end,
    invoices: previous.invoices || [],
    stripeStatus: subscription.status,
    lastEventId: options.event.id,
    lastEventType: options.event.type,
    lastEventAt: new Date(eventTime(options.event)),
  };

  if (banned) {
    premium.pendingPlan = plan;
    premium.pendingSubscriptionId = subscription.id;
    premium.pendingReason = "account_banned";
    premium.pendingSince = new Date();
    console.error(
      `[stripe] BANNED user ${String(user._id)} has a paying subscription ${subscription.id}; payment recorded, premium NOT granted, role left as "banned"`,
    );
    // Deliberately keep the previous subscriptionId (spread above) so a later
    // revoke for the real subscription still resolves, but never point at the
    // new one.
    if (!previous.subscriptionId) delete premium.subscriptionId;
  } else {
    premium.subscriptionId = subscription.id;
    delete premium.pendingPlan;
    delete premium.pendingSubscriptionId;
    delete premium.pendingSessionId;
    delete premium.pendingReason;
    delete premium.pendingSince;
  }

  const role = !banned && !isProtectedRole(user) ? "premium" : user.role;

  await persistPremiumState(user, premium, role);
}

/** Revoke premium. Only ever downgrades the plain "premium" role. */
async function revokePremium(
  user: LeanUser,
  subscription: Stripe.Subscription,
  event: Stripe.Event,
  reason: string,
): Promise<void> {
  const previous = user.premium || {};
  const bonus = premiumBonusMs(previous.bonusMs);
  let preservedEnd: Date | null = null;
  if (bonus > 0) {
    const baseRaw = previous.endDate
      ? new Date(previous.endDate).getTime()
      : Number.NaN;
    const baseMs =
      Number.isFinite(baseRaw) && baseRaw > 0 ? baseRaw : eventTime(event);
    preservedEnd = new Date(baseMs + bonus);
  }
  const hasStackedAccess = Boolean(
    preservedEnd && preservedEnd.getTime() > Date.now(),
  );

  const premium: PremiumState = {
    ...previous,
    isActive: hasStackedAccess,
    cancelAtPeriodEnd: true,
    stripeStatus: subscription?.status || "canceled",
    revocationReason: reason,
    bonusMs: 0,
    lastEventId: event.id,
    lastEventType: event.type,
    lastEventAt: new Date(eventTime(event)),
  };

  delete premium.subscriptionId;
  delete premium.plan;
  if (hasStackedAccess && preservedEnd) {
    // The subscription itself ended, but prepaid gift/points days stacked on
    // top remain valid as a non-renewing account credit.
    premium.endDate = preservedEnd;
  } else {
    delete premium.startDate;
    delete premium.endDate;
  }

  const role =
    user.role === "premium" && !hasStackedAccess ? "user" : user.role;

  await persistPremiumState(user, premium, role);
}

/** Guard: only the subscription we currently track may change account state. */
function isCurrentSubscription(
  user: LeanUser,
  subscription: Stripe.Subscription,
): boolean {
  const current = user.premium?.subscriptionId;
  if (!current) return false;
  return current === subscription.id;
}

function logSuperseded(
  event: Stripe.Event,
  subscription: Stripe.Subscription,
  user: LeanUser,
): void {
  console.warn(
    `[stripe] ignoring ${event.type} for subscription ${subscription.id}: it is not the user's current subscription (${user.premium?.subscriptionId || "none"})`,
  );
}

export async function POST(req: NextRequest) {
  const stripe = getStripe();
  const signature = req.headers.get("stripe-signature");
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!webhookSecret) {
    console.error("[stripe] STRIPE_WEBHOOK_SECRET is not configured");
    return NextResponse.json(
      { error: "Webhook not configured" },
      { status: 500 },
    );
  }
  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  const rawBody = await req.text();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    console.error("[stripe] webhook signature verification failed:", err);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    await dbConnect();

    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;

        // One-time paid Premium gifts (for another user's account).
        if (session.metadata?.giftType === "premium-gift") {
          if (session.mode !== "payment") {
            console.warn(
              `[stripe] ignoring gift checkout ${session.id} with mode "${session.mode}" (payment flow only)`,
            );
            return NextResponse.json({ received: true });
          }
          const giverId = session.metadata?.userId || session.client_reference_id;
          const recipientId = session.metadata?.recipientId;
          const giftPlan = session.metadata?.plan;
          if (
            !giverId ||
            !recipientId ||
            !giftPlan ||
            !/^[a-f\d]{24}$/i.test(recipientId) ||
            !/^[a-f\d]{24}$/i.test(giverId) ||
            !PREMIUM_PLANS[giftPlan as keyof typeof PREMIUM_PLANS]
          ) {
            console.error(
              `[stripe] gift checkout ${session.id} has incomplete/malformed metadata (giver=${giverId ?? "none"}, recipient=${recipientId ?? "none"}, plan=${giftPlan ?? "none"})`,
            );
            return NextResponse.json({ received: true });
          }
          const settled =
            session.payment_status === "paid" ||
            session.payment_status === "no_payment_required";
          if (!settled) {
            console.warn(
              `[stripe] gift checkout ${session.id} is not settled (payment_status=${session.payment_status}); not activating`,
            );
            return NextResponse.json({ received: true });
          }
          const expected = expectedAmountCents(giftPlan);
          const paid =
            typeof session.amount_total === "number"
              ? session.amount_total
              : null;
          if (expected === null || paid !== expected) {
            console.error(
              `[stripe] GIFT PRICE MISMATCH for gift checkout ${session.id}: plan "${giftPlan}" expects ${expected} (minor units) but Stripe charged ${paid}. Not activating.`,
            );
            return NextResponse.json({ received: true });
          }
          const sessionCurrency = (session.currency || "").toLowerCase();
          if (sessionCurrency !== "usd" && sessionCurrency !== "eur") {
            console.error(
              `[stripe] gift checkout ${session.id} has unsupported currency "${session.currency || "none"}" (expected USD or EUR). Not activating.`,
            );
            return NextResponse.json({ received: true });
          }
          const giftResult = await recordPaidPremiumGift({
            source: "stripe",
            giverId,
            recipientId,
            plan: giftPlan,
            paymentRef: session.id,
            amountUsd: expected / 100,
            currency: sessionCurrency,
          });
          if (!giftResult.ok) {
            console.error(
              `[stripe] paid gift checkout ${session.id} paid but not credited: ${giftResult.reason}`,
            );
            // Transient / DB errors must make Stripe retry the webhook;
            // terminal recipient problems are settled as received.
            if (giftResult.reason === "error") {
              return NextResponse.json(
                { error: "Gift activation failed" },
                { status: 500 },
              );
            }
          }
          return NextResponse.json({ received: true });
        }

        const userId = session.metadata?.userId || session.client_reference_id || undefined;
        const hintedPlan = session.metadata?.plan;

        if (!userId) {
          console.warn("[stripe] checkout.session.completed missing userId metadata", session.id);
          return NextResponse.json({ received: true });
        }
        if (session.mode !== "subscription") {
          console.warn(
            `[stripe] ignoring checkout session ${session.id} with mode "${session.mode}" (subscription flow only)`,
          );
          return NextResponse.json({ received: true });
        }
        if (hintedPlan && !PREMIUM_PLANS[hintedPlan as keyof typeof PREMIUM_PLANS]) {
          console.warn(
            `[stripe] checkout.session.completed has unknown plan "${hintedPlan}" (${session.id}); falling back to the paid price`,
          );
        }

        const user = (await User.findById(userId).lean()) as unknown as LeanUser | null;
        if (!user) {
          console.warn("[stripe] user not found for checkout", userId);
          return NextResponse.json({ received: true });
        }

        // Idempotency: a replayed event must not re-run activation.
        if (user.premium?.lastEventId === event.id) {
          return NextResponse.json({ received: true });
        }

        // Money must actually have moved. `no_payment_required` covers
        // 100%-discount / fully-comped checkouts.
        const paymentSettled =
          session.payment_status === "paid" ||
          session.payment_status === "no_payment_required";

        if (!paymentSettled) {
          console.warn(
            `[stripe] checkout ${session.id} for user ${userId} is not settled (payment_status=${session.payment_status}); recording pending state only`,
          );
          await recordPendingPayment(user, {
            event,
            reason: "payment_not_settled",
            stripeStatus: session.payment_status || "unpaid",
            plan: hintedPlan,
            sessionId: session.id,
            subscriptionId: subscriptionIdOf(session),
          });
          return NextResponse.json({ received: true });
        }

        // Resolve subscription id (may be absent on first event in some flows).
        let subscriptionId = subscriptionIdOf(session);
        if (!subscriptionId) {
          const customerId = customerIdOf(session);
          if (customerId) {
            const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 5 });
            const latest = subs.data.find((s) => s.status === "active" || s.status === "trialing") || subs.data[0];
            if (latest) subscriptionId = latest.id;
          }
        }

        if (!subscriptionId) {
          console.warn("[stripe] no subscription found for checkout session", session.id);
          return NextResponse.json({ received: true });
        }

        const subscription = (await stripe.subscriptions.retrieve(subscriptionId)) as Stripe.Subscription;

        if (isStaleEvent(user.premium, event)) {
          console.warn(
            `[stripe] checkout ${session.id} arrived after a newer billing event; recording it without touching activation`,
          );
          await recordPendingPayment(user, {
            event,
            reason: "stale_event",
            stripeStatus: subscription.status,
            plan: hintedPlan,
            sessionId: session.id,
            subscriptionId,
          });
          return NextResponse.json({ received: true });
        }

        if (subscription.status !== "active" && subscription.status !== "trialing") {
          console.warn(
            `[stripe] checkout ${session.id} subscription ${subscription.id} is "${subscription.status}"; recording pending state only`,
          );
          await recordPendingPayment(user, {
            event,
            reason: `subscription_${subscription.status}`,
            stripeStatus: subscription.status,
            plan: hintedPlan,
            sessionId: session.id,
            subscriptionId,
          });
          return NextResponse.json({ received: true });
        }

        const verification = verifySubscriptionPricing(
          subscription,
          hintedPlan,
          "checkout.session.completed",
        );
        if (!verification.ok) {
          await recordPendingPayment(user, {
            event,
            reason: `verification_failed:${verification.reason}`,
            stripeStatus: subscription.status,
            plan: verification.plan || hintedPlan,
            sessionId: session.id,
            subscriptionId,
          });
          return NextResponse.json({ received: true });
        }

        await activatePremium(user, subscription, verification.plan, {
          event,
          customerId: customerIdOf(session),
        });
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription;
        const user = await findUserForSubscription(subscription);
        if (!user) break;

        if (user.premium?.lastEventId === event.id) {
          return NextResponse.json({ received: true });
        }
        if (isStaleEvent(user.premium, event)) {
          console.warn(
            `[stripe] ignoring stale ${event.type} for subscription ${subscription.id} (newer event already applied)`,
          );
          return NextResponse.json({ received: true });
        }

        const hintedPlan = subscription.metadata?.plan || user.premium?.plan;

        if (subscription.status === "active" || subscription.status === "trialing") {
          const verification = verifySubscriptionPricing(
            subscription,
            hintedPlan,
            event.type,
          );
          if (!verification.ok) {
            await recordPendingPayment(user, {
              event,
              reason: `verification_failed:${verification.reason}`,
              stripeStatus: subscription.status,
              plan: verification.plan || hintedPlan,
              subscriptionId: subscription.id,
            });
            break;
          }

          await activatePremium(user, subscription, verification.plan, {
            event,
            customerId: customerIdOf(subscription),
          });
          break;
        }

        if (
          subscription.status === "canceled" ||
          subscription.status === "unpaid" ||
          subscription.status === "incomplete_expired"
        ) {
          if (!isCurrentSubscription(user, subscription)) {
            logSuperseded(event, subscription, user);
            break;
          }
          await revokePremium(user, subscription, event, subscription.status);
          break;
        }

        // past_due and other transient states: keep access, only flag status,
        // and only when this is still the tracked subscription.
        if (isCurrentSubscription(user, subscription)) {
          const premium: PremiumState = {
            ...(user.premium || {}),
            stripeStatus: subscription.status,
            lastEventId: event.id,
            lastEventType: event.type,
            lastEventAt: new Date(eventTime(event)),
          };
          await persistPremiumState(user, premium);
        } else {
          logSuperseded(event, subscription, user);
        }
        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const user = await findUserForSubscription(subscription);
        if (!user) break;

        if (user.premium?.lastEventId === event.id) {
          return NextResponse.json({ received: true });
        }
        if (isStaleEvent(user.premium, event)) {
          console.warn(
            `[stripe] ignoring stale customer.subscription.deleted for ${subscription.id} (newer event already applied)`,
          );
          return NextResponse.json({ received: true });
        }

        // A delayed deletion for an old subscription must not revoke a newer
        // active one.
        if (!isCurrentSubscription(user, subscription)) {
          logSuperseded(event, subscription, user);
          break;
        }

        await revokePremium(user, subscription, event, "subscription_deleted");
        break;
      }

      // The live webhook endpoint subscribes to `invoice.paid`; older
      // configurations use `invoice.payment_succeeded`. Handle both.
      case "invoice.paid":
      case "invoice.payment_succeeded": {
        const invoice = event.data.object as Stripe.Invoice;
        const subId = subscriptionIdOf(invoice);
        let user = subId
          ? ((await User.findOne({ "premium.subscriptionId": subId }).lean()) as unknown as LeanUser | null)
          : null;

        const customerId = customerIdOf(invoice);
        if (!user && customerId) {
          user = (await User.findOne({
            "premium.customerId": customerId,
          }).lean()) as unknown as LeanUser | null;
        }

        if (!user || !invoice.id) {
          console.warn(
            `[stripe] ${event.type} ${invoice.id} could not be matched to a user`,
          );
          break;
        }

        const entry = {
          id: invoice.id,
          amount: invoice.amount_paid,
          currency: invoice.currency,
          status: invoice.status,
          created: toDate(invoice.created) || new Date(),
          invoiceUrl: invoice.invoice_pdf || undefined,
          receiptUrl: invoice.hosted_invoice_url || invoice.invoice_pdf || undefined,
        };

        // Upsert by invoice id: replays update the entry instead of appending.
        const invoices: any[] = Array.isArray(user.premium?.invoices)
          ? user.premium!.invoices.map((existing: any) => ({ ...existing }))
          : [];
        const index = invoices.findIndex((existing) => existing?.id === invoice.id);
        if (index >= 0) {
          invoices[index] = { ...invoices[index], ...entry };
        } else {
          invoices.push(entry);
        }

        const premium: PremiumState = {
          ...(user.premium || {}),
          invoices,
          lastInvoiceEventId: event.id,
          lastInvoiceEventAt: new Date(eventTime(event)),
        };

        // Renewal safety: Stripe renewals always send an invoice event, so
        // refresh the subscription's period/entitlement here as well. Without
        // this, an account could show "expired" at the old period end even
        // though Stripe renewed and charged the card.
        if (subId) {
          const currentSubId = user.premium?.subscriptionId;
          if (currentSubId && currentSubId !== subId) {
            console.warn(
              `[stripe] ${event.type} ${invoice.id} belongs to superseded subscription ${subId}; invoice recorded without touching entitlement`,
            );
          } else if (
            !isStaleEvent(user.premium, event) &&
            user.premium?.lastEventId !== event.id
          ) {
            let subscription: Stripe.Subscription;
            try {
              subscription = (await stripe.subscriptions.retrieve(
                subId,
              )) as Stripe.Subscription;
            } catch (lookupError) {
              // Record the invoice, then fail so Stripe retries the event.
              await persistPremiumState(user, premium);
              console.error(
                `[stripe] ${event.type} ${invoice.id}: could not retrieve subscription ${subId}; event will be retried:`,
                lookupError,
              );
              throw lookupError;
            }

            if (
              subscription.status === "active" ||
              subscription.status === "trialing"
            ) {
              const verification = verifySubscriptionPricing(
                subscription,
                user.premium?.plan || undefined,
                event.type,
              );
              if (verification.ok) {
                // Carry the updated invoice list into activatePremium's spread.
                user.premium = premium;
                await activatePremium(user, subscription, verification.plan, {
                  event,
                  customerId: customerIdOf(invoice),
                });
                break;
              }
              console.warn(
                `[stripe] ${event.type} ${invoice.id}: subscription ${subId} failed pricing verification (${verification.reason}); invoice recorded, entitlement not refreshed`,
              );
            }
          }
        }

        await persistPremiumState(user, premium);
        break;
      }

      default:
        break;
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("[stripe] webhook processing error:", error);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
