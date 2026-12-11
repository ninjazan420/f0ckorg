import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import BlogSubscription, {
  verifyBlogUnsubscribeToken,
} from "@/models/BlogSubscription";
import { rateLimit } from "@/lib/rateLimit";
import { sanitizePushSubscription } from "@/lib/pushSubscription";

/**
 * Blog subscriptions.
 *
 * POST   /api/blog/subscribe   { email?, subscription? } - session user and/or
 *                              e-mail address, optionally a Web Push endpoint
 * DELETE /api/blog/subscribe   { token? } or ?token= - session user or the
 *                              signed token from an e-mail
 * GET    /api/blog/subscribe?token=... - tiny confirmation page for e-mail
 *                              unsubscribe links (mail clients cannot DELETE)
 *
 * POST always answers 200 for a well-formed request, no matter whether the
 * address/endpoint was already subscribed - the response must never reveal
 * whether an address is on the list.
 */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_EMAIL_LENGTH = 254;

const SUBSCRIBED_RESPONSE = {
  success: true,
  message: "You are subscribed to blog updates.",
};

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_LENGTH) return null;
  return EMAIL_PATTERN.test(email) ? email : null;
}

function objectIdOrNull(value: unknown): mongoose.Types.ObjectId | null {
  return typeof value === "string" && mongoose.Types.ObjectId.isValid(value)
    ? new mongoose.Types.ObjectId(value)
    : null;
}

function bodyRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : {};
}

async function readJsonBody(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit({ request, limit: 10, window: 60_000 });
    if (!limited.success) {
      return NextResponse.json({ error: limited.message }, { status: 429 });
    }

    const session = await getServerSession(authOptions);
    const userId = objectIdOrNull(session?.user?.id);
    const raw = bodyRecord(await readJsonBody(request));

    const email =
      normalizeEmail(raw.email) ?? normalizeEmail(session?.user?.email);

    // Accept either `{ subscription: {...} }` or a bare push subscription.
    const rawSubscription =
      raw.subscription ?? (raw.endpoint ? raw : null);
    let pushSubscription: ReturnType<typeof sanitizePushSubscription> = null;
    if (rawSubscription !== null && rawSubscription !== undefined) {
      pushSubscription = sanitizePushSubscription(
        rawSubscription,
        request.headers.get("user-agent") || "",
      );
      if (!pushSubscription) {
        return NextResponse.json(
          { error: "Invalid push subscription" },
          { status: 400 },
        );
      }
    }

    if (!email && !pushSubscription) {
      return NextResponse.json(
        { error: "An email address or push subscription is required" },
        { status: 400 },
      );
    }

    await dbConnect();

    // E-mail identity wins when present so one person cannot accumulate
    // duplicate rows for the same address; otherwise match the endpoint.
    let existing = email
      ? await BlogSubscription.findOne({ email })
      : null;
    if (!existing && pushSubscription) {
      existing = await BlogSubscription.findOne({
        endpoint: pushSubscription.endpoint,
      });
    }

    if (existing) {
      existing.active = true;
      if (userId) existing.user = userId;
      if (email) existing.email = email;
      if (pushSubscription) {
        existing.endpoint = pushSubscription.endpoint;
        existing.keys = pushSubscription.keys;
      }
      await existing.save();
    } else {
      await BlogSubscription.create({
        user: userId,
        ...(email ? { email } : {}),
        ...(pushSubscription
          ? {
              endpoint: pushSubscription.endpoint,
              keys: pushSubscription.keys,
            }
          : {}),
        active: true,
      });
    }

    return NextResponse.json(SUBSCRIBED_RESPONSE);
  } catch (error) {
    // Unique-index race: another request stored the same address/endpoint.
    // The outcome the caller cares about is identical, so answer like a
    // normal subscribe instead of leaking a conflict.
    if ((error as { code?: number } | null)?.code === 11000) {
      return NextResponse.json(SUBSCRIBED_RESPONSE);
    }
    console.error("Error in POST /api/blog/subscribe:", error);
    return NextResponse.json(
      { error: "Could not save the subscription" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const limited = await rateLimit({ request, limit: 10, window: 60_000 });
    if (!limited.success) {
      return NextResponse.json({ error: limited.message }, { status: 429 });
    }

    const raw = bodyRecord(await readJsonBody(request));
    const token =
      typeof raw.token === "string"
        ? raw.token
        : request.nextUrl.searchParams.get("token");

    await dbConnect();

    if (token) {
      const verified = verifyBlogUnsubscribeToken(token);
      if (!verified) {
        return NextResponse.json(
          { error: "Invalid or expired unsubscribe link" },
          { status: 400 },
        );
      }
      await BlogSubscription.updateOne(
        { _id: verified.subscriptionId },
        { $set: { active: false } },
      );
      return NextResponse.json({ success: true });
    }

    const session = await getServerSession(authOptions);
    const userId = objectIdOrNull(session?.user?.id);
    const email = normalizeEmail(session?.user?.email);
    if (!userId && !email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const identity: Array<{
      user?: mongoose.Types.ObjectId;
      email?: string;
    }> = [];
    if (userId) identity.push({ user: userId });
    if (email) identity.push({ email });

    await BlogSubscription.updateMany(
      { $or: identity },
      { $set: { active: false } },
    );
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error in DELETE /api/blog/subscribe:", error);
    return NextResponse.json(
      { error: "Could not remove the subscription" },
      { status: 500 },
    );
  }
}

/** Confirmation page behind the unsubscribe link in notification e-mails. */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token");
  const verified = verifyBlogUnsubscribeToken(token);

  if (!verified) {
    return new NextResponse(
      "This unsubscribe link is invalid or has expired.",
      {
        status: 400,
        headers: { "content-type": "text/plain; charset=utf-8" },
      },
    );
  }

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Unsubscribe - f0ck.org</title>
<style>
  body { background:#09090b; color:#e5e7eb; font-family:system-ui,-apple-system,sans-serif; display:flex; min-height:100vh; align-items:center; justify-content:center; margin:0; padding:24px; }
  .card { background:#111827; border:1px solid #1f2937; border-radius:16px; padding:32px; max-width:420px; width:100%; text-align:center; }
  h1 { font-size:20px; margin:0 0 8px; }
  p { color:#9ca3af; font-size:14px; line-height:1.6; }
  button { margin-top:16px; background:#7c3aed; border:0; color:#fff; font-weight:600; padding:12px 24px; border-radius:10px; cursor:pointer; font-size:14px; }
  button:disabled { opacity:.6; cursor:default; }
</style>
</head>
<body>
  <div class="card">
    <h1>Unsubscribe from blog updates?</h1>
    <p>You will no longer receive an e-mail when f0ck publishes a new blog post.</p>
    <button id="confirm" type="button">Unsubscribe</button>
  </div>
<script>
  document.getElementById("confirm").addEventListener("click", async function () {
    this.disabled = true;
    try {
      var response = await fetch(window.location.href, { method: "DELETE" });
      if (!response.ok) throw new Error("request failed");
      document.querySelector(".card").innerHTML =
        "<h1>Unsubscribed</h1><p>You will no longer receive blog update e-mails.</p>";
    } catch (error) {
      this.disabled = false;
      this.textContent = "Try again";
    }
  });
</script>
</body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
