import { ImageResponse } from "next/og";
import React from "react";

export const runtime = "edge";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const title = searchParams.get("title") || "Content Hidden";
  const subtitle =
    searchParams.get("subtitle") ||
    "This post requires a rating filter to view.";

  return new ImageResponse(
    React.createElement(
      "div",
      {
        style: {
          height: "100%",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#1a1a2e",
          color: "white",
          fontFamily: "sans-serif",
        },
      },
      React.createElement(
        "div",
        {
          style: {
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "40px 60px",
            borderRadius: "16px",
            background: "rgba(255, 255, 255, 0.05)",
            border: "1px solid rgba(255, 255, 255, 0.1)",
          },
        },
        React.createElement(
          "div",
          { style: { fontSize: 48, marginBottom: 16 } },
          "\u{1F51E}"
        ),
        React.createElement(
          "div",
          {
            style: {
              fontSize: 36,
              fontWeight: "bold",
              marginBottom: 12,
              textAlign: "center",
            },
          },
          title
        ),
        React.createElement(
          "div",
          {
            style: {
              fontSize: 20,
              color: "#a0a0b0",
              textAlign: "center",
              maxWidth: 600,
            },
          },
          subtitle
        ),
        React.createElement(
          "div",
          { style: { marginTop: 24, fontSize: 16, color: "#888" } },
          "f0ck.org"
        )
      )
    ),
    {
      width: 1200,
      height: 630,
    }
  );
}
