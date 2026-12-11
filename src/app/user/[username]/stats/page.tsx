import type { Metadata } from "next";
import { StatsView } from "@/components/StatsView";

// Public aggregate statistics for a foreign profile (never indexed).
export const metadata: Metadata = {
  title: "Statistics",
  robots: { index: false, follow: false },
};

export default async function UserStatsPage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await params;
  return <StatsView username={username} />;
}
