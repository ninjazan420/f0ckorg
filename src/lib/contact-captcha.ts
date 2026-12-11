/**
 * hCaptcha verification for public contact submissions.
 *
 * The site already ships an hCaptcha setup (login, register, password reset),
 * so the contact form reuses it instead of hand-rolling a puzzle:
 * - `NEXT_PUBLIC_HCAPTCHA_SITE_KEY` present  → widget rendered, token required
 * - `HCAPTCHA_SECRET` missing               → FAIL-CLOSED (500 + loud log)
 *
 * Verification failures are logged with the provider's error codes, because a
 * rotated secret is the most common "why can nobody submit" cause.
 */

const SITEVERIFY_URL = "https://api.hcaptcha.com/siteverify";

export function isCaptchaRequired(): boolean {
  return !!process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY;
}

export type CaptchaResult =
  | { ok: true }
  | { ok: false; status: number; error: string; misconfigured?: boolean };

export async function verifyCaptcha(
  token: string | null | undefined,
  remoteIp?: string | null,
): Promise<CaptchaResult> {
  if (!isCaptchaRequired()) {
    // Site key not configured → honeypot + timing are the anti-spam layer.
    return { ok: true };
  }

  if (!token) {
    return { ok: false, status: 400, error: "Please complete the captcha." };
  }

  const secret = process.env.HCAPTCHA_SECRET;
  if (!secret) {
    console.error(
      "[contact] HCAPTCHA_SECRET is not configured but NEXT_PUBLIC_HCAPTCHA_SITE_KEY is — cannot verify captchas, rejecting submissions (fail-closed).",
    );
    return {
      ok: false,
      status: 500,
      error: "Captcha verification is not configured.",
      misconfigured: true,
    };
  }

  const form = new URLSearchParams();
  form.append("secret", secret);
  form.append("response", token);
  if (remoteIp) form.append("remoteip", remoteIp);

  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const result = (await res.json()) as {
      success?: boolean;
      "error-codes"?: string[];
    };

    if (result.success) return { ok: true };

    const codes = Array.isArray(result["error-codes"]) ? result["error-codes"] : [];
    console.warn(`[contact] hCaptcha verification failed: ${codes.join(", ") || "unknown"}`);
    if (codes.includes("invalid-secret")) {
      console.error(
        "[contact] HCAPTCHA_SECRET is invalid — the secret was rotated in the hCaptcha dashboard. Update HCAPTCHA_SECRET in the server .env (sitekey stays the same).",
      );
    }
    return { ok: false, status: 400, error: "Captcha verification failed. Please try again." };
  } catch (error) {
    console.error("[contact] hCaptcha verification error:", error);
    return {
      ok: false,
      status: 500,
      error: "Captcha verification is temporarily unavailable.",
    };
  }
}
