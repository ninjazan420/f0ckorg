import RegisterClient from "./RegisterClient";
import { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Register",
  description:
    "Create a free f0ck.org account to comment, follow tags and unlock sketchy and unsafe content.",
  robots: {
    index: true,
    follow: true,
  },
  alternates: { canonical: `${siteConfig.url}/register` },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

export default async function Register({
  searchParams,
}: {
  searchParams?: Promise<{ callbackUrl?: string }>;
}) {
  const params = (await searchParams) ?? {};
  // Same-origin paths only: an absolute URL here would be an open redirect.
  const callbackUrl = /^\/[^/\\]/.test(params.callbackUrl ?? "")
    ? params.callbackUrl
    : undefined;

  return <RegisterClient callbackUrl={callbackUrl} />;
}
