import { redirect } from "next/navigation";
import type { Metadata } from "next";

// Legacy route: redirects to the real changelog page. The canonical points at
// the final destination so search engines consolidate on /f0ck/changelog.
export const metadata: Metadata = {
  alternates: {
    canonical: "https://f0ck.org/f0ck/changelog",
  },
  robots: {
    index: false,
    follow: true,
  },
};

export default function ChangelogRedirectPage() {
  redirect("/f0ck/changelog");
}
