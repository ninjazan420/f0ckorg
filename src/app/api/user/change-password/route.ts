import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import { rateLimit } from "@/lib/rateLimit";
import { changeUserPassword } from "@/lib/auth/passwordChange";

export async function POST(request: NextRequest) {
  try {
    // Rate limiting - max 5 password change attempts per 15 minutes per IP
    const rateLimitResult = await rateLimit({
      request,
      limit: 5,
      window: 15 * 60 * 1000, // 15 minutes
      message: "Too many password change attempts. Please try again later.",
    });

    if (!rateLimitResult.success) {
      return NextResponse.json(
        { error: rateLimitResult.message },
        { status: 429 },
      );
    }

    // Check authentication
    const session = await getServerSession(authOptions);
    if (!session || !session.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { currentPassword, newPassword } = await request.json();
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
    return NextResponse.json(
      { message: result.message },
      {
        status: 200,
        headers: {
          Deprecation: "true",
          Sunset: "Fri, 31 Jul 2026 23:59:59 GMT",
          Link: '</api/user/password>; rel="successor-version"',
        },
      },
    );
  } catch (error) {
    console.error("Error in change-password API:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred" },
      { status: 500 },
    );
  }
}
