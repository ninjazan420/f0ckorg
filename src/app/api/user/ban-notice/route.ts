import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { isBanActive } from "@/lib/moderation";

export const dynamic = "force-dynamic";

function toIso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Ban notice of the *signed-in* account.
 *
 * The notice is only ever read from the session's own user id, so another
 * user's ban reason can never be fetched here. Passwords and reset tokens are
 * not selected at all.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    const user = (await User.findById(session.user.id)
      .select("role moderation")
      .lean()) as any;

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const moderation = user.moderation ?? {};
    const pending = Boolean(moderation.banNoticePending);

    const bannedUntilIso = toIso(moderation.bannedUntil);
    const reason = typeof moderation.banReason === "string" && moderation.banReason
      ? moderation.banReason
      : null;

    /**
     * Distinguish the two ways a ban can be over while a notice is pending:
     * - "ended"  → a temporary ban ran out (`bannedUntil` is set and in the past)
     * - "lifted" → staff lifted it / it was permanent (`bannedUntil: null`)
     * - "active" → defensively: the end date is still in the future
     */
    let state: "ended" | "lifted" | "active" | null = null;
    if (pending) {
      if (bannedUntilIso) {
        const endMs = new Date(bannedUntilIso).getTime();
        state = Number.isFinite(endMs) && endMs <= Date.now() ? "ended" : "active";
      } else {
        // No end date left → staff ended the ban (or a permanent ban was
        // lifted). The banner renders this as "your ban was lifted".
        state = "lifted";
      }
    }

    return NextResponse.json({
      pending,
      state,
      reason: pending ? reason : null,
      bannedAt: pending ? toIso(moderation.bannedAt) : null,
      bannedUntil: pending ? bannedUntilIso : null,
    });
  } catch (error) {
    console.error("[ban-notice] Failed to read the ban notice:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/**
 * Acknowledge (dismiss) the notice. Clears `banNoticePending`; a ban that has
 * already ended is closed for good — the role is restored to "user" here as a
 * second safety net (the reason itself stays in the moderation history).
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let body: unknown = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }

    if ((body as { acknowledged?: unknown } | null)?.acknowledged !== true) {
      return NextResponse.json(
        { error: "`acknowledged: true` is required" },
        { status: 400 },
      );
    }

    await dbConnect();

    const user = (await User.findById(session.user.id).select(
      "role moderation",
    )) as any;

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Decide *before* clearing the fields: a banned role with no end date
    // means "permanent", so the order matters.
    const banOver = !isBanActive(user);
    const current = user.toObject().moderation
      ? { ...user.toObject().moderation }
      : {};

    user.set("moderation", {
      ...current,
      banNoticePending: false,
      ...(banOver
        ? {
            bannedUntil: null,
            banReason: null,
            bannedAt: null,
            bannedBy: null,
          }
        : {}),
    });

    if (user.role === "banned" && banOver) {
      user.set("role", "user");
    }

    await user.save();

    return NextResponse.json({ success: true, pending: false });
  } catch (error) {
    console.error("[ban-notice] Failed to acknowledge the ban notice:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
