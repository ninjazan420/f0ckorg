import { generateMetadata } from "@/app/metadata";
import { Footer } from "@/components/Footer";
import { RandomLogo } from "@/components/RandomLogo";
import ModerationLiveWall from "./components/PublicLiveWall";

export const metadata = generateMetadata({
  title: "Moderation Log",
  description:
    "Transparent log of moderation actions on f0ck.org. View recent decisions on posts, comments, and users.",
  canonicalUrl: "https://f0ck.org/moderation/public",
});

export default function PublicModerationPage() {
  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <h1 className="text-3xl font-[family-name:var(--font-space-grotesk)] mb-2 text-center text-gray-900 dark:text-gray-100">
          Moderation Log
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-8 text-center max-w-2xl mx-auto">
          Transparent record of moderation decisions. This is a read-only view showing
          actions taken by moderators and admins.
        </p>

        <ModerationLiveWall />
      </div>

      <Footer />
    </div>
  );
}