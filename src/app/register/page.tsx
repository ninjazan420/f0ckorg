import RegisterClient from "./RegisterClient";
import { siteConfig, generateMetadata as buildMetadata } from "../metadata";

export const metadata = buildMetadata({
  title: "Create a Free Account",
  description:
    "Join f0ck.org for free: comment, follow tags, save favorites and build pools. Register with username or social login - no email required.",
  canonicalUrl: `${siteConfig.url}/register`,
});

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
