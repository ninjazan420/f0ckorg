import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { revalidatePath } from "next/cache";

export async function DELETE(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    await dbConnect();

    const user = await User.findById(session.user.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Remove GitHub linking
    user.githubId = undefined;
    user.githubUsername = undefined;
    await user.save();

    revalidatePath("/sitemap_users.xml");

    return NextResponse.json({
      success: true,
      message: "GitHub account unlinked successfully",
    });
  } catch (error) {
    console.error("Error unlinking GitHub account:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
