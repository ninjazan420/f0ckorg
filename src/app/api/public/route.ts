import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const PUBLIC_ENDPOINTS = new Set([
  "/api/public/status",
  "/api/stats",
  "/api/posts",
  "/api/tags",
  "/api/tags/validate",
  "/api/tags/details",
]);

const AUTH_REQUIRED = new Set([
  "/api/user",
  "/api/auth",
]);

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const path = url.pathname;

  const isAdminEndpoint = path.startsWith("/api/admin");
  const isModerationEndpoint = path.startsWith("/api/moderation");
  const isFeatureEndpoint = path.startsWith("/api/feature");
  const isDebugEndpoint = path.startsWith("/api/debug");

  if (isAdminEndpoint || isModerationEndpoint || isFeatureEndpoint || isDebugEndpoint) {
    return NextResponse.json(
      { error: "Unauthorized - Admin/Moderation endpoints require authentication" },
      { status: 401 }
    );
  }

  return NextResponse.json({
    success: true,
    message: "API endpoint is accessible",
    path,
    timestamp: new Date().toISOString(),
  });
}

export async function POST(request: NextRequest) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path.startsWith("/api/admin") || path.startsWith("/api/moderation")) {
    return NextResponse.json(
      { error: "Unauthorized - Admin/Moderation endpoints require authentication" },
      { status: 401 }
    );
  }

  return NextResponse.json({
    success: true,
    message: "POST request received",
    path,
    timestamp: new Date().toISOString(),
  });
}

export async function HEAD(request: NextRequest) {
  return new NextResponse(null, { status: 200 });
}