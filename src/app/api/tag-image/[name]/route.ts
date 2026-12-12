import { ImageResponse } from "next/og";
import React from "react";
import dbConnect from "@/lib/db/mongodb";
import Tag from "@/models/Tag";
import Post from "@/models/Post";
import { decodeTagSegment, normalizeTagName } from "@/lib/tag-relations";
import {
  ratingsQueryFilter,
  readableRatings,
  resolveContentAccess,
} from "@/lib/content-access";
import { tagTypeLabel } from "@/lib/tags-stats";

/**
 * Generated share card for a tag (`1200×630`), used as the OpenGraph/Twitter
 * fallback whenever the tag has no sample post image. Kept small on purpose:
 * tag name, public post count and the site name — it must render in ~1s for
 * crawlers, so it does exactly two queries (tag + count) and nothing else.
 */

export const runtime = "nodejs";

/** Long cache: the card only changes when the tag or its public count does. */
const CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

function displayName(name: string): string {
  return name.replace(/_/g, " ");
}

function card(children: React.ReactElement, status: number = 200) {
  return new ImageResponse(children, {
    width: 1200,
    height: 630,
    headers: {
      "Cache-Control": status === 200 ? CACHE_CONTROL : "no-store",
    },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params;
  const normalized = normalizeTagName(decodeTagSegment(name));

  if (!normalized) {
    return new Response("Not found", { status: 404 });
  }

  try {
    await dbConnect();

    const tag = await Tag.findOne({
      $or: [{ name: normalized }, { id: normalized }],
    }).lean();
    if (!tag) {
      return new Response("Not found", { status: 404 });
    }

    // Same rating scope as the tag page: only posts the viewer may read.
    const access = await resolveContentAccess(request);
    const tagNames = [
      ...new Set([tag.name, tag.id, ...(tag.aliases ?? [])].filter(Boolean)),
    ];
    const postsCount = await Post.countDocuments({
      tags: { $in: tagNames },
      contentRating: ratingsQueryFilter(readableRatings(access)),
    });

    const typeLabel = tagTypeLabel(tag.type);
    const subtitle = `${postsCount.toLocaleString("en-US")} ${
      postsCount === 1 ? "post" : "posts"
    }`;

    return card(
      React.createElement(
        "div",
        {
          style: {
            height: "100%",
            width: "100%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            padding: "64px 72px",
            background:
              "linear-gradient(135deg, #18181b 0%, #1a1a2e 55%, #2e1065 100%)",
            color: "#fafafa",
            fontFamily: "sans-serif",
          },
        },
        // Top row: site name + optional tag type
        React.createElement(
          "div",
          {
            style: {
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 24,
              color: "#a1a1aa",
            },
          },
          React.createElement("div", { style: { display: "flex" } }, "f0ck.org"),
          typeLabel
            ? React.createElement(
                "div",
                {
                  style: {
                    display: "flex",
                    border: "1px solid rgba(168,85,247,0.5)",
                    borderRadius: 999,
                    padding: "6px 20px",
                    fontSize: 20,
                    letterSpacing: 1,
                    color: "#d8b4fe",
                  },
                },
                typeLabel.toUpperCase(),
              )
            : React.createElement("div", { style: { display: "flex" } }, ""),
        ),
        // Tag name + count
        React.createElement(
          "div",
          {
            style: {
              display: "flex",
              flexDirection: "column",
              gap: 18,
            },
          },
          React.createElement(
            "div",
            {
              style: {
                display: "flex",
                fontSize: 96,
                fontWeight: 700,
                lineHeight: 1.05,
                letterSpacing: -2,
              },
            },
            `#${displayName(tag.name)}`,
          ),
          React.createElement(
            "div",
            { style: { display: "flex", fontSize: 40, color: "#c4b5fd" } },
            subtitle,
          ),
        ),
        // Bottom rule
        React.createElement(
          "div",
          {
            style: {
              display: "flex",
              alignItems: "center",
              gap: 16,
              fontSize: 22,
              color: "#a1a1aa",
            },
          },
          React.createElement("div", { style: { display: "flex" } }, "Tags"),
          React.createElement(
            "div",
            { style: { display: "flex", color: "#52525b" } },
            "/",
          ),
          React.createElement(
            "div",
            { style: { display: "flex" } },
            `/tag/${displayName(tag.name)}`,
          ),
        ),
      ),
    );
  } catch (error) {
    console.error("Error rendering tag image:", error);
    return new Response("Internal server error", { status: 500 });
  }
}
