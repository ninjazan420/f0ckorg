import { NextRequest, NextResponse } from "next/server";
import { verifyHcaptchaToken } from "@/lib/auth";

/**
 * Standalone hCaptcha check (password reset, legacy pre-flight calls).
 *
 * Password *login* no longer relies on this endpoint: the credentials
 * provider verifies the token itself (src/lib/auth.ts), so a direct POST to
 * the NextAuth callback URL cannot skip the captcha. Tokens are single use, so
 * both paths share one verifier instead of each rolling their own request.
 */
export async function POST(request: NextRequest) {
  try {
    const { token } = await request.json();

    if (!token || typeof token !== "string") {
      return NextResponse.json(
        { error: "hCaptcha token is required" },
        { status: 400 },
      );
    }

    // Explicit misconfiguration answer: the verifier itself is fail-open when
    // the secret is missing, which is right for login but not for this route
    // (its callers already required the captcha).
    if (!process.env.HCAPTCHA_SECRET) {
      console.error("HCAPTCHA_SECRET is not configured");
      return NextResponse.json(
        { error: "hCaptcha verification is not configured" },
        { status: 500 },
      );
    }

    const result = await verifyHcaptchaToken(token);

    if (result.ok) {
      return NextResponse.json({ success: true });
    }

    // The verifier already logged the provider error codes (including the
    // "secret was rotated" hint for invalid-secret).
    const status =
      result.reason === "missing-token"
        ? 400
        : result.reason === "unavailable"
          ? 500
          : 403;

    return NextResponse.json(
      { error: "hCaptcha verification failed" },
      { status },
    );
  } catch (error) {
    console.error("hCaptcha verify error:", error);
    return NextResponse.json(
      { error: "hCaptcha verification failed" },
      { status: 500 },
    );
  }
}
