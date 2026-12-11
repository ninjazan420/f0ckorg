import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import SettingsClient from "./SettingsClient";
import { Metadata } from "next";
import { siteConfig } from "../metadata";

export const metadata: Metadata = {
  title: "Settings",
  description: "Manage your f0ck.org account settings",
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
  },
};

export default async function Settings() {
  const session = await getServerSession(authOptions);
  const userRole = session?.user?.role || "user";
  const validRole = [
    "user",
    "premium",
    "moderator",
    "admin",
    "banned",
  ].includes(userRole)
    ? (userRole as "user" | "premium" | "moderator" | "admin" | "banned")
    : "user";
  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <SettingsClient userRole={validRole} />
    </>
  );
}
