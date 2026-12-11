"use client";

import React from "react";
import { signIn } from "next-auth/react";

interface GitHubButtonProps {
  text?: string;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "login" | "register" | "link";
}

/** Sign-in/link button for the GitHub OAuth provider (same interaction contract as DiscordButton). */
const GitHubButton: React.FC<GitHubButtonProps> = ({
  text = "Continue with GitHub",
  onClick,
  disabled = false,
  variant = "login",
}) => {
  const handleClick = async () => {
    if (onClick) {
      onClick();
    } else if (variant === "link") {
      try {
        window.location.href = "/api/auth/link-github";
      } catch (error) {
        console.error("Error linking GitHub account:", error);
      }
    } else {
      signIn("github", { callbackUrl: "/" });
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={disabled}
      className="relative text-white bg-gradient-to-r from-[#24292f] via-[#3a4149] to-[#6e7781] px-4 py-2 rounded-xl text-sm cursor-pointer border-none flex items-center justify-center gap-2 min-w-[100px] transition-all duration-300 disabled:opacity-60 disabled:cursor-not-allowed before:content-[''] before:absolute before:inset-1 before:bg-[#272727] before:rounded-xl before:transition-opacity before:duration-500 hover:before:opacity-70 disabled:hover:before:opacity-100 after:content-[''] after:absolute after:inset-0 after:bg-gradient-to-r after:from-[#24292f] after:via-[#3a4149] after:to-[#6e7781] after:rounded-xl after:transition-opacity after:duration-500 after:opacity-0 after:blur after:z-0 hover:after:opacity-100 disabled:hover:after:opacity-0 z-10"
    >
      <span className="relative z-10 flex items-center">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.72-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.19-1.49 3.15-1.18 3.15-1.18.62 1.59.23 2.76.11 3.05.73.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.38-5.25 5.66.41.35.77 1.05.77 2.12 0 1.53-.01 2.76-.01 3.14 0 .3.2.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
        </svg>
      </span>
      <span className="text relative z-10">{text}</span>
    </button>
  );
};

export default GitHubButton;
