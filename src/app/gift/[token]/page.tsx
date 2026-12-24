import type { Metadata } from "next";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { getGiftLinkPreview } from "@/lib/premium-gift-server";
import { GiftClaimClient } from "./GiftClaimClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Premium Gift — f0ck.org",
  description: "Redeem a one-time f0ck.org Premium gift link.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function GiftPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const [preview, session] = await Promise.all([
    getGiftLinkPreview(token),
    getServerSession(authOptions),
  ]);

  return (
    <GiftClaimClient
      token={token}
      preview={preview}
      isSignedIn={Boolean(session?.user)}
      signedInUsername={session?.user?.username || session?.user?.name || null}
    />
  );
}
