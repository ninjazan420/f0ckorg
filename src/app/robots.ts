import { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/posts",
          "/post/",
          "/tags",
          "/tag/",
          "/users",
          "/user/",
          "/pools",
          "/pool/",
          "/comments",
          "/moderation/public",
          "/f0ck/",
          "/f0ck/api",
          "/f0ck/blog",
          "/f0ck/changelog",
          "/rules",
          "/terms",
          "/help",
          "/premium",
          "/login",
          "/register",
        ],
        disallow: [
          "/api/",
          "/api",
          "/account/",
          "/admin/",
          "/settings/",
          "/upload/",
          "/embed/",
          "/forgot-password",
          "/reset-password",
          "/notifications",
          "/moderation/dashboard",
          "/moderation/reports",
          "/moderation/users",
        ],
      },
      {
        userAgent: "GPTBot",
        disallow: "/",
      },
      {
        userAgent: "CCBot",
        disallow: "/",
      },
      {
        userAgent: "Google-Extended",
        disallow: "/",
      },
    ],
    sitemap: "https://f0ck.org/sitemap.xml",
  };
}
