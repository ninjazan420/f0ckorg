import { NextRequest, NextResponse } from "next/server";
import packageJson from "../../../package.json";

const SUPPORTED_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH"];

/**
 * Canonical API inventory for GET /api.
 *
 * Every entry is `"<METHOD> <path> — <description> (<auth>)"`. The full
 * reference, with tables and curl examples, is `/api/docs`; this payload is the
 * machine-readable summary. Keep both in sync when a public route changes.
 */
const ENDPOINTS = {
  posts: [
    "GET /api/posts — list posts (offset, limit, search, tag, uploader, date range, sortBy, contentRating) (public, readable ratings only)",
    "POST /api/posts — create a post from an existing media URL (session or full-scope API key)",
    "GET /api/posts/{id} — single post by numeric id or ObjectId (public; unsafe needs a session or API key)",
    "PATCH /api/posts/{id} — edit the post's source URL (author or staff)",
    "GET /api/posts/{id}/related — posts sharing tags with this one (public)",
    "POST /api/posts/{id}/vote — set like, dislike or no vote (session)",
    "POST /api/posts/{id}/like — add a like (session)",
    "DELETE /api/posts/{id}/like — remove a like (session)",
    "POST /api/posts/{id}/dislike — add a dislike (session)",
    "DELETE /api/posts/{id}/dislike — remove a dislike (session)",
    "POST /api/posts/{id}/favorite — add to favorites (session)",
    "DELETE /api/posts/{id}/favorite — remove from favorites (session)",
    "GET /api/posts/{id}/user-interactions — caller's vote/favorite state for the post (session)",
    "GET /api/posts/{id}/comments/count — comment count for the post (public)",
  ],
  comments: [
    "GET /api/comments — list comments by postId, commentId, username, status, search text, date range (public; staff see every status)",
    "POST /api/comments — create a comment; safe content is open to anonymous callers (10/min)",
    "PATCH /api/comments/{id} — edit a comment (author or staff)",
    "DELETE /api/comments/{id} — delete a comment (author or staff)",
  ],
  tags: [
    "GET /api/tags — list and search tags (page, limit, sortBy, timeRange, tagType, minPosts, stats)",
    "GET /api/tags/{id} — single tag by id or name (public)",
    "PUT /api/tags/{id} — update a tag (staff)",
    "DELETE /api/tags/{id} — delete a tag (staff)",
    "GET /api/tags/details?name= — tag details, aliases and counts (public)",
    "GET /api/tags/suggest?q= — tag autocomplete (public, 20/min)",
    "GET /api/tags/validate?tag= — normalize and check a tag name (public)",
  ],
  users: [
    "GET /api/users — list and search users (page, limit, search, roles, isPremium, sortBy)",
    "GET /api/users/{username} — public profile with privacy rules applied",
    "GET /api/users/{username}/activity — recent uploads, comments and likes (privacy-aware)",
    "GET /api/users/search?q= — quick user autocomplete (public)",
    "GET/POST/DELETE /api/users/{username}/follow — follower state, follow and unfollow (session)",
  ],
  search: [
    "GET /api/search — text search, or semantic search when Qdrant is configured (q, type, rating, tag, sort, dates, page, limit)",
  ],
  reactions: [
    "GET /api/reactions?targetType=post|comment&targetId= — reaction counts and the caller's own reactions (public)",
    "POST /api/reactions — toggle or set a reaction; anonymous identity is cookie/hash based (public for safe content)",
  ],
  uploads: [
    "POST /api/upload — multipart upload of files or import from imageUrl/url (safe content anonymous, restricted content needs a session or full-scope key)",
    "GET /api/upload?uploadId= — transcode progress for an upload (public)",
    "POST /api/upload/chunk — upload one chunk of a large file (session or full-scope API key)",
    "GET /api/upload/chunk?fileId= — chunk session status (session or full-scope API key)",
    "POST /api/upload/assemble-chunks — merge uploaded chunks into a post (session or full-scope API key)",
  ],
  auth: [
    "POST /api/auth/register — create an account (public, 5/min, hCaptcha when configured)",
    "POST /api/auth/forgot-password — request a reset link (public, 3 per 15 minutes)",
    "POST /api/auth/reset-password — consume a reset token and set a new password (public)",
    "GET/POST /api/auth/[...nextauth] — NextAuth session, CSRF and sign-in/sign-out endpoints (public)",
  ],
  account: [
    "GET /api/user — the signed-in user's profile and settings (session)",
    "PUT /api/user — update profile and privacy settings (session)",
    "POST /api/user/avatar - upload an avatar (session, 5/min; JPEG/PNG/WebP up to 2 MB, GIF up to 5 MB; Premium 5 MB)",
    "DELETE /api/user/avatar - remove the avatar (session)",
    "POST /api/user/profile-header - upload a profile header (session, 5/min; JPG/PNG/WebP/GIF up to 5 MB)",
    "DELETE /api/user/profile-header - remove the profile header (session)",
    "GET /api/user/profile-theme - profile theme and premium entitlement (session)",
    "PATCH /api/user/profile-theme - update the profile theme (session)",
    "GET /api/user/premium — subscription state, features and history (session)",
    "POST /api/user/premium — cancel or reactivate a Stripe subscription (session)",
    "GET/POST/DELETE /api/user/api-keys — list, create and revoke API keys (session, premium only)",
  ],
  stats: [
    "GET /api/stats — cached site counters (public, 5-minute cache)",
    "GET /api/public/status — cached public status with recent posts and tags (public)",
    "GET /api/stats/follows — public follower leaderboard and totals",
    "GET /api/featured — the current featured post, if any (public)",
    "GET /api/site-config — public site configuration such as the ad banner",
  ],
  pools: [
    "GET /api/pools — list pools (page, limit, search, creator, contributor, sortBy, time)",
    "POST /api/pools — create a pool; private pools and extra pools are premium (session or full-scope API key)",
    "GET /api/pools/{id} — pool details and items (public, private pools need access)",
    "PUT /api/pools/{id} — update a pool (owner or staff, session or full-scope API key)",
    "POST /api/pools/{id} — add or remove a post in the pool (session or full-scope API key)",
    "DELETE /api/pools/{id} — delete a pool (owner or staff, session or full-scope API key)",
  ],
  v1: [
    "GET/POST /api/v1/posts — versioned alias of /api/posts, answers with X-API-Version: 1",
    "GET /api/v1/tags — versioned alias of /api/tags",
    "GET /api/v1/users — versioned alias of /api/users",
  ],
  blog: [
    "GET /api/blog — published blog posts (page, limit, tag; staff may pass all=true for drafts)",
    "POST /api/blog — create a blog post (staff)",
    "GET /api/blog/{slug} — single blog post (public; drafts are staff-only)",
    "PUT /api/blog/{slug} — update a blog post (staff)",
    "DELETE /api/blog/{slug} — delete a blog post (staff)",
    "GET /api/blog/rss — RSS feed of published posts (public)",
  ],
  contact: [
    "POST /api/contact — create a contact ticket (public, 3 per hour per IP, hCaptcha when configured)",
    "GET /api/contact/{ticketNumber} — public ticket status; the ticket number is the secret",
    "POST /api/contact/{ticketNumber}/reply — public reply with the ticket's reply token",
  ],
  moderation: [
    "GET /api/moderation/public-activity — read-only public moderation action wall",
    "ALL /api/moderation/* — reports, queues, contact tickets, tags, user restrictions and history (moderator or admin session)",
    "ALL /api/admin/* — maintenance and migration utilities (admin session)",
  ],
  internal: [
    "GET /api/feed — feed used by the web client; external consumers should use /api/posts",
    "GET/PATCH /api/feed/{id} — single feed post and its metadata (internal)",
  ],
} as const;

const ENDPOINT_COUNTS = Object.fromEntries(
  Object.entries(ENDPOINTS).map(([group, entries]) => [group, entries.length]),
);

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const searchParams = url.searchParams;

  if (searchParams.has("methods")) {
    return NextResponse.json({ methods: SUPPORTED_METHODS });
  }

  return NextResponse.json({
    name: "f0ck.org API",
    version: packageJson.version,
    description: "Public HTTP API for the f0ck.org imageboard",
    docs: "/api/docs",
    baseUrl: "/api",
    format: "JSON over HTTPS; errors are { \"error\": \"...\" }",
    auth: {
      session:
        "NextAuth session cookie, sent automatically by the browser. Use it for user-scoped reads and writes.",
      apiKey:
        "X-API-Key: f0ck_<64 hex characters>. Keys are created in Settings → Premium (premium account required). Scope read may only read; scope full may also write and upload.",
      staff:
        "Moderator and admin routes (/api/moderation/*, /api/admin/*) require a session whose role is moderator or admin.",
      anonymous:
        "No credential is required for public reads. Safe content can also be written anonymously; sketchy writes need a session, a full-scope key or the f0ck_age_ok=1 cookie, and unsafe writes need a session or key.",
    },
    contentRating: {
      ratings: ["safe", "sketchy", "unsafe"],
      read: {
        anonymous: ["safe", "sketchy"],
        sessionOrApiKey: ["safe", "sketchy", "unsafe"],
      },
      write: {
        anonymous: ["safe"],
        anonymousWithAgeCookie: ["safe", "sketchy"],
        sessionOrApiKey: ["safe", "sketchy", "unsafe"],
      },
      ageCookie: "f0ck_age_ok=1",
    },
    endpoints: ENDPOINTS,
    endpointCounts: ENDPOINT_COUNTS,
    rateLimits:
      "Per-IP/per-identity sliding windows. Exceeding a limit returns 429. The per-route numbers are listed at /api/docs#rate-limits.",
    usage: "See /api/docs for the full reference with tables and curl examples.",
  });
}

export async function POST(request: NextRequest) {
  return NextResponse.json({
    method: "POST",
    message: "POST method is supported",
    endpoints: [
      "/api/upload",
      "/api/upload/chunk",
      "/api/upload/assemble-chunks",
      "/api/auth/register",
      "/api/posts",
      "/api/comments",
      "/api/reactions",
      "/api/contact",
    ],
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
