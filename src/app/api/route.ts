import { NextRequest, NextResponse } from "next/server";

const SUPPORTED_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH"];

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const searchParams = url.searchParams;

  if (searchParams.has("methods")) {
    return NextResponse.json({ methods: SUPPORTED_METHODS });
  }

  return NextResponse.json({
    name: "f0ck.org API",
    version: "1.0.0",
    description: "Public API for f0ck.org imageboard",
    endpoints: {
      "GET /api": "This endpoint - returns API info",
      "GET /api/methods": "Returns supported HTTP methods",
      "GET /api/posts": "List posts (supports pagination, search, tags)",
      "GET /api/tags": "List tags",
      "GET /api/stats": "System statistics",
      "POST /api/upload": "Upload images/videos",
      "GET /api/users/[username]": "User profile info",
    },
    usage: "See /api/docs for detailed documentation",
  });
}

export async function POST(request: NextRequest) {
  return NextResponse.json({
    method: "POST",
    message: "POST method is supported",
    endpoints: ["/api/upload", "/api/auth/register", "/api/posts"],
  });
}

export async function PUT(request: NextRequest) {
  return NextResponse.json({
    method: "PUT",
    message: "PUT method is supported",
  });
}

export async function DELETE(request: NextRequest) {
  return NextResponse.json({
    method: "DELETE",
    message: "DELETE method is supported",
  });
}

export async function PATCH(request: NextRequest) {
  return NextResponse.json({
    method: "PATCH",
    message: "PATCH method is supported",
  });
}

export async function OPTIONS(request: NextRequest) {
  return new NextResponse(null, {
    status: 200,
    headers: {
      Allow: SUPPORTED_METHODS.join(", "),
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": SUPPORTED_METHODS.join(", "),
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}