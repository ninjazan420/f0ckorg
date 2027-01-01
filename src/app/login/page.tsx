import LoginClient from "./LoginClient";
import { siteConfig, generateMetadata as buildMetadata } from "../metadata";

export const metadata = buildMetadata({
  title: "Login",
  description:
    "Log in to f0ck.org with username and password, Discord or GitHub to comment, follow tags and manage your uploads.",
  canonicalUrl: `${siteConfig.url}/login`,
});

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Warten auf die Auflösung der searchParams
  const params = await searchParams;
  const isRegistered = params?.registered === "true";

  return <LoginClient registered={isRegistered} />;
}
