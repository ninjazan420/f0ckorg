import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { revalidatePath } from "next/cache";

// Stronger password policy matching /api/auth/register.
const PASSWORD_RE =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]).{8,}$/;

export async function POST(req: Request) {
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anonymous";
    const rl = rateLimitLegacy(`auth_user_register_${ip}`, 5, 60);
    if (rl) return rl;

    await dbConnect();
    const { username, email, password, captchaToken } = await req.json();

    // Server-side captcha verification
    if (captchaToken) {
      const verifyRes = await fetch("https://api.hcaptcha.com/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          secret: process.env.HCAPTCHA_SECRET || "",
          response: captchaToken,
        }).toString(),
      });
      const result = await verifyRes.json();
      if (!result.success) {
        return NextResponse.json(
          { error: "Captcha verification failed" },
          { status: 403 },
        );
      }
    } else if (process.env.HCAPTCHA_SECRET) {
      return NextResponse.json(
        { error: "Captcha token is required" },
        { status: 400 },
      );
    }

    if (!username || !password) {
      return NextResponse.json(
        { error: "Username and password required" },
        { status: 400 },
      );
    }

    if (!PASSWORD_RE.test(password)) {
      return NextResponse.json(
        {
          error:
            "Password must be at least 8 characters with uppercase, lowercase, number and special character",
        },
        { status: 400 },
      );
    }

    const existingUser = await User.findOne({
      $or: [{ username }, ...(email ? [{ email }] : [])],
    });
    if (existingUser) {
      return NextResponse.json(
        { error: "Username or email in use already" },
        { status: 400 },
      );
    }

    const user = await User.create({
      username,
      name: username,
      password,
      ...(email && { email }),
    });

    revalidatePath("/sitemap_users.xml");

    return NextResponse.json({
      message: "Registration succeeded",
      user: {
        id: user._id,
        username: user.username,
        ...(user.email && { email: user.email }),
      },
    });
  } catch (error) {
    console.error("Registration error:", error);
    return NextResponse.json(
      { error: "An error has occurred during registration" },
      { status: 500 },
    );
  }
}

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }

  await dbConnect();
  const user = await User.findById(session.user.id).select(
    "username email name",
  );
  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  return NextResponse.json({
    username: user.username,
    email: user.email,
    name: user.name,
  });
}

export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  }

  try {
    await dbConnect();
    const { username, email } = await req.json();

    const update: Record<string, string> = {};
    if (typeof username === "string" && username.trim()) update.username = username.trim();
    if (typeof email === "string" && email.trim()) update.email = email.trim();

    const updatedUser = await User.findByIdAndUpdate(
      session.user.id,
      { $set: update },
      { new: true },
    ).select("username email name");

    if (!updatedUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json({
      username: updatedUser.username,
      email: updatedUser.email,
      name: updatedUser.name,
    });
  } catch (error) {
    console.error("Update user error:", error);
    return NextResponse.json(
      { error: "An error has occurred during update" },
      { status: 500 },
    );
  }
}
