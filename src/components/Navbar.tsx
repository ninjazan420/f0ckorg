"use client";

import { useSession, signOut } from "next-auth/react";
import Link from "next/link";
import { StatusBanner } from "./StatusBanner";
import { useState, useEffect } from "react";
import { usePageMeta } from "@/context/PageMetaContext";
import Image from "next/image";
import { NotificationBell } from "./NotificationBell";
import { PremiumAvatar } from "@/components/PremiumAvatar";
import { PremiumUsername } from "@/components/PremiumUsername";
import { usePremiumSettings } from "@/hooks/usePremiumSettings";

type MenuItem = {
  label: string;
} & (
  | { type: "link"; href: string; /** Accent styling for high-priority links. */ accent?: boolean }
  | { type: "button"; onClick: () => void }
  | { type: "avatar"; component: React.ReactNode }
);

export const Navbar = () => {
  const { data: session, status, update: updateSession } = useSession();
  const isAuthenticated = status === "authenticated";
  const premiumSettings = usePremiumSettings();
  const [showLogoutBanner, setShowLogoutBanner] = useState(false);
  const [showSuccessLogout, setShowSuccessLogout] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [avatarKey, setAvatarKey] = useState(0);

  // Import der Seitenmetadaten
  const { title, description } = usePageMeta();

  // Improved Avatar update listener
  useEffect(() => {
    const handleAvatarUpdate = async (event: Event) => {
      const customEvent = event as CustomEvent;
      const newAvatarUrl = customEvent.detail?.newAvatarUrl;
      const timestamp = customEvent.detail?.timestamp;

      // Force immediate avatar rerender with new key
      setAvatarKey((prev) => prev + 1);

      // Update session with the new avatar URL
      try {
        if (session?.user) {
          await updateSession({
            ...session,
            user: {
              ...session.user,
              avatar: newAvatarUrl,
            },
          });
        }

        // Force multiple rerenders to ensure the change is visible
        setTimeout(() => {
          setAvatarKey((prev) => prev + 1);
        }, 100);

        setTimeout(() => {
          setAvatarKey((prev) => prev + 1);
        }, 500);
      } catch (error) {
        console.error("Failed to update session in navbar:", error);
      }
    };

    // Add event listener for avatar updates
    window.addEventListener("avatar-updated", handleAvatarUpdate);

    // Cleanup function to remove event listener
    return () => {
      window.removeEventListener("avatar-updated", handleAvatarUpdate);
    };
  }, [updateSession, session]);

  // Close menu when page changes
  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [title]);

  const leftMenuItems: MenuItem[] = [
    { type: "link", label: "Home", href: "/" },
    { type: "link", label: "Posts", href: "/posts" },
    { type: "link", label: "Upload", href: "/upload" },
    { type: "link", label: "Comments", href: "/comments" },
    { type: "link", label: "Tags", href: "/tags" },
    { type: "link", label: "Pools", href: "/pools" },
    { type: "link", label: "Users", href: "/users" },
  ];

  // Common menu items for all users. `Contact` is intentionally last and
  // visually accented: the ticket system is the single official contact
  // channel (no public e-mail address), so it must be one tap away on both
  // the desktop bar and the mobile menu.
  const commonMenuItems: MenuItem[] = [
    { type: "link", label: "Help", href: "/help" },
    { type: "link", label: "Rules", href: "/rules" },
    { type: "link", label: "Settings", href: "/settings" },
    { type: "link", label: "Premium", href: "/premium" },
    { type: "link", label: "Contact", href: "/contact", accent: true },
  ];

  const handleLogout = async () => {
    try {
      setShowLogoutBanner(true);
      await signOut({
        redirect: false,
      });
      window.location.href = "/";
    } catch (error) {
      console.error("Logout error:", error);
    } finally {
      setShowLogoutBanner(false);
      setShowSuccessLogout(true);
    }
  };

  const truncateUsername = (username: string | undefined | null): string => {
    if (!username) return "User";
    return username.length > 12 ? username.substring(0, 12) + "..." : username;
  };

  // Right-side (desktop) nav link class. `accent` marks high-priority links
  // such as Contact — the ticket system is the only official contact channel,
  // so it gets a subtle purple pill instead of shouting with a solid button.
  const rightLinkClass = (accent?: boolean) =>
    accent
      ? "font-[family-name:var(--font-space-grotesk)] text-[1em] font-semibold text-purple-600 dark:text-purple-400 rounded-full bg-purple-500/10 px-2.5 py-0.5 hover:bg-purple-500/20 transition-colors"
      : "font-[family-name:var(--font-space-grotesk)] text-[1em] hover:text-gray-600 dark:hover:text-gray-300 transition-colors";

  // Same idea inside the mobile dropdown ("More Links" list).
  const mobileLinkClass = (accent?: boolean) =>
    accent
      ? "text-purple-600 dark:text-purple-400 font-semibold bg-purple-500/10"
      : "";

  const loggedInUsername = session?.user?.username ?? session?.user?.name;
  const avatarAlt = loggedInUsername
    ? `${loggedInUsername}'s avatar`
    : "Your avatar";
  const isPrivileged =
    premiumSettings.isPremium ??
    ["premium", "admin", "moderator"].includes(session?.user?.role || "");

  const cleanPageTitle = (title: string | undefined): string => {
    if (!title) return "f0ck.org";

    // Remove complete domain names (e.g. example.com, site.co.uk, etc.)
    const domainPattern = /\b[a-z0-9]+([-.]{1}[a-z0-9]+)*\.[a-z]{2,}(\s|\b)/gi;
    const withoutDomains = title.replace(domainPattern, "");

    // Clean up multiple spaces and trim the result
    const cleaned = withoutDomains.replace(/\s+/g, " ").trim();
    // Use original title if nothing remains after domain removal
    return cleaned || title;
  };

  const getAuthMenuItems = (): MenuItem[] => {
    if (isAuthenticated) {
      // Reorder - Avatar to the far right
      return [
        ...(session?.user?.role &&
        ["moderator", "admin"].includes(session.user.role)
          ? [{ type: "link" as const, label: "Mod", href: "/moderation" }]
          : []),
        { type: "link" as const, label: "Messages", href: "/messages" },
        ...commonMenuItems,
        {
          type: "button",
          label: "Logout",
          onClick: handleLogout,
        },
        // Move avatar to the end
        {
          type: "avatar",
          label: "Avatar",
          component: (
            <div className="flex items-center gap-2 ml-2">
              <PremiumAvatar
                src={session?.user?.avatar || null}
                alt={avatarAlt}
                size={24}
                isPremium={isPrivileged}
                frame={premiumSettings?.avatarFrame as any}
              />
              <Link href="/account" className="font-[family-name:var(--font-space-grotesk)]">
                <PremiumUsername
                  username={truncateUsername(session?.user?.username)}
                  isPremium={isPrivileged}
                  nicknameStyle={premiumSettings?.nicknameStyle as any}
                  font={premiumSettings?.font}
                />
              </Link>
              <NotificationBell />
            </div>
          ),
        },
      ];
    } else {
      return [
        ...commonMenuItems,
        { type: "link", label: "Login", href: "/login" },
        { type: "link", label: "Register", href: "/register" },
      ];
    }
  };

  const toggleMobileMenu = () => {
    setIsMobileMenuOpen(!isMobileMenuOpen);
  };

  // All mobile menu items (left + right)
  const allMobileMenuItems = [...leftMenuItems, ...getAuthMenuItems()];

  return (
    <>
      <StatusBanner
        show={showLogoutBanner}
        message="Logging out..."
        type="default"
      />
      <StatusBanner
        show={showSuccessLogout}
        message="Successfully logged out!"
        type="success"
      />
      <nav className="w-full border-b border-gray-200 dark:border-gray-800 relative z-20" aria-label="Main navigation">
        {/* Desktop Navbar - switched purely by CSS breakpoint (lg).
            A JS width check must NOT decide this: the desktop bar is wider
            than a phone, so if it renders first the mobile browser stretches
            its layout viewport to fit, window.innerWidth then reads ~1024+,
            and the JS "mobile?" measurement locks itself into desktop mode
            for good (a phone fires no resize event). CSS cannot be fooled
            that way, because the desktop bar is display:none below lg. */}
        <div className="container mx-auto px-4 h-[36.8px] hidden lg:block">
          <div className="flex items-center justify-between h-full">
            <ul className="flex items-center gap-6 list-none p-0 m-0">
              {leftMenuItems.map((item) => {
                if (item.type !== "link") return null;
                const isHomeLink = item.href === "/";
                return (
                  <li key={item.label}>
                    <Link
                      href={item.href}
                      className={
                        isHomeLink
                          ? "font-[family-name:var(--font-space-grotesk)] text-[1em] bg-gradient-to-r from-purple-400 via-pink-500 to-purple-600 bg-clip-text text-transparent hover:opacity-80 transition-opacity"
                          : "font-[family-name:var(--font-space-grotesk)] text-[1em] hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                      }
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>

            <ul className="flex items-center gap-6 list-none p-0 m-0">
              {getAuthMenuItems().map((item) => {
                switch (item.type) {
                  case "avatar":
                    return (
                      <li key={item.label} className="flex items-center">
                        {item.component}
                      </li>
                    );
                  case "button":
                    return (
                      <li key={item.label}>
                        <button
                          type="button"
                          onClick={item.onClick}
                          className="font-[family-name:var(--font-space-grotesk)] text-[1em] hover:text-gray-600 dark:hover:text-gray-300 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
                        >
                          {item.label}
                        </button>
                      </li>
                    );
                  case "link":
                    return (
                      <li key={item.label}>
                        <Link
                          href={item.href}
                          className={rightLinkClass(item.accent)}
                        >
                          {item.label}
                        </Link>
                      </li>
                    );
                }
              })}
            </ul>
          </div>
        </div>

        {/* Mobile Navbar */}
        <div
          className="container mx-auto px-4 h-14 flex items-center lg:hidden"
        >
          {/* Burger icon */}
          <button
            type="button"
            onClick={toggleMobileMenu}
            className="w-8 h-8 flex flex-col justify-center items-center gap-[5px] rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
            aria-label="Toggle menu"
            title="Menu"
            aria-expanded={isMobileMenuOpen}
            aria-controls="mobile-menu"
          >
            <span
              className={`block h-[2px] w-5 bg-current transition-transform duration-300 ${isMobileMenuOpen ? "transform rotate-45 translate-y-[6px]" : ""}`}
            ></span>
            <span
              className={`block h-[2px] w-5 bg-current transition-opacity duration-300 ${isMobileMenuOpen ? "opacity-0" : ""}`}
            ></span>
            <span
              className={`block h-[2px] w-5 bg-current transition-transform duration-300 ${isMobileMenuOpen ? "transform -rotate-45 -translate-y-[6px]" : ""}`}
            ></span>
          </button>

          {/* Page title and description (mobile) — a banner label, not a
              page heading (the page owns its single <h1>). */}
          <div className="flex-grow flex justify-center overflow-hidden">
            <div className="max-w-[60%] text-center overflow-hidden">
              <p className="text-base font-[family-name:var(--font-space-grotesk)] truncate">
                f0ck.org - Anonymous Imageboard
              </p>
              <p className="text-xs text-gray-600 dark:text-gray-400 truncate">
                {cleanPageTitle(title)}
              </p>
            </div>
          </div>

          {/* User avatar mit NotificationBell (if logged in) */}
          {isAuthenticated && (
            <div className="flex items-center gap-2 flex-shrink-0 ml-2">
              <NotificationBell />
              <Link
                href="/account"
                aria-label={`Account of ${session?.user?.username ?? "user"}`}
              >
                <PremiumAvatar
                  src={session?.user?.avatar || null}
                  alt={avatarAlt}
                  size={32}
                  isPremium={isPrivileged}
                  frame={premiumSettings?.avatarFrame as any}
                />
              </Link>
            </div>
          )}
        </div>

        {/* Mobile menu dropdown - always in the DOM, but hidden above lg so
            the burger (and the dropdown) exist on phones only */}
        <div
          id="mobile-menu"
          className={`absolute w-full bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 shadow-lg transition-[max-height] duration-300 ease-in-out overflow-hidden z-30 lg:hidden ${
            isMobileMenuOpen ? "max-h-[85vh] overflow-y-auto" : "max-h-0"
          }`}
          inert={!isMobileMenuOpen}
          aria-hidden={!isMobileMenuOpen}
        >
            <div className="container mx-auto py-2">
              {/* Avatar area */}
              {isAuthenticated && (
                <div className="flex items-center gap-3 px-4 py-3 mb-2 border-b border-gray-100 dark:border-gray-800">
                  <PremiumAvatar
                    src={session?.user?.avatar || null}
                    alt={avatarAlt}
                    size={40}
                    isPremium={isPrivileged}
                    frame={premiumSettings?.avatarFrame as any}
                  />
                  <div>
                    <div className="font-[family-name:var(--font-space-grotesk)] font-medium">
                      <PremiumUsername
                        username={truncateUsername(session?.user?.username)}
                        isPremium={isPrivileged}
                        nicknameStyle={premiumSettings?.nicknameStyle as any}
                        font={premiumSettings?.font}
                      />
                    </div>
                    <Link
                      href="/account"
                      className="text-xs text-purple-600 dark:text-purple-400"
                    >
                      Manage profile
                    </Link>
                  </div>
                </div>
              )}

              {/* Main navigation */}
              <div className="px-4 mb-3">
                <h2 className="text-xs uppercase font-medium text-gray-600 dark:text-gray-400 mb-1 ml-1">
                  Navigation
                </h2>
                <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl overflow-hidden">
                  {leftMenuItems.map((item, index) => {
                    if (item.type !== "link") return null;
                    return (
                      <Link
                        key={item.label}
                        href={item.href}
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`flex items-center py-3 px-4 font-[family-name:var(--font-space-grotesk)] text-[1em] hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors ${
                          index < leftMenuItems.length - 1
                            ? "border-b border-gray-100 dark:border-gray-800/60"
                            : ""
                        }`}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>

              {/* Account area */}
              {isAuthenticated ? (
                <div className="px-4 mb-3">
                  <h2 className="text-xs uppercase font-medium text-gray-600 dark:text-gray-400 mb-1 ml-1">
                    Account
                  </h2>
                  <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl overflow-hidden">
                    {/* Private messages live in the desktop right-hand menu; on
                        mobile they belong here, otherwise the feature is only
                        reachable by URL. */}
                    <Link
                      href="/messages"
                      onClick={() => setIsMobileMenuOpen(false)}
                      className={`flex items-center py-3 px-4 font-[family-name:var(--font-space-grotesk)] text-[1em] hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors border-b border-gray-100 dark:border-gray-800/60 ${mobileLinkClass()}`}
                    >
                      Messages
                    </Link>
                    {session?.user?.role &&
                      ["moderator", "admin"].includes(session.user.role) && (
                        <Link
                          href="/moderation"
                          onClick={() => setIsMobileMenuOpen(false)}
                          className="flex items-center py-3 px-4 font-[family-name:var(--font-space-grotesk)] text-[1em] hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors border-b border-gray-100 dark:border-gray-800/60"
                        >
                          Moderation
                        </Link>
                      )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleLogout();
                        setIsMobileMenuOpen(false);
                      }}
                      className="w-full text-left py-3 px-4 font-[family-name:var(--font-space-grotesk)] text-[1em] text-red-600 dark:text-red-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-purple-500"
                    >
                      Logout
                    </button>
                  </div>
                </div>
              ) : (
                <div className="px-4 mb-3">
                  <h2 className="text-xs uppercase font-medium text-gray-600 dark:text-gray-400 mb-1 ml-1">
                    Account
                  </h2>
                  <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl overflow-hidden">
                    <Link
                      href="/login"
                      onClick={() => setIsMobileMenuOpen(false)}
                      className="flex items-center py-3 px-4 font-[family-name:var(--font-space-grotesk)] text-[1em] hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors border-b border-gray-100 dark:border-gray-800/60"
                    >
                      Login
                    </Link>
                    <Link
                      href="/register"
                      onClick={() => setIsMobileMenuOpen(false)}
                      className="flex items-center py-3 px-4 font-[family-name:var(--font-space-grotesk)] text-[1em] hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                    >
                      Register
                    </Link>
                  </div>
                </div>
              )}

              {/* More links */}
              <div className="px-4 mb-3">
                <h2 className="text-xs uppercase font-medium text-gray-600 dark:text-gray-400 mb-1 ml-1">
                  More Links
                </h2>
                <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl overflow-hidden">
                  {commonMenuItems.map((item, index) => {
                    if (item.type !== "link") return null;
                    return (
                      <Link
                        key={item.label}
                        href={item.href}
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={`flex items-center py-3 px-4 font-[family-name:var(--font-space-grotesk)] text-[1em] hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors ${
                          index < commonMenuItems.length - 1
                            ? "border-b border-gray-100 dark:border-gray-800/60"
                            : ""
                        } ${mobileLinkClass(item.accent)}`}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>

              {/* Footer */}
              <div className="px-4 pt-2 pb-4 text-center">
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  &copy; {new Date().getFullYear()} f0ck.org
                </p>
              </div>
            </div>
          </div>

        {/* Overlay to close menu when clicking outside */}
        {isMobileMenuOpen && (
          <div
            className="fixed inset-0 bg-black/20 dark:bg-black/50 z-20"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />
        )}
      </nav>
    </>
  );
};
