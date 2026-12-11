"use client";

import { useMemo } from "react";

interface ObfuscatedEmailProps {
  user?: string;
  domain?: string;
  label?: string;
  className?: string;
}

/**
 * Email shown to humans, hidden from naive scrapers: the address is
 * assembled client-side only, so static HTML/crawlers never see the
 * full "user@domain" string. Screen readers get a proper mailto link.
 */
export function ObfuscatedEmail({
  user = "admin",
  domain = "f0ck.org",
  label,
  className = "",
}: ObfuscatedEmailProps) {
  const address = useMemo(
    () => [user, String.fromCharCode(64), domain].join(""),
    [user, domain],
  );
  return (
    <a
      href={`mailto:${address}`}
      aria-label={`Email ${label ?? address}`}
      className={className}
    >
      {label ?? (
        <>
          {user} [at] {domain.replace(".", " [dot] ")}
        </>
      )}
    </a>
  );
}
