"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import HCaptcha from "@hcaptcha/react-hcaptcha";
import { Footer } from "@/components/Footer";
import { RandomLogo } from "@/components/RandomLogo";
import DiscordButton from "@/components/DiscordButton";
import GitHubButton from "@/components/GitHubButton";

export default function RegisterClient({
  callbackUrl,
}: {
  /** Where the user wanted to go (e.g. /premium). Forwarded through login. */
  callbackUrl?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReady, setCaptchaReady] = useState(false);
  const captchaRef = useRef<HCaptcha>(null);

  // Wait for hCaptcha SDK to be ready
  useEffect(() => {
    const checkReady = setInterval(() => {
      if ((window as any).hcaptcha) {
        setCaptchaReady(true);
        clearInterval(checkReady);
      }
    }, 100);
    const timeout = setTimeout(() => {
      clearInterval(checkReady);
      setCaptchaReady(true);
    }, 5000);
    return () => {
      clearInterval(checkReady);
      clearTimeout(timeout);
    };
  }, []);

  const handleCaptchaVerify = useCallback((token: string) => {
    setCaptchaToken(token);
  }, []);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const formData = new FormData(e.currentTarget);
    const password = formData.get("password") as string;

    if (
      password.length < 8 ||
      !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) ||
      !/[0-9]/.test(password) ||
      !/[^A-Za-z0-9]/.test(password)
    ) {
      setError("Password must meet all security requirements listed below.");
      setLoading(false);
      return;
    }

    if (!captchaToken) {
      setError("Please complete the captcha");
      setLoading(false);
      return;
    }

    const data = {
      username: formData.get("username"),
      password: password,
      email: formData.get("email") || undefined,
      hcaptchaToken: captchaToken,
      captchaToken: captchaToken,
    };

    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, captchaToken }),
      });

      const result = await res.json();

      if (!res.ok) {
        throw new Error(result.error || "An error occurred");
      }

      // Keep the destination: the login page honours callbackUrl, so a user
      // who came from "Buy Premium" registers, signs in and lands back on
      // the purchase instead of the homepage.
      const next = callbackUrl
        ? `/login?registered=true&callbackUrl=${encodeURIComponent(callbackUrl)}`
        : "/login?registered=true";
      router.push(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <div className="rounded-2xl bg-white/50 dark:bg-white/5 border border-gray-200/50 dark:border-white/10 backdrop-blur-sm p-6 md:p-8">
          <div className="grid md:grid-cols-2 gap-8">
            <div className="space-y-4">
              <h2 className="text-2xl font-bold mb-6 text-gray-900 dark:text-white font-[family-name:var(--font-space-grotesk)]">
                Create Account
              </h2>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="register-username"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                  >
                    Username <span aria-hidden="true">*</span>
                    <span className="sr-only">(required)</span>
                  </label>
                  <input
                    id="register-username"
                    type="text"
                    name="username"
                    placeholder="Username (3-16 characters)"
                    required
                    aria-required="true"
                    maxLength={16}
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus:border-purple-500/50 transition-all text-sm"
                  />
                  <p className="text-xs text-gray-400 dark:text-gray-400">
                    Allowed: letters, numbers, underscore, hyphen
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="register-password"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                  >
                    Password <span aria-hidden="true">*</span>
                    <span className="sr-only">(required)</span>
                  </label>
                  <input
                    id="register-password"
                    type="password"
                    name="password"
                    placeholder="Password (8+ characters)"
                    required
                    aria-required="true"
                    minLength={8}
                    aria-describedby="register-password-requirements"
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus:border-purple-500/50 transition-all text-sm"
                  />
                  <div
                    id="register-password-requirements"
                    className="p-3 rounded-xl bg-red-500/10 border border-red-500/20"
                  >
                    <p className="mb-1 text-xs font-semibold text-red-500">
                      Password requirements:
                    </p>
                    <ul className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-red-400/80">
                      <li>8+ characters</li>
                      <li>One uppercase</li>
                      <li>One lowercase</li>
                      <li>One number</li>
                      <li>One special character</li>
                    </ul>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="register-email"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                  >
                    Email (optional)
                  </label>
                  <input
                    id="register-email"
                    type="email"
                    name="email"
                    placeholder="Email (optional)"
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus:border-purple-500/50 transition-all text-sm"
                  />
                  <div className="p-3 rounded-xl bg-orange-500/10 border border-orange-500/30 animate-pulse">
                    <p className="text-xs font-semibold text-orange-500 flex items-center gap-1.5">
                      <span>Warning:</span>
                      Without an email, there is no way to recover your account if you forget your password.
                    </p>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-300 text-sm"
                  >
                    {error}
                  </div>
                )}

                <div className="flex justify-center">
                  {captchaReady ? (
                    <HCaptcha
                      key={pathname}
                      ref={captchaRef}
                      sitekey={process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY || ""}
                      onVerify={handleCaptchaVerify}
                      theme="dark"
                    />
                  ) : (
                    <div className="flex items-center justify-center p-4" role="status">
                      <span className="sr-only">Loading captcha…</span>
                      <div className="w-5 h-5 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
                      <span className="ml-2 text-sm text-gray-600 dark:text-gray-400" aria-hidden="true">Loading captcha...</span>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-semibold text-sm transition-all duration-200 shadow-lg shadow-purple-500/25 hover:shadow-purple-500/40 disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-400"
                >
                  {loading ? (
                    <span className="flex items-center justify-center gap-2">
                      <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                      </svg>
                      Creating account...
                    </span>
                  ) : (
                    "Register"
                  )}
                </button>

                <div className="relative my-4">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-gray-200 dark:border-white/10" />
                  </div>
                  <div className="relative flex justify-center text-sm">
                    <span className="px-3 bg-white dark:bg-[#0a0a0a] text-gray-400">
                      or
                    </span>
                  </div>
                </div>

                <div className="flex gap-2">
                  <div className="flex-1 [&>button]:w-full">
                    <DiscordButton
                      text="Register with Discord"
                      variant="register"
                      disabled={loading}
                    />
                  </div>

                  <div className="flex-1 [&>button]:w-full">
                    <GitHubButton
                      text="Register with GitHub"
                      variant="register"
                      disabled={loading}
                    />
                  </div>
                </div>
              </form>
            </div>

            <div>
              <h2 className="text-2xl font-bold mb-6 text-gray-900 dark:text-white font-[family-name:var(--font-space-grotesk)]">
                Registered users can:
              </h2>
              <ul className="space-y-3">
                {[
                  "Access your own uploads",
                  "Create favorites",
                  "Write comments",
                  "Delete your own comments",
                  "Up/downvoting of posts",
                  "History of up- and downvoted posts",
                  "Create and edit tags",
                  "View, upload & edit sketchy/unsafe content",
                ].map((item) => (
                  <li key={item} className="flex items-center gap-3 text-sm text-gray-600 dark:text-gray-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-purple-500 flex-shrink-0" />
                    {item}
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-xs text-gray-400 dark:text-gray-500">
                Anonymous visitors can browse, upload safe content and comment. Sketchy and unsafe
                content requires a login — registering is free and unlocks it instantly.
              </p>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-gray-200/50 dark:border-white/10">
            <p className="text-xs text-gray-400 dark:text-gray-400 text-center">
              By creating an account, you are agreeing to the{' '}
              <Link href="/rules" className="text-purple-500 hover:text-purple-400 transition-colors">Rules</Link>
              {' '}&middot;{' '}
              <Link href="/terms" className="text-purple-500 hover:text-purple-400 transition-colors">Terms</Link>
              {' '}&middot;{' '}
              <Link href="/help" className="text-purple-500 hover:text-purple-400 transition-colors">Help</Link>
            </p>
          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}

