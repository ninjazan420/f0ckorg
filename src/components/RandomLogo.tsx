"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { getRandomLogo } from "@/lib/utils";
import { usePathname } from "next/navigation";

/** Default shown instantly (before the API responds) and on any failure. */
const DEFAULT_LOGO = "/logos/1.png";

/** Last-resort candidates when /api/logos is unreachable or empty. */
const KNOWN_LOGOS = [
  "/logos/1.png",
  "/logos/2.png",
  "/logos/3.png",
  "/logos/4.png",
  "/logos/5.png",
];

export function RandomLogo() {
  const [logoSrc, setLogoSrc] = useState<string>(DEFAULT_LOGO);
  const [logos, setLogos] = useState<string[]>(KNOWN_LOGOS);
  const [failedSrcs, setFailedSrcs] = useState<string[]>([]);
  const pathname = usePathname();

  useEffect(() => {
    let isMounted = true;

    const loadLogos = async () => {
      try {
        const response = await fetch("/api/logos", { cache: "no-store" });
        if (!response.ok) return;

        const data = (await response.json()) as { logos?: string[] };
        const availableLogos = Array.isArray(data.logos)
          ? data.logos.filter((src) => typeof src === "string" && src.length > 0)
          : [];

        // Empty API response -> keep showing DEFAULT_LOGO with known candidates.
        if (!isMounted || availableLogos.length === 0) return;
        setLogos(availableLogos);
        setFailedSrcs([]);
        setLogoSrc((current) =>
          current === DEFAULT_LOGO ? getRandomLogo(availableLogos) : current,
        );
      } catch {
        // Network/API failure -> DEFAULT_LOGO stays visible, never an empty box.
        console.warn("Failed to load logos, using fallback");
      }
    };

    loadLogos();
    return () => {
      isMounted = false;
    };
  }, []);

  const isHome = pathname === "/";

  const cycleHomeLogo = useCallback(() => {
    if (logos.length > 0) {
      setFailedSrcs([]);
      setLogoSrc(getRandomLogo(logos));
    }
  }, [logos]);

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isHome) {
      e.preventDefault();
      cycleHomeLogo();
    }
  };

  const handleImageError = () => {
    // next/image failed (e.g. file missing in production) -> try next candidate.
    const nextFailed = failedSrcs.includes(logoSrc)
      ? failedSrcs
      : [...failedSrcs, logoSrc];
    setFailedSrcs(nextFailed);
    const remaining = logos.filter((src) => !nextFailed.includes(src));
    if (remaining.length > 0) {
      setLogoSrc(remaining[0]);
    }
  };

  const allFailed = failedSrcs.length >= logos.length;

  // Ultimate fallback: styled wordmark, so the slot is never an empty box.
  if (allFailed) {
    return (
      <Link
        href="/"
        onClick={handleClick}
        aria-label="f0ck.org home"
        className="logo-container flex h-[63px] w-[308px] max-w-full items-center justify-center rounded-xl border border-fuchsia-500/20 bg-gradient-to-r from-fuchsia-500/10 via-purple-500/10 to-indigo-500/10"
      >
        <span className="bg-gradient-to-r from-fuchsia-500 via-purple-400 to-fuchsia-500 bg-clip-text text-4xl font-bold tracking-tight text-transparent">
          f0ck.org
        </span>
      </Link>
    );
  }

  return (
    <Link
      href="/"
      className="logo-container relative block h-[63px] w-[308px] max-w-full"
      onClick={handleClick}
      aria-label={isHome ? "Shuffle logo" : "f0ck.org home"}
      title={isHome ? "Click to shuffle logo" : "f0ck.org"}
    >
      <Image
        key={logoSrc}
        src={logoSrc}
        alt="f0ck.org Logo"
        fill
        sizes="308px"
        priority
        className="object-contain"
        onError={handleImageError}
      />
    </Link>
  );
}
