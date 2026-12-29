import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { parseModerationTargetValues } from "@/lib/moderation-targets";
import { moderatePostsBulk, type PostBulkAction } from "@/lib/moderation";

const MAX_BULK_POSTS = 200;

/**
 * POST /api/moderation/posts/bulk
 *
 * Body:
 *   { action: "delete", postIds: string[], reason: string }
 *   { action: "setRating", postIds: string[], rating: "safe"|"sketchy"|"unsafe", reason: string }
 *
 * `postIds` also accepts URLs / mixed pasted values; they are normalized with
 * the same parser the Mod Tools UI uses. The result is per target so partial
 * failures are reported instead of aborting the whole batch.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    await dbConnect();

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const payload = body as {
      action?: unknown;
      postIds?: unknown;
      targets?: unknown;
      targetIds?: unknown;
      rating?: unknown;
      reason?: unknown;
    };

    const action = String(payload.action || "");
    if (action !== "delete" && action !== "setRating") {
      return NextResponse.json(
        { error: 'Invalid action. Use "delete" or "setRating".' },
        { status: 400 },
      );
    }

    const reason =
      typeof payload.reason === "string" && payload.reason.trim()
        ? payload.reason.trim()
        : "Bulk moderation action";
    if (reason.length > 500) {
      return NextResponse.json(
        { error: "Reason too long (max 500 characters)" },
        { status: 400 },
      );
    }

    const rating = typeof payload.rating === "string" ? payload.rating : "";
    if (
      action === "setRating" &&
      rating !== "safe" &&
      rating !== "sketchy" &&
      rating !== "unsafe"
    ) {
      return NextResponse.json(
        { error: 'Rating must be "safe", "sketchy" or "unsafe".' },
        { status: 400 },
      );
    }

    const rawTargets =
      payload.postIds ?? payload.targets ?? payload.targetIds ?? [];
    const parsed = parseModerationTargetValues(rawTargets, "post");
    if (parsed.invalid.length > 0) {
      return NextResponse.json(
        {
          error: "Some post targets could not be parsed",
          invalid: parsed.invalid.slice(0, 20),
        },
        { status: 400 },
      );
    }
    if (parsed.ids.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one post ID or URL" },
        { status: 400 },
      );
    }
    if (parsed.ids.length > MAX_BULK_POSTS) {
      return NextResponse.json(
        { error: `Too many targets (max ${MAX_BULK_POSTS} per batch)` },
        { status: 400 },
      );
    }

    const outcome = await moderatePostsBulk({
      action: action as PostBulkAction,
      targets: parsed.ids,
      rating: action === "setRating" ? rating : undefined,
      reason,
      moderatorId: auth.user.id,
    });

    // Refresh pages/sitemaps affected by this batch.
    revalidatePath("/");
    revalidatePath("/posts");
    revalidatePath("/sitemap_uploads.xml");
    revalidatePath("/sitemap_tags.xml");
    revalidatePath("/sitemap_users.xml");
    revalidatePath("/sitemap_comments.xml");
    for (const result of outcome.results) {
      if (!result.ok) continue;
      const postId = result.id ?? result.target;
      if (/^\d+$/.test(postId)) {
        revalidatePath(`/post/${postId}`);
      }
    }

    return NextResponse.json({
      success: outcome.summary.failed === 0,
      ...outcome,
      message:
        outcome.summary.failed === 0
          ? `${action === "delete" ? "Deleted" : "Updated"} ${outcome.summary.succeeded} post${outcome.summary.succeeded === 1 ? "" : "s"}`
          : `${outcome.summary.succeeded} succeeded, ${outcome.summary.failed} failed`,
    });
  } catch (error) {
    console.error("Bulk post moderation error:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
