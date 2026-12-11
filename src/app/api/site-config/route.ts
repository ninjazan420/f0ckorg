import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import SiteConfig from "@/models/SiteConfig";

export async function GET() {
  try {
    await dbConnect();
    const config = await SiteConfig.findOne({ key: "site_config" }).lean();
    return NextResponse.json(config?.value || { adBanner: { enabled: true, text: "Sponsored", linkUrl: "/premium", linkText: "Go Premium — ad-free" } });
  } catch (error) {
    console.error("Error fetching site config:", error);
    return NextResponse.json({ adBanner: { enabled: true, text: "Sponsored", linkUrl: "/premium", linkText: "Go Premium — ad-free" } });
  }
}

export async function PUT(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user || !["admin", "moderator"].includes(session.user.role || "")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    await dbConnect();
    const body = await request.json();

    await SiteConfig.findOneAndUpdate(
      { key: "site_config" },
      { key: "site_config", value: body },
      { upsert: true, new: true }
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error saving site config:", error);
    return NextResponse.json({ error: "Failed to save" }, { status: 500 });
  }
}
