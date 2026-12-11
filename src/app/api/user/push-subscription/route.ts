import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { rateLimitLegacy } from "@/lib/rateLimit";
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
  extractEndpoint,
  sanitizePushSubscription,
  upsertPushSubscription,
} from "@/lib/pushSubscription";

/**
 * Web Push subscription management.
 *
 * POST   /api/user/push-subscription  { endpoint, keys: { p256dh, auth } }
 * DELETE /api/user/push-subscription  { endpoint }
 *
 * A subscription is always bound to the session user and validated against the
 * pure rules in `@/lib/pushSubscription` before it can be stored. The stored
 * `userAgent` comes from the request header, never from the body.
 */
export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Subscribing is rare (once per device); 20/min is generous but blocks
    // runaway clients from growing an unbounded subscription list.
    const limited = rateLimitLegacy(
      `push_subscribe_${session.user.id}`,
      20,
      60,
    );
    if (limited) return limited;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON in request" },
        { status: 400 },
      );
    }

    const raw =
      body && typeof body === "object" && "subscription" in body
        ? (body as Record<string, unknown>).subscription
        : body;

    const subscription = sanitizePushSubscription(
      raw,
      req.headers.get("user-agent") || "",
    );
    if (!subscription) {
      return NextResponse.json(
        { error: "Invalid push subscription" },
        { status: 400 },
      );
    }

    await dbConnect();

    // `pushSubscriptions` is `select: false` on the schema, so it must be
    // requested explicitly. `.lean()` keeps the entries plain objects.
    const user = await User.findById(session.user.id)
      .select("pushSubscriptions")
      .lean<{ pushSubscriptions?: unknown } | null>();
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const next = upsertPushSubscription(
      user.pushSubscriptions as Parameters<typeof upsertPushSubscription>[0],
      subscription,
      MAX_PUSH_SUBSCRIPTIONS_PER_USER,
    );

    await User.updateOne(
      { _id: session.user.id },
      { $set: { pushSubscriptions: next } },
    );

    return NextResponse.json({
      success: true,
      subscriptionCount: next.length,
      maxDevices: MAX_PUSH_SUBSCRIPTIONS_PER_USER,
    });
  } catch (error) {
    console.error("Error in POST /api/user/push-subscription:", error);
    return NextResponse.json(
      { error: "An error occurred while saving the subscription" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const limited = rateLimitLegacy(
      `push_unsubscribe_${session.user.id}`,
      20,
      60,
    );
    if (limited) return limited;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON in request" },
        { status: 400 },
      );
    }

    const endpoint = extractEndpoint(body);
    if (!endpoint) {
      return NextResponse.json(
        { error: "A valid endpoint is required" },
        { status: 400 },
      );
    }

    await dbConnect();

    const result = await User.updateOne(
      { _id: session.user.id },
      { $pull: { pushSubscriptions: { endpoint } } },
    );

    return NextResponse.json({
      success: true,
      removed: (result?.modifiedCount ?? 0) > 0,
    });
  } catch (error) {
    console.error("Error in DELETE /api/user/push-subscription:", error);
    return NextResponse.json(
      { error: "An error occurred while removing the subscription" },
      { status: 500 },
    );
  }
}
