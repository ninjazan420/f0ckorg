import { NextRequest, NextResponse } from "next/server";

const VERSION = "1";

async function proxyRequest(req: NextRequest, targetPath: string) {
  const baseUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";
  const targetUrl = new URL(targetPath, baseUrl);
  targetUrl.search = new URL(req.url).search;

  const headers = new Headers();
  req.headers.forEach((value, key) => {
    if (!["host", "connection"].includes(key.toLowerCase())) {
      headers.set(key, value);
    }
  });

  const init: RequestInit = {
    method: req.method,
    headers,
  };

  if (req.method !== "GET" && req.method !== "HEAD") {
    init.body = await req.text();
  }

  try {
    const res = await fetch(targetUrl.toString(), init);
    const body = await res.text();

    const responseHeaders = new Headers();
    responseHeaders.set("Content-Type", res.headers.get("Content-Type") || "application/json");
    responseHeaders.set("X-API-Version", VERSION);
    responseHeaders.set("Deprecation", "false");

    return new NextResponse(body, {
      status: res.status,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error(`API v1 proxy error for ${targetPath}:`, error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return proxyRequest(req, "/api/posts");
}

export async function POST(req: NextRequest) {
  return proxyRequest(req, "/api/posts");
}
