import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Help",
  description: "Help center and documentation for f0ck.org",
  alternates: {
    canonical: "https://f0ck.org/help",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function HelpLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
