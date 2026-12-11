import type { Metadata } from "next";

// Private area — must never be indexed.
export const metadata: Metadata = {
  title: "Upload",
  robots: { index: false, follow: false },
};

export default function UploadLayout({ children }: { children: React.ReactNode }) {
  return children;
}
