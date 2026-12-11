import { NextRequest, NextResponse } from "next/server";
import { updateTagStats } from "@/lib/crons/updateTagStats";

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error("[CRON] CRON_SECRET environment variable not set");
    return NextResponse.json(
      { error: "Server misconfiguration" },
      { status: 500 },
    );
  }

  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await updateTagStats();
    return NextResponse.json({
      success: result.success,
      updatedTags: result.updatedTagCount,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[CRON] Tag stats update failed:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
