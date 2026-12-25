import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getStripe, PREMIUM_PLANS, isStripeDemoMode, expectedAmountCents } from '@/lib/stripe';
import dbConnect from '@/lib/db/mongodb';
import User from '@/models/User';
import { recordPaidPremiumGift } from '@/lib/premium-gift-server';
import { paidPlanLabel } from '@/lib/premium-gifts';
import { isEffectivePremium } from '@/lib/premium-access';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function POST(req: NextRequest) {
  try {
    // Authentifizierung prüfen
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    // Request-Body parsen (malformed JSON is a client error, not a 500)
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const plan = typeof body?.plan === 'string' ? body.plan : 'monthly';

    // Validate plan against the server-side catalog before any DB write.
    if (!plan || !PREMIUM_PLANS[plan as keyof typeof PREMIUM_PLANS]) {
      return NextResponse.json(
        { error: "Unknown plan" },
        { status: 400 },
      );
    }

    // Stripe-Client initialisieren
    const stripe = getStripe();
    const isDemo = isStripeDemoMode();

    if (isDemo && process.env.NODE_ENV === "production") {
      console.error(
        "[stripe] refusing to run in demo mode in production: STRIPE_SECRET_KEY starts with sk_test_.",
      );
      return NextResponse.json(
        { error: "Stripe is not configured for production payments" },
        { status: 503 },
      );
    }

    // Verbindung zur Datenbank herstellen
    await dbConnect();

    // Benutzer aus der Datenbank abrufen
    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Optional paid gift: buy a Premium plan for another user's account.
    const giftTo =
      typeof body?.giftTo === "string" ? body.giftTo.trim().slice(0, 50) : "";

    // Banned accounts must not start (or complete) a purchase: paying does not
    // lift a ban, so refuse up front instead of taking money we will not honour.
    if (user.role === 'banned') {
      return NextResponse.json(
        { error: 'Account is banned and cannot purchase premium' },
        { status: 403 },
      );
    }

    let giftRecipient: { _id: any; username: string; role?: string } | null = null;
    if (giftTo) {
      const recipient = await User.findOne({
        username: new RegExp(`^${escapeRegex(giftTo)}$`, "i"),
      })
        .select("_id username role")
        .lean();
      if (!recipient) {
        return NextResponse.json(
          { error: "Recipient account not found" },
          { status: 404 },
        );
      }
      if (String(recipient._id) === String(user._id)) {
        return NextResponse.json(
          { error: "You cannot gift Premium to yourself — use the regular plans." },
          { status: 400 },
        );
      }
      if (recipient.role === "banned") {
        return NextResponse.json(
          { error: "That account cannot receive Premium gifts" },
          { status: 403 },
        );
      }
      giftRecipient = recipient as unknown as { _id: any; username: string; role?: string };
    }

    // Prüfen, ob der Benutzer bereits wirksames Premium hat (Staff-Rolle,
    // laufende Stripe/Monero/Points/Gift-Laufzeit). Ein abgelaufener Altvertrag
    // mit gesetztem subscriptionId darf eine Neuanmeldung nicht blockieren.
    // (A paid gift does not conflict with the giver's own subscription.)
    if (!giftRecipient && isEffectivePremium(user as any)) {
      return NextResponse.json(
        { error: 'User already has active premium access' },
        { status: 400 }
      );
    }

    // Ohne konfigurierte Preis-ID kann keine Session erstellt werden
    // (gift checkouts use a one-time price_data line item instead).
    const priceId = PREMIUM_PLANS[plan as keyof typeof PREMIUM_PLANS]?.id;
    if (!isDemo && !giftRecipient && !priceId) {
      console.error(
        `[stripe] no price id configured for plan "${plan}" (STRIPE_${plan.toUpperCase()}_PLAN_ID); cannot create checkout session`,
      );
      return NextResponse.json(
        { error: 'This plan is not available right now' },
        { status: 503 },
      );
    }

    const publicUrl = process.env.PUBLIC_URL || 'http://localhost:3000';

    // Demo-Modus: Simuliert Checkout ohne echte Stripe-API
    if (isDemo) {
      // In production we already returned 503 above, so this branch only
      // runs in development/test environments.
      console.log(`[DEMO] Simulating checkout for user ${user.id}, plan: ${plan}${giftRecipient ? `, gift for ${giftRecipient.username}` : ""}`);

      if (giftRecipient) {
        const amount = expectedAmountCents(plan);
        const paymentRef = `demo_gift_${crypto.randomUUID()}`;
        const giftResult = await recordPaidPremiumGift({
          source: "stripe",
          giverId: user.id,
          recipientId: String(giftRecipient._id),
          plan,
          paymentRef,
          amountUsd: amount !== null ? amount / 100 : null,
          currency: "usd",
        });
        if (!giftResult.ok) {
          return NextResponse.json(
            { error: "Could not activate the gift for this recipient" },
            { status: 400 },
          );
        }
        return NextResponse.json({
          sessionId: paymentRef,
          url: `${publicUrl}/premium/success?gift=1&recipient=${encodeURIComponent(giftRecipient.username)}&session_id=${paymentRef}`,
          demo: true,
          gift: true,
          recipient: giftRecipient.username,
        });
      }

      // Simuliere Premium-Aktivierung direkt


      // Simuliere Premium-Aktivierung direkt
      const now = new Date();
      let endDate: Date | undefined;
      switch (plan) {
        case 'quarterly':
          endDate = new Date(now.getFullYear(), now.getMonth() + 3, now.getDate());
          break;
        case 'halfyearly':
          endDate = new Date(now.getFullYear(), now.getMonth() + 6, now.getDate());
          break;
        case 'yearly':
          endDate = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate());
          break;
        default: // monthly
          endDate = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate());
      }

      user.premium = {
        ...user.premium,
        isActive: true,
        subscriptionId: `sub_demo_${Date.now()}`,
        customerId: user.premium?.customerId || `cus_demo_${Date.now()}`,
        plan: plan as any,
        startDate: now,
        endDate,
        cancelAtPeriodEnd: false,
        invoices: user.premium?.invoices || []
      };

      await user.save();

      // Erfolgs-URL direkt zurückgeben (überspringt Stripe-Checkout)
      const successUrl = `${publicUrl}/premium/success?session_id=demo_${Date.now()}`;
      return NextResponse.json({
        sessionId: `demo_${Date.now()}`,
        url: successUrl,
        demo: true
      });
    }

    // Paid gift: one-time payment session that credits the recipient on webhook.
    if (giftRecipient) {
      const amount = expectedAmountCents(plan);
      if (amount === null) {
        return NextResponse.json(
          { error: "This plan is not available right now" },
          { status: 503 },
        );
      }
      const giftSession = await stripe.checkout.sessions.create({
        mode: "payment",
        // Card only keeps gift payments synchronous (settled in the same
        // checkout.session.completed event). The storefront prices are USD.
        payment_method_types: ["card"],
        client_reference_id: user.id,
        ...(user.email ? { customer_email: user.email } : {}),
        line_items: [
          {
            price_data: {
              currency: "usd",
              unit_amount: amount,
              product_data: {
                name: `f0ck.org Premium Gift — ${paidPlanLabel(plan)}`,
              },
            },
            quantity: 1,
          },
        ],
        metadata: {
          userId: user.id,
          plan,
          giftType: "premium-gift",
          recipientId: String(giftRecipient._id),
          giftTo: giftRecipient.username,
        },
        payment_intent_data: {
          metadata: {
            userId: user.id,
            plan,
            giftType: "premium-gift",
            recipientId: String(giftRecipient._id),
          },
        },
        success_url: `${publicUrl}/premium/success?gift=1&recipient=${encodeURIComponent(giftRecipient.username)}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${publicUrl}/user/${encodeURIComponent(giftRecipient.username)}`,
      } as any);
      return NextResponse.json({
        sessionId: giftSession.id,
        url: giftSession.url,
        gift: true,
        recipient: giftRecipient.username,
      });
    }

    // Stripe-Kunde erstellen oder abrufen
    let customerId = user.premium?.customerId;

    if (!customerId) {
      // Neuen Stripe-Kunden erstellen
      const customer = await stripe.customers.create({
        email: user.email,
        name: user.username,
        metadata: {
          userId: user.id
        }
      });

      customerId = customer.id;

      // Kunden-ID in der Datenbank speichern
      user.premium = {
        ...user.premium,
        customerId
      };

      await user.save();
    }

    // Checkout-Session erstellen
    const session_data: any = {
      customer: customerId,
      payment_method_types: ['card'],
      client_reference_id: user.id,
      success_url: `${publicUrl}/premium/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${publicUrl}/premium`,
      metadata: {
        userId: user.id,
        plan
      },
      subscription_data: {
        metadata: {
          userId: user.id,
          plan
        }
      }
    };

    // Unterschiedliche Konfiguration für Abonnement
    session_data.mode = 'subscription';
    session_data.line_items = [
      {
        price: priceId,
        quantity: 1
      }
    ];

    const checkoutSession = await stripe.checkout.sessions.create(session_data);

    return NextResponse.json({ sessionId: checkoutSession.id, url: checkoutSession.url });
  } catch (error) {
    console.error('Error creating checkout session:', error);
    return NextResponse.json(
      { error: 'Failed to create checkout session' },
      { status: 500 }
    );
  }
}
