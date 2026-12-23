import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import dbConnect from "@/lib/db/mongodb";
import User from "@/models/User";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { isValidEmail } from "@/lib/contact-validation";
import { checkEmailReputation } from "@/lib/disposable-email";
import { revalidatePath } from "next/cache";

// Username validation regex - updated to limit to 16 characters max
const USERNAME_REGEX = /^[a-zA-Z0-9_-]{3,16}$/;

export async function POST(req: Request) {
  let username: string | undefined;
  let email: string | undefined;
  let password: string | undefined;

  try {
    const ip = getClientIp(req);
    const rateLimitResult = rateLimitLegacy(`register_${ip}`, 5, 60);
    if (rateLimitResult) {
      return rateLimitResult;
    }
    await dbConnect();
    const body = await req.json();
    const { username, email, password, captchaToken } = body;

    // Server-side captcha verification — the client-side check is bypassable.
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
        console.warn("Captcha verification failed:", result["error-codes"]);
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

    // Validate required fields
    if (!username || !password) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 },
      );
    }

    // Validate username format
    if (!USERNAME_REGEX.test(username)) {
      return NextResponse.json(
        { error: "Invalid username format" },
        { status: 400 },
      );
    }

    // Validate password strength
    if (
      password.length < 8 ||
      !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) ||
      !/[0-9]/.test(password) ||
      !/[^A-Za-z0-9]/.test(password)
    ) {
      return NextResponse.json(
        {
          error:
            "Password must be at least 8 characters long and include uppercase, lowercase, numbers, and special characters",
        },
        { status: 400 },
      );
    }

    // Validate email if provided
    if (email && !isValidEmail(email)) {
      return NextResponse.json(
        { error: "Invalid email format" },
        { status: 400 },
      );
    }

    // Disposable inboxes are rejected: they cannot receive a password reset
    // and are a strong signal for throwaway spam accounts. The local list is
    // checked first; the optional remote reputation service fails open, so a
    // provider outage never blocks a real registration.
    if (email) {
      const reputation = await checkEmailReputation(email);
      if (reputation.disposable) {
        return NextResponse.json(
          {
            error:
              "Disposable email addresses are not allowed. Please use a permanent email address.",
          },
          { status: 400 },
        );
      }
    }

    // Check existing username
    const existingUsername = await User.findOne({ username });
    if (existingUsername) {
      return NextResponse.json(
        { error: "Username is already taken" },
        { status: 400 },
      );
    }

    // Check existing email if provided
    if (email) {
      const existingEmail = await User.findOne({ email });
      if (existingEmail) {
        return NextResponse.json(
          { error: "Email address is already registered" },
          { status: 400 },
        );
      }
    }

    // Create user (password will be hashed by User pre-save hook)
    const now = new Date();
    let user;
    try {
      user = await User.create({
        username,
        name: username,
        password: password,
        email,
        lastSeen: now,
        createdAt: now,
        bio: "",
      });
    } catch (createError: any) {
      // Handle race condition - MongoDB duplicate key error
      if (createError.code === 11000) {
        const keyValue = createError.keyValue || {};
        if (keyValue.username) {
          return NextResponse.json(
            { error: "Username is already taken" },
            { status: 400 },
          );
        }
        if (keyValue.email) {
          return NextResponse.json(
            { error: "Email address is already registered" },
            { status: 400 },
          );
        }
        return NextResponse.json(
          { error: "Username or email already exists" },
          { status: 400 },
        );
      }
      throw createError;
    }

    // Return minimal success response (no internal IDs)
    revalidatePath("/sitemap_users.xml");

    // Send welcome email if email was provided
    if (email) {
      try {
        const { sendEmail, getWelcomeEmailTemplate } = await import("@/lib/email");
        const welcomeTemplate = getWelcomeEmailTemplate(
          username,
          `${process.env.NEXTAUTH_URL || "https://f0ck.org"}/login`,
        );
        await sendEmail({
          to: email,
          subject: welcomeTemplate.subject,
          html: welcomeTemplate.html,
          text: welcomeTemplate.text,
        });
      } catch (emailError) {
        console.warn("Failed to send welcome email:", emailError);
        // Don't fail registration if email fails
      }
    }

    return NextResponse.json({
      message: "Registration successful",
    });
  } catch (error) {
    console.error("Registration error:", error);
    return NextResponse.json({ error: "Registration failed" }, { status: 500 });
  }
}
