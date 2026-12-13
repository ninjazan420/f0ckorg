"use client";

import { useState, useEffect, useRef } from "react";
import { useSession } from "next-auth/react";

/**
 * Age-gate cookie, mirrored server-side in `src/lib/content-access.ts`
 * (AGE_VERIFICATION_COOKIE). It is written here so the server can finally see
 * the consent that used to live only in localStorage: an age-verified
 * anonymous visitor may read "safe" + "sketchy".
 *
 * The names are duplicated instead of imported because content-access is a
 * server-only module (next/headers) and must not enter the client bundle.
 */
const AGE_COOKIE_NAME = "f0ck_age_ok";
const AGE_COOKIE_VALUE = "1";
const AGE_COOKIE_MAX_AGE = 31536000; // one year, in seconds

/** Reads consent from either source (cookie first, localStorage fallback). */
function hasAgeConsent(): boolean {
  const fromCookie = document.cookie
    .split(";")
    .some((entry) => entry.trim() === `${AGE_COOKIE_NAME}=${AGE_COOKIE_VALUE}`);
  if (fromCookie) return true;
  return localStorage.getItem("f0ck_age_verified") !== null;
}

/** Persists consent in the cookie (server-readable) and localStorage (legacy). */
function storeAgeConsent(): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${AGE_COOKIE_NAME}=${AGE_COOKIE_VALUE}; path=/; max-age=${AGE_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
  localStorage.setItem("f0ck_age_verified", "true");
}

/**
 * Crawlers and automated browsers must not be shown the consent dialog.
 *
 * Google renders the page (WRS) as an anonymous visitor, sees a full-screen
 * "Age Verification Required" modal and classifies the URL as a soft 404 —
 * measured 2026-12-13 on /user/ninja and many /tag/ pages. The page content is
 * identical for them; only this UI overlay is skipped, so this is not cloaking
 * (nothing else differs). Human visitors keep the gate exactly as before.
 */
const AUTOMATED_VISITOR_PATTERN =
  /(bot\b|crawler|spider|slurp|archiver|facebookexternalhit|embedly|quora link preview|bitlybot|skypeuripreview|nuzzel|vkshare|w3c_validator|google-inspectiontool|googleother|mediapartners-google|adsbot-google|feedfetcher|apis-google|storebot-google|bingpreview|yandex|baidu|sogou|exabot|ia_archiver|lighthouse|headlesschrome)/i;

function isAutomatedVisitor(): boolean {
  if (typeof navigator === "undefined") return false;
  // WebDriver is only true for automated browsers (Google's renderer included).
  if (navigator.webdriver === true) return true;
  return AUTOMATED_VISITOR_PATTERN.test(navigator.userAgent || "");
}

export function AgeVerificationBanner() {
  const [showBanner, setShowBanner] = useState(false);
  const { data: session, status } = useSession();
  const panelRef = useRef<HTMLDivElement>(null);

  // Blocking dialog with no dismiss path: keep Tab inside it so keyboard
  // users cannot tab into the obscured page behind the overlay.
  useEffect(() => {
    if (!showBanner) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showBanner]);

  useEffect(() => {
    if (status === "loading") return;

    // Crawlers/automation: never show the gate (soft-404 fix, see above).
    if (isAutomatedVisitor()) {
      setShowBanner(false);
      return;
    }

    // Authenticated users already passed age verification
    if (session) {
      setShowBanner(false);
      return;
    }

    if (!hasAgeConsent()) {
      setShowBanner(true);
    }
  }, [session, status]);

  const handleAgeConfirmation = (isOver18: boolean) => {
    if (isOver18) {
      storeAgeConsent();
      setShowBanner(false);
    } else {
      // Redirect to child safety website
      window.location.href = "https://www.childnet.com/young-people/";
    }
  };

  if (!showBanner) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 bg-black/80 backdrop-blur-md z-[9999] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="age-verification-title"
      aria-describedby="age-verification-description"
    >
      <div
        ref={panelRef}
        className="bg-gradient-to-br from-purple-600 to-purple-800 rounded-xl p-8 max-w-md w-full text-center shadow-2xl border border-white/10"
      >
        <h2
          id="age-verification-title"
          className="text-white text-xl font-semibold mb-4 drop-shadow-md"
        >
          Age Verification Required
        </h2>
        <p
          id="age-verification-description"
          className="text-white/90 text-base leading-relaxed mb-8"
        >
          This website contains content that may not be suitable for minors. You
          must be 18 years or older to access this site.
        </p>

        <div className="flex flex-col gap-4 sm:flex-row">
          <button
            type="button"
            autoFocus
            onClick={() => handleAgeConfirmation(true)}
            className="relative flex-1 px-6 py-3.5 border-none rounded-xl text-base font-medium cursor-pointer overflow-hidden transition-all duration-300 bg-gradient-to-br from-emerald-500 to-emerald-700 text-white shadow-lg shadow-emerald-500/40 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-emerald-500/60 active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            I am 18 or older
          </button>

          <button
            type="button"
            onClick={() => handleAgeConfirmation(false)}
            className="relative flex-1 px-6 py-3.5 border-none rounded-xl text-base font-medium cursor-pointer overflow-hidden transition-all duration-300 bg-gradient-to-br from-red-500 to-red-700 text-white shadow-lg shadow-red-500/40 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-red-500/60 active:translate-y-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            I am under 18
          </button>
        </div>

        <div className="bg-white/10 rounded-lg p-4 mt-4 border border-white/20">
          <p className="text-white/80 text-sm m-0 leading-tight">
            <span aria-hidden="true">🔒</span> We care about your safety. The
            internet can be a fun place, but also dangerous. Learn how to
            protect yourself and others.
          </p>
        </div>
      </div>
    </div>
  );
}
