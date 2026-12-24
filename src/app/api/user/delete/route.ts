import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { rateLimit } from "@/lib/rateLimit";
import {
  AccountDeletionError,
  deleteUserAccount,
} from "@/lib/account-deletion";

const MAX_BODY_BYTES = 2 * 1024;

/**
 * Self-service account deletion (session-only, CSRF-protected by the central
 * origin check). Requires the exact username as a typed confirmation; the
 * destructive work happens in `deleteUserAccount()`.
 */
export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit({
      request,
      limit: 3,
      window: 15 * 60 * 1000,
      message: "Too many account deletion attempts. Please try again later.",
    });
    if (!limited.success) {
      return NextResponse.json(
        { error: limited.message || "Too many account deletion attempts." },
        { status: 429 },
      );
    }

    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let raw: string;
    try {
      raw = await request.text();
    } catch {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    }

    let body: { confirmUsername?: unknown };
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    await dbConnect();
    const user = await User.findById(session.user.id).select("username").lean();
    if (!user) {
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }

    const confirmation =
      typeof body.confirmUsername === "string"
        ? body.confirmUsername.trim()
        : "";
    if (
      !confirmation ||
      confirmation.toLowerCase() !== String(user.username || "").toLowerCase()
    ) {
      return NextResponse.json(
        {
          error:
            "Type your username exactly to confirm account deletion.",
        },
        { status: 400 },
      );
    }

    const summary = await deleteUserAccount(session.user.id);

    for (const path of [
      "/",
      "/users",
      "/posts",
      "/tags",
      "/pools",
      "/comments",
      "/account",
      "/sitemap.xml",
      "/sitemap_users.xml",
      "/sitemap_uploads.xml",
      "/sitemap_comments.xml",
      "/sitemap_tags.xml",
      "/sitemap_pools.xml",
    ]) {
      revalidatePath(path);
    }

    return NextResponse.json(
      {
        ok: true,
        message:
          "Your account has been deleted. Uploads and comments are now anonymous.",
        subscriptionCancelled: summary.subscriptionCancelled,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    if (error instanceof AccountDeletionError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    console.error("[account-delete] Deletion failed:", error);
    return NextResponse.json(
      { error: "Could not delete your account. Please try again." },
      { status: 500 },
    );
  }
}
