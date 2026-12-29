import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { deletePostAndCleanupReferences } from "@/lib/moderation";

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireStaff(["admin", "moderator"]);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { id: postId } = await params;
    let reason = "Moderation action";
    try {
      const body = await request.json();
      if (typeof body?.reason === "string" && body.reason.trim()) {
        reason = body.reason.trim().slice(0, 500);
      }
    } catch {
      // empty body is fine
    }

    const result = await deletePostAndCleanupReferences(
      postId,
      reason,
      auth.user.id,
    );
    if (!result.success) {
      return NextResponse.json(
        { error: result.error || "Failed to delete post" },
        { status: result.error === "Post not found" ? 404 : 500 },
      );
    }

    revalidatePath("/");
    revalidatePath("/posts");
    revalidatePath("/sitemap_uploads.xml");
    revalidatePath("/sitemap_tags.xml");
    revalidatePath("/sitemap_users.xml");
    revalidatePath("/sitemap_comments.xml");

    return NextResponse.json({ success: true, deleted: result });
  } catch (error) {
    console.error("Error in moderation delete:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
