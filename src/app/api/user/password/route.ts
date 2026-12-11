import { NextResponse, NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { rateLimit } from "@/lib/rateLimit";
import { changeUserPassword } from "@/lib/auth/passwordChange";

export async function PUT(req: NextRequest) {
  try {
    const rateLimitResult = await rateLimit({
      request: req,
      limit: 5,
      window: 15 * 60 * 1000,
      message: "Too many password change attempts. Please try again later.",
    });
    if (!rateLimitResult.success) {
      return NextResponse.json(
        { error: rateLimitResult.message },
        { status: 429 },
      );
    }

    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { currentPassword, newPassword } = await req.json();
    await dbConnect();
    const result = await changeUserPassword(
      session.user.id,
      currentPassword,
      newPassword,
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }
    return NextResponse.json({ message: result.message });
  } catch (error) {
    console.error("Password change error:", error);
    return NextResponse.json(
      { error: "Failed to change password" },
      { status: 500 },
    );
  }
}
