import LoginClient from "./LoginClient";
import { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Login",
  description:
    "Login to your f0ck.org account with password, Discord or GitHub.",
  robots: {
    index: true,
    follow: true,
  },
  alternates: { canonical: `${siteConfig.url}/login` },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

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
