import { getClientIp } from "@/lib/client-ip";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import User from "@/models/User";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { Types } from "mongoose";

function escapeCSV(value: string | number | null | undefined): string {
  const str = String(value ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(request);
    const rateLimitKey = `export_csv_${session.user.id}_${ip}`;
    const rateLimitResult = rateLimitLegacy(rateLimitKey, 1, 3600);
    if (rateLimitResult) {
      return NextResponse.json(
        { error: "Rate limited. You can export once per hour." },
        { status: 429 },
      );
    }

    await dbConnect();

    const userId = new Types.ObjectId(session.user.id);

    const [user, uploads, comments] = await Promise.all([
      User.findById(session.user.id)
        .select("-password -resetPasswordToken -resetPasswordExpires")
        .lean(),
      Post.find({ author: userId })
        .select("title description tags contentRating stats createdAt")
        .sort({ createdAt: -1 })
        .lean(),
      Comment.find({ author: userId, status: "approved" })
        .select("content createdAt post")
        .populate("post", "title numericId")
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const lines: string[] = [];

    lines.push("=== PROFILE ===");
    lines.push("Field,Value");
    lines.push(`Username,${escapeCSV(user.username)}`);
    lines.push(`Email,${escapeCSV(user.email)}`);
    lines.push(`Name,${escapeCSV(user.name)}`);
    lines.push(`Bio,${escapeCSV(user.bio)}`);
    lines.push(`Role,${escapeCSV(user.role)}`);
    lines.push(`Created,${escapeCSV(user.createdAt)}`);
    lines.push("");

    lines.push("=== UPLOADS ===");
    lines.push("Title,Description,Tags,Rating,Views,Likes,Comments,Favorites,Created");
    for (const p of uploads) {
      lines.push(
        [
          escapeCSV(p.title),
          escapeCSV(p.description),
          escapeCSV((p.tags || []).join(";")),
          escapeCSV(p.contentRating),
          p.stats?.views || 0,
          p.stats?.likes || 0,
          p.stats?.comments || 0,
          p.stats?.favorites || 0,
          escapeCSV(p.createdAt),
        ].join(","),
      );
    }
    lines.push("");

    lines.push("=== COMMENTS ===");
    lines.push("Content,PostTitle,PostId,Created");
    for (const c of comments) {
      lines.push(
        [
          escapeCSV(c.content),
          escapeCSV((c.post as any)?.title || "Unknown"),
          (c.post as any)?.numericId || "",
          escapeCSV(c.createdAt),
        ].join(","),
      );
    }

    const csvContent = lines.join("\n");

    return new NextResponse(csvContent, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="f0ck_data_export_${user.username}_${Date.now()}.csv"`,
      },
    });
  } catch (error) {
    console.error("Error exporting CSV data:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
