import type { Metadata } from "next";

// Private, auth-gated route rendered by a client page: metadata must be
// declared in a server layout because client pages cannot export metadata.
export const metadata: Metadata = {
  title: "Notifications",
  description: "Your notifications on f0ck.org",
  robots: {
    index: false,
    follow: false,
  },
};

export default function NotificationsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
