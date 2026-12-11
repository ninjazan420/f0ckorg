import type { Metadata } from "next";

// Private statistics — never indexed.
export const metadata: Metadata = {
  title: "Statistics",
  robots: { index: false, follow: false },
};

export default function StatsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
