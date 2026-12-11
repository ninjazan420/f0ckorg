"use client";

import { useSession } from "next-auth/react";
import { toast } from "sonner";
import DiscordButton from "@/components/DiscordButton";
import GitHubButton from "@/components/GitHubButton";

interface UserInfo {
  hasPassword: boolean;
  discordId: string | null;
  githubId: string | null;
}

interface SecurityIntegrationsProps {
  userInfo: UserInfo;
  setUserInfo: (userInfo: UserInfo | ((prev: UserInfo) => UserInfo)) => void;
}

function DiscordIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="white" aria-hidden="true">
      <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515a.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0a12.64 12.64 0 0 0-.617-1.25a.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057a19.9 19.9 0 0 0 5.993 3.03a.078.078 0 0 0 .084-.028a14.09 14.09 0 0 0 1.226-1.994a.076.076 0 0 0-.041-.106a13.107 13.107 0 0 1-1.872-.892a.077.077 0 0 1-.008-.128a10.2 10.2 0 0 0 .372-.292a.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127a12.299 12.299 0 0 1-1.873.892a.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028a19.839 19.839 0 0 0 6.002-3.03a.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419c0-1.333.956-2.419 2.157-2.419c1.21 0 2.176 1.096 2.157 2.42c0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419c0-1.333.955-2.419 2.157-2.419c1.21 0 2.176 1.096 2.157 2.42c0 1.333-.946 2.418-2.157 2.418z" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="white" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.72-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .96-.31 3.15 1.18a10.9 10.9 0 0 1 5.74 0c2.19-1.49 3.15-1.18 3.15-1.18.62 1.59.23 2.76.11 3.05.73.81 1.18 1.83 1.18 3.09 0 4.41-2.69 5.38-5.25 5.66.41.35.77 1.05.77 2.12 0 1.53-.01 2.76-.01 3.14 0 .3.2.67.8.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

export function SecurityIntegrations({
  userInfo,
  setUserInfo,
}: SecurityIntegrationsProps) {
  const { data: session, update: updateSession } = useSession();

  const handleUnlinkDiscord = async () => {
    try {
      const response = await fetch("/api/user/link-discord", {
        method: "DELETE",
      });
      if (response.ok) {
        await updateSession();
        setUserInfo((prev) => ({ ...prev, discordId: null }));
        toast.success("Discord account unlinked successfully");
      } else {
        toast.error("Failed to unlink Discord account");
      }
    } catch (error) {
      toast.error("Failed to unlink Discord account");
    }
  };

  const handleUnlinkGitHub = async () => {
    try {
      const response = await fetch("/api/user/link-github", {
        method: "DELETE",
      });
      if (response.ok) {
        await updateSession();
        setUserInfo((prev) => ({ ...prev, githubId: null }));
        toast.success("GitHub account unlinked successfully");
      } else {
        toast.error("Failed to unlink GitHub account");
      }
    } catch (error) {
      toast.error("Failed to unlink GitHub account");
    }
  };

  return (
    <div className="p-6 rounded-2xl backdrop-blur-sm bg-white/50 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800">
      <h3 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-gray-400">
        Login and Connections
      </h3>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-5">
        How you sign in. Connect Discord for one-click login, or use email with
        a password.
      </p>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Discord connection */}
        <div>
          <p className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
            Discord
          </p>
          {userInfo.discordId ? (
            <div className="flex items-center justify-between gap-3 p-4 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-10 bg-[#5865F2] rounded-full flex items-center justify-center overflow-hidden shrink-0">
                  <DiscordIcon />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-green-800 dark:text-green-200">
                    Discord Connected
                  </p>
                  <p className="text-xs text-green-600 dark:text-green-400 truncate">
                    {session?.user?.name || "Discord User"}
                  </p>
                </div>
              </div>
              <button
                onClick={handleUnlinkDiscord}
                className="px-3 py-1 text-xs bg-red-100 hover:bg-red-200 dark:bg-red-900/30 dark:hover:bg-red-900/50 text-red-700 dark:text-red-300 rounded-md transition-colors shrink-0"
              >
                Unlink
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-10 bg-gray-400 rounded-full flex items-center justify-center overflow-hidden shrink-0">
                  <DiscordIcon />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    Discord Not Connected
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Link your Discord account for easier login
                  </p>
                </div>
              </div>
              <div className="w-fit shrink-0">
                <DiscordButton text="Link" variant="link" disabled={false} />
              </div>
            </div>
          )}
        </div>

        {/* GitHub connection */}
        <div>
          <p className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
            GitHub
          </p>
          {userInfo.githubId ? (
            <div className="flex items-center justify-between gap-3 p-4 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-10 bg-[#24292f] rounded-full flex items-center justify-center overflow-hidden shrink-0">
                  <GitHubIcon />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-green-800 dark:text-green-200">
                    GitHub Connected
                  </p>
                  <p className="text-xs text-green-600 dark:text-green-400 truncate">
                    {(session?.user as { githubUsername?: string })?.githubUsername || "GitHub User"}
                  </p>
                </div>
              </div>
              <button
                onClick={handleUnlinkGitHub}
                className="px-3 py-1 text-xs bg-red-100 hover:bg-red-200 dark:bg-red-900/30 dark:hover:bg-red-900/50 text-red-700 dark:text-red-300 rounded-md transition-colors shrink-0"
              >
                Unlink
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-10 bg-gray-400 rounded-full flex items-center justify-center overflow-hidden shrink-0">
                  <GitHubIcon />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    GitHub Not Connected
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Link your GitHub account for easier login
                  </p>
                </div>
              </div>
              <div className="w-fit shrink-0">
                <GitHubButton text="Link" variant="link" disabled={false} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
