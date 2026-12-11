import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";

import User from "@/models/User";
import dbConnect from "@/lib/db/mongodb";
import { authOptions } from "@/lib/auth";
import { normalizeBlacklist } from "@/lib/tag-blacklist";

/**
 * Personal content filters (tag mute list) for the signed-in account.
 *
 * Anonymous visitors keep the same list in localStorage
 * (`f0ck_hidden_tags`) and never need this route, so it answers 401 for them.
 *
 * GET   - the stored hidden tags (normalized, never raw).
 * PATCH - replace the whole list; every value goes through
 *         `normalizeBlacklist` (lowercase, trimmed, deduped, max 64 chars
 *         each, max 200 entries).
 */

async function loadHiddenTags(userId: string): Promise<string[]> {
  const user = await User.findById(userId).select("contentFilters").lean();
  const stored = (user as { contentFilters?: { hiddenTags?: unknown } } | null)
    ?.contentFilters?.hiddenTags;
  return normalizeBlacklist(stored);
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Not authenticated", success: false },
        { status: 401 },
      );
    }

    await dbConnect();
    const hiddenTags = await loadHiddenTags(session.user.id);

    return NextResponse.json({ success: true, hiddenTags });
  } catch (error) {
    console.error("Content filters GET error:", error);
    return NextResponse.json(
      { error: "Error loading content filters", success: false },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Not authenticated", success: false },
        { status: 401 },
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body", success: false },
        { status: 400 },
      );
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json(
        { error: "Expected a JSON object", success: false },
        { status: 400 },
      );
    }

    const input = (body as Record<string, unknown>).hiddenTags;
    if (!Array.isArray(input)) {
      return NextResponse.json(
        { error: "hiddenTags must be an array of strings", success: false },
        { status: 400 },
      );
    }
    if (input.some((entry) => typeof entry !== "string")) {
      return NextResponse.json(
        { error: "Every hidden tag must be a string", success: false },
        { status: 400 },
      );
    }

    await dbConnect();
    const hiddenTags = normalizeBlacklist(input);

    await User.updateOne(
      { _id: session.user.id },
      { $set: { "contentFilters.hiddenTags": hiddenTags } },
    );

    return NextResponse.json({ success: true, hiddenTags });
  } catch (error) {
    console.error("Content filters PATCH error:", error);
    return NextResponse.json(
      { error: "Error saving content filters", success: false },
      { status: 500 },
    );
  }
}
