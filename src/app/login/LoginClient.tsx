"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { signIn } from "next-auth/react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import HCaptcha from "@hcaptcha/react-hcaptcha";
import { Footer } from "@/components/Footer";
import { RandomLogo } from "@/components/RandomLogo";
import { StatusBanner } from "@/components/StatusBanner";
import DiscordButton from "@/components/DiscordButton";
import GitHubButton from "@/components/GitHubButton";

interface LoginClientProps {
  registered?: boolean;
}

export default function LoginClient({ registered }: LoginClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showLoginBanner, setShowLoginBanner] = useState(false);
  const [stayLoggedIn, setStayLoggedIn] = useState(false);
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
      setCaptchaReady(true); // Force render after timeout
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

    if (loading) return;

    setLoading(true);
    setError(null);

    try {
      const formData = new FormData(e.currentTarget);
      const username = formData.get("username") as string;
      const password = formData.get("password") as string;

      if (!username || !password) {
        setError("Please fill in all fields");
        setLoading(false);
        return;
      }

      if (username.length > 50 || password.length > 100) {
        setError("Invalid input length");
        setLoading(false);
        return;
      }

      if (!captchaToken) {
        setError("Please complete the captcha");
        setLoading(false);
        return;
      }

      // The captcha is verified server-side inside the credentials provider.
      // hCaptcha tokens are single use, so no pre-flight call to
      // /api/auth/hcaptcha here — that would consume the token and make the
      // real login fail.
      const res = await signIn("credentials", {
        username,
        password,
        hcaptchaToken: captchaToken,
        redirect: false,
        callbackUrl: "/",
        stayLoggedIn: stayLoggedIn.toString(),
      });

      if (res?.error) {
        console.error("Login error:", res.error);
        // The token was (or may have been) consumed by the verification
        // attempt, so always hand the user a fresh widget.
        setCaptchaToken(null);
        captchaRef.current?.resetCaptcha();
        setError(
          /captcha/i.test(res.error)
            ? "Captcha verification failed. Please try again."
            : res.error,
        );
        setLoading(false);
      } else if (res?.ok) {
        try {
          setShowLoginBanner(true);
          const params = new URLSearchParams(window.location.search);
          const callbackUrl = params.get("callbackUrl");
          // Only same-origin destinations are allowed after login. Parsing the
          // value as a URL relative to the current origin and comparing the
          // origin rejects absolute, protocol-relative and javascript: targets
          // instead of relying on a path prefix check.
          let targetUrl = "/";
          if (callbackUrl) {
            try {
              const parsed = new URL(callbackUrl, window.location.origin);
              if (parsed.origin === window.location.origin) {
                targetUrl = `${parsed.pathname}${parsed.search}${parsed.hash}`;
              }
            } catch {
              targetUrl = "/";
            }
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
          window.location.href = targetUrl;
        } catch (redirectError) {
          console.error("Redirect error:", redirectError);
          setError("Error during redirect. Please try again.");
          setLoading(false);
        }
      } else {
        setError("Login failed. Please try again.");
        setLoading(false);
      }
    } catch (err) {
      console.error("Unexpected error:", err);
      setError("An unexpected error occurred");
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <StatusBanner show={showLoginBanner} message="Logging in..." />
      <StatusBanner
        show={!!registered}
        message="Registration successful! Please log in."
        type="default"
      />
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <div className="rounded-2xl bg-white/50 dark:bg-white/5 border border-gray-200/50 dark:border-white/10 backdrop-blur-sm p-6 md:p-8">
          <div className="max-w-md mx-auto">
            <h2 className="text-2xl font-bold mb-6 text-gray-900 dark:text-white font-[family-name:var(--font-space-grotesk)]">
              Welcome back
            </h2>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="login-username"
                  className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  Username <span aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <input
                  id="login-username"
                  type="text"
                  name="username"
                  placeholder="Username"
                  className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus:border-purple-500/50 transition-all text-sm"
                  required
                  aria-required="true"
                  autoComplete="username"
                  maxLength={50}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                >
                  Password <span aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <input
                  id="login-password"
                  type="password"
                  name="password"
                  placeholder="Password"
                  className="w-full px-4 py-2.5 rounded-xl border border-gray-200 dark:border-white/10 bg-white dark:bg-white/5 text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus:border-purple-500/50 transition-all text-sm"
                  required
                  aria-required="true"
                  autoComplete="current-password"
                  maxLength={100}
                />
              </div>

              <div className="flex justify-between items-center">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    id="stayLoggedIn"
                    checked={stayLoggedIn}
                    onChange={(e) => setStayLoggedIn(e.target.checked)}
                    className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-purple-600 focus-visible:ring-2 focus-visible:ring-purple-500 dark:bg-gray-700 transition-colors"
                  />
                  <span className="text-sm text-gray-600 dark:text-gray-400">
                    Stay logged in
                  </span>
                </label>
                <Link
                  href="/forgot-password"
                  className="text-sm text-purple-500 hover:text-purple-400 transition-colors"
                >
                  Forgot password?
                </Link>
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
                className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-semibold text-sm transition-all duration-200 shadow-lg shadow-purple-500/25 hover:shadow-purple-500/40 disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none"
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                    </svg>
                    Logging in...
                  </span>
                ) : (
                  "Login"
                )}
              </button>

              <div className="relative my-4">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-gray-200 dark:border-white/10" />
                </div>
                <div className="relative flex justify-center text-sm">
                  <span className="px-3 bg-white dark:bg-[#0a0a0a] text-gray-600 dark:text-gray-400">
                    or
                  </span>
                </div>
              </div>

              <div className="flex gap-2">
                <div className="flex-1 [&>button]:w-full">
                  <DiscordButton
                    text="Login with Discord"
                    variant="login"
                    disabled={loading}
                  />
                </div>

                <div className="flex-1 [&>button]:w-full">
                  <GitHubButton
                    text="Login with GitHub"
                    variant="login"
                    disabled={loading}
                  />
                </div>
              </div>
            </form>

            <div className="mt-6 space-y-3 text-center">
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Do not have an account?{' '}
                <Link
                  href="/register"
                  className="text-purple-500 hover:text-purple-400 font-medium transition-colors"
                >
                  Register here
                </Link>
              </p>
              <p className="text-xs text-gray-600 dark:text-gray-400">
                By logging in, you agree to the{' '}
                <Link href="/rules" className="text-purple-600 dark:text-purple-400 hover:underline">Rules</Link>
                {' '}&middot;{' '}
                <Link href="/terms" className="text-purple-600 dark:text-purple-400 hover:underline">Terms</Link>
                {' '}&middot;{' '}
                <Link href="/help" className="text-purple-600 dark:text-purple-400 hover:underline">Help</Link>
              </p>
            </div>
          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}

