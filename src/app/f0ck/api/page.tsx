"use client";

import { Footer } from "@/components/Footer";
import { useState, useEffect, useRef, useMemo } from "react";
import {
  Copy,
  Check,
  ChevronDown,
  ChevronRight,
  Terminal,
  Lock,
  Globe,
  Search,
  ArrowUp,
  Play,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import clsx from "clsx";

interface Param {
  name: string;
  type: string;
  required: boolean;
  description: string;
  default?: string;
}

interface Endpoint {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  description: string;
  auth: string;
  rateLimit: string;
  params?: Param[];
  headers?: Record<string, string>;
  requestBody?: string;
  responseExample: string;
  curlExample: string;
  jsExample: string;
  category: string;
  /** Login-gate note for endpoints touching sketchy/unsafe ratings. */
  ratingNote?: string;
}

const endpoints: Endpoint[] = [
  {
    method: "GET",
    path: "/api/posts",
    description: "Retrieve a paginated list of posts with optional filters. Without a login the feed only contains safe posts.",
    auth: "None (safe content)",
    rateLimit: "50 req/min per IP",
    category: "Content",
    ratingNote: "Anonymous access is limited to safe posts — contentRating=sketchy or unsafe returns 401 without a session or API key.",
    params: [
      { name: "offset", type: "number", required: false, description: "Pagination offset", default: "0" },
      { name: "limit", type: "number", required: false, description: "Results per page (max 100)", default: "28" },
      { name: "search", type: "string", required: false, description: "Text search in title and tags" },
      { name: "uploader", type: "string", required: false, description: "Filter by uploader username" },
      { name: "tag", type: "string", required: false, description: "Filter by tag (can be repeated)" },
      { name: "sortBy", type: "string", required: false, description: "Sort order", default: "newest" },
      { name: "contentRating", type: "string", required: false, description: "Filter by rating: safe, sketchy, unsafe — anonymous calls accept safe only" },
      { name: "minLikes", type: "number", required: false, description: "Minimum likes threshold" },
      { name: "dateFrom", type: "string", required: false, description: "ISO date start range" },
      { name: "dateTo", type: "string", required: false, description: "ISO date end range" },
    ],
    responseExample: `{
  "posts": [
    {
      "id": "64f1a2b3c4d5e6f7a8b9c0d1",
      "title": "My Post",
      "thumbnail": "/uploads/thumb.jpg",
      "imageUrl": "/uploads/full.jpg",
      "likes": 42,
      "comments": 7,
      "contentRating": "safe",
      "author": { "username": "user123" },
      "tags": ["funny", "cat"]
    }
  ],
  "totalPosts": 150,
  "currentPage": 1,
  "totalPages": 6
}`,
    curlExample: `curl "https://f0ck.org/api/posts?limit=10&sortBy=most_liked&tag=cat"

# Rating filter — anonymous: contentRating=safe only.
# sketchy/unsafe require login (session cookie or X-API-Key header):
curl -H "X-API-Key: f0ck_...YOUR_KEY" "https://f0ck.org/api/posts?limit=10&contentRating=sketchy"`,
    jsExample: `// Anonymous feeds return safe posts only.
const res = await fetch("https://f0ck.org/api/posts?limit=10&sortBy=most_liked&tag=cat");
if (!res.ok) throw new Error(\`Request failed: \${res.status}\`);
const { posts, totalPosts } = await res.json();
console.log(totalPosts, posts[0]?.title);

// contentRating=sketchy|unsafe returns 401 without login — send X-API-Key instead:
const res2 = await fetch("https://f0ck.org/api/posts?limit=10&contentRating=sketchy", {
  headers: { "X-API-Key": "f0ck_...YOUR_KEY" },
});`,
  },
  {
    method: "GET",
    path: "/api/posts/[id]",
    description: "Retrieve a single post by its unique identifier.",
    auth: "None (safe content)",
    rateLimit: "50 req/min per IP",
    category: "Content",
    ratingNote: "Safe posts are public. Fetching a sketchy or unsafe post returns 401 without a session or API key.",
    responseExample: `{
  "id": "64f1a2b3c4d5e6f7a8b9c0d1",
  "title": "My Post",
  "content": "Post description text",
  "imageUrl": "/uploads/full.jpg",
  "mediaType": "image",
  "stats": { "likes": 42, "comments": 7, "favorites": 3 },
  "contentRating": "safe",
  "author": {
    "id": "64f1a2b3c4d5e6f7a8b9c0d2",
    "username": "user123",
    "avatar": "/avatars/user123.jpg"
  },
  "tags": ["funny", "cat"],
  "createdAt": "2024-01-15T10:30:00.000Z"
}`,
    curlExample: `curl "https://f0ck.org/api/posts/64f1a2b3c4d5e6f7a8b9c0d1"`,
    jsExample: `const res = await fetch("https://f0ck.org/api/posts/64f1a2b3c4d5e6f7a8b9c0d1");
if (res.status === 404) console.log("Post not found");
const post = await res.json();`,
  },
  {
    method: "GET",
    path: "/api/tags",
    description: "List all available tags with usage counts and activity stats.",
    auth: "None",
    rateLimit: "50 req/min per IP",
    category: "Content",
    params: [
      { name: "search", type: "string", required: false, description: "Search tag names" },
      { name: "page", type: "number", required: false, description: "Page number", default: "1" },
      { name: "limit", type: "number", required: false, description: "Results per page", default: "20" },
      { name: "sortBy", type: "string", required: false, description: "Sort: most_used, newest, alphabetical, trending", default: "most_used" },
      { name: "author", type: "string", required: false, description: "Filter by author's posts" },
      { name: "timeRange", type: "string", required: false, description: "Time filter: day, week, month, year, all", default: "all" },
    ],
    responseExample: `{
  "tags": [
    {
      "_id": "64f1a2b3c4d5e6f7a8b9c0d3",
      "name": "cat",
      "postsCount": 1523,
      "newPostsToday": 12,
      "newPostsThisWeek": 67
    }
  ],
  "pagination": {
    "total": 340,
    "page": 1,
    "perPage": 20,
    "totalPages": 17
  }
}`,
    curlExample: `curl "https://f0ck.org/api/tags?search=cat&sortBy=most_used"`,
    jsExample: `const params = new URLSearchParams({ search: "cat", sortBy: "most_used" });
const { tags } = await fetch(\`https://f0ck.org/api/tags?\${params}\`).then((r) => r.json());`,
  },
  {
    method: "GET",
    path: "/api/pools",
    description: "List public pools (collections of posts).",
    auth: "None",
    rateLimit: "50 req/min per IP",
    category: "Content",
    responseExample: `{
  "pools": [
    {
      "_id": "64f1a2b3c4d5e6f7a8b9c0d4",
      "name": "Best Cats 2024",
      "description": "Curated collection of cat posts",
      "postCount": 45,
      "isPublic": true,
      "creator": { "username": "user123" }
    }
  ],
  "totalPools": 28,
  "page": 1,
  "totalPages": 3
}`,
    curlExample: `curl "https://f0ck.org/api/pools?page=1&limit=20"`,
    jsExample: `const { pools, totalPools } = await fetch("https://f0ck.org/api/pools?page=1&limit=20")
  .then((r) => r.json());`,
  },
  {
    method: "GET",
    path: "/api/public/status",
    description: "Public platform statistics. No authentication required.",
    auth: "None",
    rateLimit: "30 req/min per IP",
    category: "System",
    responseExample: `{
  "activeUsers24h": 142,
  "newPosts24h": 89,
  "newComments24h": 234,
  "totalPosts": 15230,
  "totalComments": 89210,
  "totalUsers": 5678,
  "totalTags": 340,
  "serverStatus": "healthy",
  "version": "5.6.0"
}`,
    curlExample: `curl "https://f0ck.org/api/public/status"`,
    jsExample: `const status = await fetch("https://f0ck.org/api/public/status").then((r) => r.json());
console.log(\`Online: \${status.totalPosts} posts, \${status.totalUsers} users\`);`,
  },
  {
    method: "GET",
    path: "/api/users/[username]",
    description: "Retrieve a user's public profile information and statistics.",
    auth: "None",
    rateLimit: "50 req/min per IP",
    category: "Users",
    responseExample: `{
  "username": "user123",
  "bio": "I love cats",
  "avatar": "/avatars/user123.jpg",
  "createdAt": "2023-06-15T08:00:00.000Z",
  "stats": {
    "uploads": 156,
    "comments": 89,
    "favorites": 42,
    "likes": 234
  }
}`,
    curlExample: `curl "https://f0ck.org/api/users/user123"`,
    jsExample: `const profile = await fetch("https://f0ck.org/api/users/user123").then((r) => {
  if (!r.ok) throw new Error("User not found");
  return r.json();
});`,
  },
  {
    method: "POST",
    path: "/api/upload",
    description: "Upload media files (images, videos, GIFs). Supports chunked uploads for large files.",
    auth: "User session required",
    rateLimit: "10 req/min per user",
    category: "Content",
    ratingNote: "Safe uploads work anonymously. contentRating=sketchy or unsafe requires a session or API key — otherwise 401.",
    headers: {
      "Content-Type": "multipart/form-data",
    },
    requestBody: `{
  "file": <binary>,
  "title": "My upload",
  "tags": "funny,cat",
  "contentRating": "safe", // "safe" works anonymously; sketchy/unsafe require login
  "isNSFW": false
}`,
    responseExample: `{
  "message": "Upload successful",
  "post": {
    "id": "64f1a2b3c4d5e6f7a8b9c0d5",
    "title": "My upload",
    "imageUrl": "/uploads/full.jpg",
    "thumbnailUrl": "/uploads/thumb.jpg",
    "mediaType": "image"
  }
}`,
    curlExample: `curl -X POST "https://f0ck.org/api/upload" \\
  -H "Cookie: next-auth.session-token=<session-token>" \\
  -F "file=@image.jpg" \\
  -F "title=My upload" \\
  -F "tags=funny,cat" \\
  -F "contentRating=safe"`,
    jsExample: `const form = new FormData();
form.append("file", fileInput.files[0]);
form.append("title", "My upload");
form.append("tags", "funny,cat");
form.append("contentRating", "safe");

const res = await fetch("https://f0ck.org/api/upload", {
  method: "POST",
  body: form, // cookies are sent automatically (same session)
  credentials: "include",
});
const { post } = await res.json();`,
  },
  {
    method: "POST",
    path: "/api/comments",
    description: "Post a comment on an existing post. Anonymous comments are allowed; an account attaches your username.",
    auth: "None (anonymous allowed)",
    rateLimit: "10 req/min per user",
    category: "Content",
    headers: {
      "Content-Type": "application/json",
    },
    requestBody: `{
  "postId": "64f1a2b3c4d5e6f7a8b9c0d1",
  "content": "Great post!",
  "parentId": null
}`,
    responseExample: `{
  "message": "Comment posted",
  "comment": {
    "id": "64f1a2b3c4d5e6f7a8b9c0d6",
    "content": "Great post!",
    "author": {
      "username": "user123",
      "avatar": "/avatars/user123.jpg"
    },
    "createdAt": "2024-01-15T10:30:00.000Z"
  }
}`,
    curlExample: `curl -X POST "https://f0ck.org/api/comments" \\
  -H "Content-Type: application/json" \\
  -H "Cookie: next-auth.session-token=<session-token>" \\
  -d '{
    "postId": "64f1a2b3c4d5e6f7a8b9c0d1",
    "content": "Great post!"
  }'`,
    jsExample: `const res = await fetch("https://f0ck.org/api/comments", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  credentials: "include",
  body: JSON.stringify({
    postId: "64f1a2b3c4d5e6f7a8b9c0d1",
    content: "Great post!",
  }),
});
const { comment } = await res.json();`,
  },
  {
    method: "POST",
    path: "/api/user/api-keys",
    description: "Create a new API key. Session required — create keys in Settings → API Keys while logged in. The full key is returned only once; store it securely.",
    auth: "User session required",
    rateLimit: "5 req/min per user",
    category: "API Keys",
    headers: {
      "Content-Type": "application/json",
      Cookie: "next-auth.session-token=<session-token>",
    },
    requestBody: `{
  "name": "My integration",
  "scope": "read" // "read" (GET only) or "full" (default)
}`,
    responseExample: `{
  "id": "64f1a2b3c4d5e6f7a8b9c0d7",
  "key": "f0ck_9f2c...a1b2 (full key, shown once)",
  "name": "My integration",
  "scope": "read",
  "rateLimit": 200,
  "createdAt": "2024-01-15T10:30:00.000Z"
}`,
    curlExample: `curl -X POST "https://f0ck.org/api/user/api-keys" \\
  -H "Content-Type: application/json" \\
  -H "Cookie: next-auth.session-token=<session-token>" \\
  -d '{"name": "My integration", "scope": "read"}'`,
    jsExample: `// Run while logged in on f0ck.org (Settings → API Keys uses this too)
const res = await fetch("/api/user/api-keys", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "My integration", scope: "read" }),
});
const { key } = await res.json();
console.log("Store this key now — it is shown only once:", key);`,
  },
  {
    method: "GET",
    path: "/api/user/api-keys",
    description: "List your API keys. Keys are masked (first8...last4) in responses. Session required.",
    auth: "User session required",
    rateLimit: "5 req/min per user",
    category: "API Keys",
    headers: {
      Cookie: "next-auth.session-token=<session-token>",
    },
    responseExample: `{
  "keys": [
    {
      "id": "64f1a2b3c4d5e6f7a8b9c0d7",
      "key": "f0ck_9f2c...a1b2",
      "name": "My integration",
      "scope": "read",
      "lastUsed": "2024-01-15T10:00:00.000Z",
      "createdAt": "2024-01-15T10:30:00.000Z",
      "isActive": true,
      "rateLimit": 200
    }
  ]
}`,
    curlExample: `curl "https://f0ck.org/api/user/api-keys" \\
  -H "Cookie: next-auth.session-token=<session-token>"`,
    jsExample: `const { keys } = await fetch("/api/user/api-keys", {
  credentials: "include",
}).then((r) => r.json());
console.table(keys.map((k) => ({ name: k.name, key: k.key, scope: k.scope })));`,
  },
  {
    method: "DELETE",
    path: "/api/user/api-keys",
    description: "Revoke an API key. This action is irreversible — integrations using the key break immediately. Session required.",
    auth: "User session required",
    rateLimit: "5 req/min per user",
    category: "API Keys",
    headers: {
      "Content-Type": "application/json",
      Cookie: "next-auth.session-token=<session-token>",
    },
    requestBody: `{
  "keyId": "64f1a2b3c4d5e6f7a8b9c0d7"
}`,
    responseExample: `{
  "message": "API key revoked successfully"
}`,
    curlExample: `curl -X DELETE "https://f0ck.org/api/user/api-keys" \\
  -H "Content-Type: application/json" \\
  -H "Cookie: next-auth.session-token=<session-token>" \\
  -d '{"keyId": "64f1a2b3c4d5e6f7a8b9c0d7"}'`,
    jsExample: `await fetch("/api/user/api-keys", {
  method: "DELETE",
  headers: { "Content-Type": "application/json" },
  credentials: "include",
  body: JSON.stringify({ keyId: "64f1a2b3c4d5e6f7a8b9c0d7" }),
});`,
  },
  {
    method: "GET",
    path: "/api/comments",
    description: "List comments, optionally filtered by post. Only approved comments are returned publicly.",
    auth: "None",
    rateLimit: "50 req/min per IP",
    category: "Content",
    params: [
      { name: "postId", type: "string", required: false, description: "Post ID (ObjectId or numeric ID) to list comments for" },
      { name: "page", type: "number", required: false, description: "Page number", default: "1" },
      { name: "limit", type: "number", required: false, description: "Results per page", default: "10" },
      { name: "username", type: "string", required: false, description: "Filter by comment author" },
      { name: "searchText", type: "string", required: false, description: "Full-text search in comment content" },
    ],
    responseExample: `{
  "comments": [
    {
      "id": "64f1a2b3c4d5e6f7a8b9c0d6",
      "content": "Great post!",
      "author": { "username": "user123" },
      "likes": 5,
      "createdAt": "2024-01-15T10:30:00.000Z"
    }
  ],
  "pagination": { "total": 42, "pages": 5, "current": 1, "limit": 10 }
}`,
    curlExample: `curl "https://f0ck.org/api/comments?postId=64f1a2b3c4d5e6f7a8b9c0d1&limit=10"`,
    jsExample: `const params = new URLSearchParams({ postId: "64f1a2b3c4d5e6f7a8b9c0d1", limit: "10" });
const { comments } = await fetch(\`https://f0ck.org/api/comments?\${params}\`)
  .then((r) => r.json());`,
  },
  {
    method: "GET",
    path: "/api/moderation/public-activity",
    description: "Public read-only moderation log (deletes, approves, features, pins, bans). Sensitive details are stripped.",
    auth: "None",
    rateLimit: "50 req/min per IP",
    category: "Moderation",
    params: [
      { name: "page", type: "number", required: false, description: "Page number", default: "1" },
      { name: "limit", type: "number", required: false, description: "Results per page (max 50)", default: "20" },
      { name: "action", type: "string", required: false, description: "Filter: delete, approve, reject, feature, pin, unpin, ban, unban" },
      { name: "type", type: "string", required: false, description: "Target type: post, comment, user, tag" },
    ],
    responseExample: `{
  "activities": [
    {
      "id": "64f1a2b3c4d5e6f7a8b9c0d8",
      "action": "feature",
      "targetType": "post",
      "targetInfo": "My Post",
      "moderator": "mod_jane",
      "createdAt": "2024-01-15T10:30:00.000Z"
    }
  ],
  "pagination": { "total": 320, "pages": 16, "current": 1, "limit": 20 }
}`,
    curlExample: `curl "https://f0ck.org/api/moderation/public-activity?action=feature&limit=5"`,
    jsExample: `const { activities } = await fetch(
  "https://f0ck.org/api/moderation/public-activity?action=feature&limit=5",
).then((r) => r.json());`,
  },
  {
    method: "POST",
    path: "/api/upload/chunk",
    description: "Chunked upload for large files. Send each chunk with metadata, then finalize with /api/upload/assemble-chunks.",
    auth: "User session required",
    rateLimit: "10 req/min per user",
    category: "Content",
    ratingNote: "Same rating gate as /api/upload: safe works anonymously, sketchy/unsafe require a session or API key.",
    headers: {
      "Content-Type": "multipart/form-data",
      Cookie: "next-auth.session-token=<session-token>",
    },
    requestBody: `// 1. Upload chunks (repeat per chunk)
{
  "fileId": "550e8400-e29b-41d4-a716-446655440000", // client-generated UUID
  "chunkIndex": 0,
  "totalChunks": 12,
  "totalFileSize": 52428800,
  "chunk": <binary>,
  "tags": "funny,cat",
  "contentRating": "safe" // sketchy/unsafe require login
}

// 2. Assemble (application/json)
{
  "fileId": "550e8400-e29b-41d4-a716-446655440000",
  "fileName": "video.mp4",
  "tags": "funny,cat",
  "contentRating": "safe"
}`,
    responseExample: `{
  "message": "Upload successful",
  "post": {
    "id": "64f1a2b3c4d5e6f7a8b9c0d5",
    "title": "video.mp4",
    "imageUrl": "/uploads/full.mp4",
    "mediaType": "video"
  }
}`,
    curlExample: `curl -X POST "https://f0ck.org/api/upload/chunk" \\
  -H "Cookie: next-auth.session-token=<session-token>" \\
  -F "fileId=550e8400-e29b-41d4-a716-446655440000" \\
  -F "chunkIndex=0" -F "totalChunks=12" \\
  -F "chunk=@part-00.bin"

curl -X POST "https://f0ck.org/api/upload/assemble-chunks" \\
  -H "Content-Type: application/json" \\
  -H "Cookie: next-auth.session-token=<session-token>" \\
  -d '{"fileId": "550e8400-e29b-41d4-a716-446655440000", "fileName": "video.mp4"}'`,
    jsExample: `const CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB
const fileId = crypto.randomUUID();
const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

for (let i = 0; i < totalChunks; i++) {
  const form = new FormData();
  form.append("fileId", fileId);
  form.append("chunkIndex", String(i));
  form.append("totalChunks", String(totalChunks));
  form.append("totalFileSize", String(file.size));
  form.append("chunk", file.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
  await fetch("https://f0ck.org/api/upload/chunk", {
    method: "POST", body: form, credentials: "include",
  });
}
// Finalize
const { post } = await fetch("https://f0ck.org/api/upload/assemble-chunks", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  credentials: "include",
  body: JSON.stringify({ fileId, fileName: file.name }),
}).then((r) => r.json());`,
  },
];

const methodColors: Record<string, string> = {
  GET: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
  POST: "text-blue-400 bg-blue-500/10 border-blue-500/30",
  PUT: "text-amber-400 bg-amber-500/10 border-amber-500/30",
  DELETE: "text-red-400 bg-red-500/10 border-red-500/30",
};

const categories = ["All", "Content", "Users", "System", "Moderation", "API Keys"];

function CodeBlock({ code, title }: { code: string; title?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — selection still works */
    }
  };

  return (
    <div className="relative group rounded-lg border border-gray-200 dark:border-gray-700/60 overflow-hidden">
      {title && (
        <div className="flex items-center justify-between px-4 py-2 bg-gray-100 dark:bg-gray-800/80 border-b border-gray-200 dark:border-gray-700/50">
          <span className="text-xs font-mono text-gray-500 dark:text-gray-400">{title}</span>
          <button
            onClick={handleCopy}
            className="p-1 rounded-md hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
            aria-label="Copy to clipboard"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-gray-400 dark:text-gray-400" />
            )}
          </button>
        </div>
      )}
      <pre
        className={clsx(
          "text-gray-800 dark:text-gray-200 bg-gray-50 dark:bg-gray-900/80 text-xs p-4 overflow-x-auto font-mono leading-relaxed",
        )}
      >
        <code>{code}</code>
      </pre>
      {!title && (
        <button
          onClick={handleCopy}
          className="absolute top-2 right-2 p-1.5 rounded-md bg-gray-200 dark:bg-gray-800 hover:bg-gray-300 dark:hover:bg-gray-700 transition-colors opacity-0 group-hover:opacity-100"
          aria-label="Copy to clipboard"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
          ) : (
            <Copy className="w-3.5 h-3.5 text-gray-400 dark:text-gray-400" />
          )}
        </button>
      )}
    </div>
  );
}

function EndpointCard({
  endpoint,
  defaultOpen,
}: {
  endpoint: Endpoint;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [exampleTab, setExampleTab] = useState<"curl" | "js">("curl");
  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(
    defaultOpen ? undefined : 0,
  );

  useEffect(() => {
    if (!contentRef.current) return;
    if (open) {
      setHeight(contentRef.current.scrollHeight);
      const timer = setTimeout(() => setHeight(undefined), 300);
      return () => clearTimeout(timer);
    } else {
      setHeight(contentRef.current.scrollHeight);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setHeight(0));
      });
    }
  }, [open]);

  return (
    <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/60 shadow-sm transition-shadow duration-300 hover:shadow-md overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full text-left p-4 md:p-5 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
      >
        <div className="flex items-start gap-3">
          <span
            className={clsx(
              "shrink-0 inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-mono font-semibold border",
              methodColors[endpoint.method],
            )}
          >
            {endpoint.method}
          </span>
          <div className="flex-1 min-w-0">
            <code className="text-sm font-mono text-gray-900 dark:text-gray-100 break-all">
              {endpoint.path}
            </code>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              {endpoint.description}
            </p>
          </div>
          <span className="shrink-0 text-gray-400 dark:text-gray-400 mt-0.5 transition-transform duration-200">
            {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </span>
        </div>
      </button>

      <div
        ref={contentRef}
        style={{ height: height === undefined ? "auto" : height }}
        className="overflow-hidden transition-[height] duration-300 ease-in-out"
      >
        <div className="px-4 md:px-5 pb-4 md:pb-5 pt-0 space-y-4 border-t border-gray-100 dark:border-gray-800">
          <div className="grid grid-cols-2 gap-3 pt-3">
            <div className="flex items-center gap-2 text-xs">
              {endpoint.auth.includes("None") ? (
                <Globe className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span className="text-gray-500 dark:text-gray-400">
                {endpoint.auth}
              </span>
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400">
              Rate: {endpoint.rateLimit}
            </div>
          </div>

          {endpoint.ratingNote && (
            <div
              className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3"
              role="note"
            >
              <Lock className="w-3.5 h-3.5 text-amber-500 mt-0.5 shrink-0" />
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {endpoint.ratingNote}
              </p>
            </div>
          )}

          {endpoint.params && endpoint.params.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5" />
                Query Parameters
              </h4>
              <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-gray-50 dark:bg-gray-800/50">
                      <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                        Name
                      </th>
                      <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                        Type
                      </th>
                      <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400 hidden sm:table-cell">
                        Default
                      </th>
                      <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                        Description
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {endpoint.params.map((param) => (
                      <tr
                        key={param.name}
                        className="hover:bg-gray-50 dark:hover:bg-gray-800/30"
                      >
                        <td className="px-3 py-2 font-mono text-gray-900 dark:text-gray-100">
                          {param.name}
                          {param.required && (
                            <span className="text-red-400 ml-0.5">*</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-gray-500 dark:text-gray-400 font-mono">
                          {param.type}
                        </td>
                        <td className="px-3 py-2 text-gray-500 dark:text-gray-400 hidden sm:table-cell">
                          {param.default || "—"}
                        </td>
                        <td className="px-3 py-2 text-gray-600 dark:text-gray-300">
                          {param.description}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {endpoint.requestBody && (
            <div>
              <h4 className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5" />
                Request Body
              </h4>
              <CodeBlock code={endpoint.requestBody} />
            </div>
          )}

          <div>
            <h4 className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5" />
              Response
            </h4>
            <CodeBlock code={endpoint.responseExample} />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-xs font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5" />
                Example
              </h4>
              <div className="flex gap-1 p-0.5 rounded-lg bg-gray-100 dark:bg-gray-800" role="tablist" aria-label="Example language">
                {(["curl", "js"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={exampleTab === tab}
                    onClick={() => setExampleTab(tab)}
                    className={clsx(
                      "px-2.5 py-1 rounded-md text-[11px] font-mono font-medium transition-all",
                      exampleTab === tab
                        ? "bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 shadow-sm"
                        : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300",
                    )}
                  >
                    {tab === "curl" ? "cURL" : "JavaScript"}
                  </button>
                ))}
              </div>
            </div>
            <CodeBlock
              code={exampleTab === "curl" ? endpoint.curlExample : endpoint.jsExample}
              title={exampleTab === "curl" ? "terminal" : "javascript"}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

type TesterPreset = { label: string; path: string; requiresLogin?: boolean };

const TESTER_PRESETS: TesterPreset[] = [
  { label: "Platform status", path: "/api/public/status" },
  { label: "Latest posts", path: "/api/posts?limit=3&sortBy=newest" },
  { label: "Top tags", path: "/api/tags?limit=5&sortBy=most_used" },
  { label: "Safe feed", path: "/api/posts?limit=3&contentRating=safe" },
];

// Rating-gated presets — anonymous calls get a clean 401 "Sign in required".
const TESTER_RATING_PRESETS: TesterPreset[] = [
  { label: "Sketchy feed", path: "/api/posts?limit=3&contentRating=sketchy", requiresLogin: true },
  { label: "Unsafe feed", path: "/api/posts?limit=3&contentRating=unsafe", requiresLogin: true },
];

function ApiTester() {
  const [path, setPath] = useState(TESTER_PRESETS[0].path);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ status: number; ms: number; body: string } | null>(null);
  const [error, setError] = useState<{ status: number; detail: string } | null>(null);

  const run = async () => {
    const safePath = path.trim().startsWith("/api/") ? path.trim() : TESTER_PRESETS[0].path;
    setPath(safePath);
    setLoading(true);
    setError(null);
    setResult(null);
    const started = performance.now();
    try {
      const res = await fetch(safePath, { headers: { Accept: "application/json" } });
      const text = await res.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        /* non-JSON body — show raw */
      }
      const ms = Math.round(performance.now() - started);
      if (res.status === 401) {
        // Rating gate: show a friendly sign-in state instead of a raw JSON dump.
        setError({ status: 401, detail: pretty.slice(0, 400) });
        return;
      }
      if (!res.ok) {
        setError({ status: res.status, detail: `HTTP ${res.status} ${res.statusText} — ${pretty.slice(0, 400)}` });
        return;
      }
      setResult({ status: res.status, ms, body: pretty.slice(0, 8000) });
    } catch (e) {
      setError({
        status: 0,
        detail: e instanceof Error ? e.message : "Request failed. Are you online?",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="settings-card mb-6">
      <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-gray-100 mb-1">
        Try it live
      </h2>
      <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
        Run a real read-only request against the public API. Safe presets work
        anonymously — rating presets for sketchy/unsafe show a clean “Sign in
        required” until you log in. Only{" "}
        <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">/api/*</code>{" "}
        paths are allowed here.
      </p>
      <div className="flex flex-wrap gap-2 mb-3">
        {[...TESTER_PRESETS, ...TESTER_RATING_PRESETS].map((preset) => (
          <button
            key={preset.path}
            type="button"
            onClick={() => setPath(preset.path)}
            className={clsx(
              "px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200",
              path === preset.path
                ? "bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900"
                : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700",
            )}
          >
            {preset.requiresLogin && (
              <Lock size={11} className="inline-block align-[-1px] mr-1" aria-hidden="true" />
            )}
            {preset.label}
          </button>
        ))}
      </div>
      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <input
          type="text"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && run()}
          spellCheck={false}
          aria-label="API path to test"
          className="flex-1 px-3 py-2 rounded-lg border text-sm font-mono bg-white dark:bg-gray-900/60 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-400"
        />
        <button
          type="button"
          onClick={run}
          disabled={loading}
          className="px-4 py-2 text-sm font-semibold rounded-lg bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {loading ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
          {loading ? "Loading..." : "Send request"}
        </button>
      </div>
      {error?.status === 401 ? (
        <div
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 mb-3"
          role="alert"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-600 dark:text-amber-400">
            <Lock size={15} />
            Sign in required
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-1.5">
            Sketchy and unsafe content is login-gated. In the browser,{" "}
            <a href="/login" className="text-blue-500 hover:text-blue-600 underline">
              sign in
            </a>{" "}
            and retry. For scripts and bots, send your key via the{" "}
            <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">X-API-Key</code>{" "}
            header — it counts as a login.{" "}
            <a
              href="#authentication-content-ratings"
              className="text-blue-500 hover:text-blue-600 underline"
            >
              See the access matrix
            </a>
            .
          </p>
        </div>
      ) : error ? (
        <div className="text-xs text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg p-3 mb-3 break-words" role="alert">
          {error.detail}
        </div>
      ) : null}
      {result ? (
        <CodeBlock code={result.body} title={`HTTP ${result.status} · ${result.ms} ms`} />
      ) : (
        !error && !loading && (
          <p className="text-xs text-gray-400 dark:text-gray-400 text-center py-2">
            No response yet — pick a preset and hit “Send request”.
          </p>
        )
      )}
    </div>
  );
}

const RATING_MATRIX: Array<{
  rating: string;
  anon: string;
  session: string;
  apiKey: string;
}> = [
  { rating: "safe", anon: "200", session: "200", apiKey: "200" },
  { rating: "sketchy", anon: "401", session: "200", apiKey: "200" },
  { rating: "unsafe", anon: "401", session: "200", apiKey: "200" },
];

function AuthRatingsSection() {
  return (
    <section
      id="authentication-content-ratings"
      className="settings-card mb-6 scroll-mt-24"
      aria-labelledby="auth-ratings-heading"
    >
      <h2
        id="auth-ratings-heading"
        className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-gray-100 mb-2 flex items-center gap-2"
      >
        <ShieldCheck className="w-5 h-5 text-purple-500" />
        Authentication &amp; Content Ratings
      </h2>
      <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
        Safe content is public. Sketchy and unsafe content requires a login — a
        browser session or the{" "}
        <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
          X-API-Key
        </code>{" "}
        header — for fetching, uploading, and editing. Without one you get a 401
        with a clear message.
      </p>

      <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden mb-4">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-gray-50 dark:bg-gray-800/50">
              <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                Content rating
              </th>
              <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                Anonymous
              </th>
              <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                Session (logged in)
              </th>
              <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                API key (X-API-Key)
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {RATING_MATRIX.map((row) => (
              <tr key={row.rating}>
                <td className="px-3 py-2 font-mono font-medium text-gray-900 dark:text-gray-100">
                  {row.rating}
                </td>
                {(
                  [
                    ["anon", row.anon],
                    ["session", row.session],
                    ["apiKey", row.apiKey],
                  ] as const
                ).map(([key, value]) => (
                  <td
                    key={key}
                    className={clsx(
                      "px-3 py-2 font-mono",
                      value === "200" ? "text-emerald-500" : "text-red-400",
                    )}
                  >
                    {value === "200" ? "200 ✓" : "401 ✗"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="list-disc list-inside text-sm text-gray-600 dark:text-gray-400 space-y-1 mb-4">
        <li>
          Anonymous feeds return safe posts only — an anonymous{" "}
          <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
            contentRating
          </code>{" "}
          filter accepts{" "}
          <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
            safe
          </code>{" "}
          and returns 401 for anything else.
        </li>
        <li>
          Uploads and rating edits:{" "}
          <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
            safe
          </code>{" "}
          works for everyone, sketchy/unsafe require a login.
        </li>
        <li>
          An API key is a full login equivalent — no browser session needed for
          scripts and bots.
        </li>
      </ul>

      <div className="space-y-2">
        <CodeBlock
          code={`{
  "error": "Sign in to view sketchy or unsafe content",
  "code": "AUTH_REQUIRED_FOR_RESTRICTED_CONTENT",
  "rating": "sketchy"
}`}
          title="401 — anonymous rating access"
        />
        <CodeBlock
          code={`{
  "error": "Sign in to upload sketchy or unsafe content",
  "code": "AUTH_REQUIRED_FOR_RESTRICTED_CONTENT",
  "rating": "unsafe"
}`}
          title="401 — anonymous rating upload/edit"
        />
      </div>
    </section>
  );
}

function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 400);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label="Back to top"
      className={clsx(
        "fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-full",
        "bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900",
        "shadow-lg hover:shadow-xl transition-all duration-300",
        "hover:scale-105 active:scale-95",
        visible
          ? "opacity-100 translate-y-0"
          : "opacity-0 translate-y-4 pointer-events-none",
      )}
    >
      <ArrowUp size={16} />
      <span className="text-sm font-medium">Top</span>
    </button>
  );
}

export default function ApiPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("All");

  const filteredEndpoints = useMemo(() => {
    let filtered = endpoints;
    if (activeCategory !== "All") {
      filtered = filtered.filter((ep) => ep.category === activeCategory);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (ep) =>
          ep.path.toLowerCase().includes(q) ||
          ep.description.toLowerCase().includes(q) ||
          ep.method.toLowerCase().includes(q) ||
          ep.category.toLowerCase().includes(q),
      );
    }
    return filtered;
  }, [searchQuery, activeCategory]);

  return (
    <div className="min-h-screen flex flex-col">
      <div className="container mx-auto px-4 py-8 md:py-12 flex-grow">
        <div className="mt-2">
        <div className="max-w-4xl mx-auto">
          <header className="mb-8">
            <h1 className="text-3xl md:text-4xl font-[family-name:var(--font-space-grotesk)] font-semibold tracking-tight text-gray-900 dark:text-gray-100">
              API Documentation
            </h1>
            <p className="mt-2 text-sm md:text-base text-gray-500 dark:text-gray-400 max-w-2xl">
              Programmatic access to f0ck.org. All endpoints return JSON. Rate
              limits apply per IP or API key.
            </p>
          </header>

          <AuthRatingsSection />

          <div className="settings-card mb-6">
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-gray-100 mb-2">
              Getting Started
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
              The f0ck.org API is a RESTful interface for interacting with the
              platform. Safe content is public — read it, upload it, and comment
              without an account. Sketchy and unsafe content (viewing,
              uploading, editing) requires a login: a session cookie or the{" "}
              <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                X-API-Key
              </code>{" "}
              header. For scripts and bots, create an API key in{" "}
              <a
                href="/settings"
                className="text-blue-500 hover:text-blue-600 underline"
              >
                Settings → API Keys
              </a>{" "}
              and send it via the{" "}
              <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                X-API-Key
              </code>{" "}
              header. All endpoints return JSON.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 p-3">
                <div className="text-gray-500 dark:text-gray-400 mb-1">
                  Base URL
                </div>
                <code className="font-mono text-gray-900 dark:text-gray-100">
                  https://f0ck.org
                </code>
              </div>
              <div className="rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 p-3">
                <div className="text-gray-500 dark:text-gray-400 mb-1">
                  Format
                </div>
                <code className="font-mono text-gray-900 dark:text-gray-100">
                  JSON (application/json)
                </code>
              </div>
              <div className="rounded-xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 p-3">
                <div className="text-gray-500 dark:text-gray-400 mb-1">
                  Authentication
                </div>
                <code className="font-mono text-gray-900 dark:text-gray-100">
                  Public: safe · Login: sketchy/unsafe
                </code>
              </div>
            </div>
          </div>

          <ApiTester />

          <div className="settings-card mb-6">
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-gray-100 mb-2">
              API Key Authentication
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
              API keys provide programmatic access with higher rate limits.
              Create keys at{" "}
              <a
                href="/settings"
                className="text-blue-500 hover:text-blue-600 underline"
              >
                Settings → API Keys
              </a>
              . Include the key in the{" "}
              <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                X-API-Key
              </code>{" "}
              header.
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
              A valid key counts as a login: it unlocks sketchy and unsafe
              content (viewing, uploading, editing) without a browser session —
              the same access a logged-in user has. Read-only keys
              (<code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                scope: read
              </code>) are limited to GET requests and therefore to read
              access.
            </p>
            <div className="space-y-2">
              <CodeBlock
                code={`# The X-API-Key header satisfies the login gate for rating content
curl "https://f0ck.org/api/posts?limit=5&contentRating=sketchy" \\
  -H "X-API-Key: f0ck_...YOUR_KEY"`}
                title="terminal"
              />
            </div>
            <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-800/50">
                    <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                      Tier
                    </th>
                    <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                      Rate Limit
                    </th>
                    <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                      Max Keys
                    </th>
                    <th className="text-left px-3 py-2 font-semibold text-gray-600 dark:text-gray-400">
                      Price
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  <tr>
                    <td className="px-3 py-2 font-medium text-gray-900 dark:text-gray-100">
                      Free
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      30 req/hour
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      0 (session only)
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      Free
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-gray-900 dark:text-gray-100">
                      Basic
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      200 req/hour
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      1
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      $3/mo
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-gray-900 dark:text-gray-100">
                      Pro
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      1,000 req/hour
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      3
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      $7/mo
                    </td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-medium text-gray-900 dark:text-gray-100">
                      Enterprise
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      5,000 req/hour
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      5
                    </td>
                    <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                      $15/mo
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-3">
              Moderators and admins automatically use Enterprise limits. Keys
              can be created with scope{" "}
              <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                read
              </code>{" "}
              (GET requests only) or{" "}
              <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                full
              </code>{" "}
              (default). Listed keys are always masked (
              <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                first8...last4
              </code>
              ) — the full key is shown only once at creation.
            </p>
          </div>

          <div className="mb-6">
            <div className="relative mb-4">
              <Search
                size={18}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-400 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search endpoints, methods, paths..."
                className={clsx(
                  "w-full pl-10 pr-4 py-3 rounded-xl border text-sm",
                  "bg-white dark:bg-gray-900/60",
                  "border-gray-200 dark:border-gray-700",
                  "text-gray-900 dark:text-gray-100",
                  "placeholder:text-gray-400 dark:placeholder:text-gray-500",
                  "focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-400 dark:focus:border-blue-500",
                  "transition-all duration-200",
                )}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2 mb-6">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategory(cat)}
                  className={clsx(
                    "px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all duration-200",
                    activeCategory === cat
                      ? "bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900"
                      : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700",
                  )}
                >
                  {cat}
                  {cat !== "All" && (
                    <span className="ml-1.5 text-[10px] opacity-60">
                      {endpoints.filter((ep) => ep.category === cat).length}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <section className="mb-8">
            <div className="space-y-3">
              {filteredEndpoints.length === 0 ? (
                <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/60 p-8 text-center">
                  <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-1">
                    No matching endpoints
                  </h2>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    No endpoints match your search or filter.
                  </p>
                </div>
              ) : (
                filteredEndpoints.map((ep, index) => (
                  <EndpointCard
                    key={`${ep.method}-${ep.path}`}
                    endpoint={ep}
                    defaultOpen={index < 1}
                  />
                ))
              )}
            </div>
          </section>

          <section className="settings-card mb-8">
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-gray-100 mb-3">
              Pagination &amp; Filtering
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
              List endpoints share the same conventions. Repeatable filters
              (e.g. <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">tag</code>)
              can be passed multiple times.
            </p>
            <div className="space-y-2">
              <CodeBlock
                code={`# Offset style (posts)
GET /api/posts?offset=28&limit=28&sortBy=newest&tag=cat&tag=funny

# Page style (comments, tags, moderation activity)
GET /api/comments?postId=<id>&page=2&limit=10
GET /api/moderation/public-activity?action=feature&type=post&page=1&limit=20`}
                title="conventions"
              />
            </div>
            <ul className="list-disc list-inside text-sm text-gray-600 dark:text-gray-400 space-y-1 mt-3">
              <li><code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">limit</code> is capped per endpoint (posts: 100, activity: 50)</li>
              <li>Date ranges use ISO strings via <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">dateFrom</code> / <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">dateTo</code></li>
              <li>Responses include <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">pagination: {"{ total, pages, current, limit }"}</code> or <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">totalPosts / totalPages</code></li>
            </ul>
          </section>

          <section className="settings-card mb-8">
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-gray-100 mb-3">
              CORS &amp; Headers
            </h2>
            <ul className="list-disc list-inside text-sm text-gray-600 dark:text-gray-400 space-y-1 mb-3">
              <li>Send <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">Accept: application/json</code> with every request</li>
              <li>Programmatic auth: <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">X-API-Key: f0ck_... (your key)</code> — allowed as a CORS header on <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">/api/*</code></li>
              <li>Browser uploads rely on session cookies with <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">credentials: &quot;include&quot;</code></li>
              <li>Media under <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">/uploads/*</code> and <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">/api/images/*</code> allow cross-origin GET</li>
            </ul>
            <CodeBlock
              code={`// Public read with API key (bots, scripts)
const res = await fetch("https://f0ck.org/api/posts?limit=5", {
  headers: {
    Accept: "application/json",
    "X-API-Key": "f0ck_...YOUR_KEY", // placeholder — never commit real keys
  },
});`}
              title="javascript"
            />
          </section>

          <section className="settings-card mb-8">
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-gray-100 mb-3">
              Error Handling
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-3">
              Errors return HTTP status codes with a JSON body. Rate-limited
              requests include a{" "}
              <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                Retry-After
              </code>{" "}
              header. Rating-gated endpoints answer anonymous requests with 401{" "}
              <span className="font-medium text-gray-700 dark:text-gray-300">
                “Sign in required”
              </span>{" "}
              — see the access matrix at the top of this page.
            </p>
            <div className="space-y-2">
              <CodeBlock
                code={`{
  "error": "Post not found",
  "status": 404
}`}
                title="404 — Not Found"
              />
              <CodeBlock
                code={`{
  "error": "Rate limit exceeded. Try again in 32 seconds.",
  "retryAfter": 32
}`}
                title="429 — Rate Limited"
              />
              <CodeBlock
                code={`{
  "error": "Invalid API key"
}`}
                title="401 — Unauthorized"
              />
              <CodeBlock
                code={`{
  "error": "Sign in to view sketchy or unsafe content",
  "code": "AUTH_REQUIRED_FOR_RESTRICTED_CONTENT",
  "rating": "sketchy"
}`}
                title="401 — Sign in required (rating gate)"
              />
            </div>
          </section>

          <section className="settings-card mb-8">
            <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] text-gray-900 dark:text-gray-100 mb-3">
              Rate Limits
            </h2>
            <ul className="list-disc list-inside text-sm text-gray-600 dark:text-gray-400 space-y-1">
              <li>IP-based limits apply when no API key is provided</li>
              <li>API key limits are per-user and based on your premium tier</li>
              <li>Rate limit headers: X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset</li>
              <li>429 responses include Retry-After header</li>
              <li>Read endpoints have higher limits than write endpoints</li>
            </ul>
          </section>

          <div className="mt-12 pt-6 border-t border-gray-200 dark:border-gray-700">
            <p className="text-xs text-gray-400 dark:text-gray-400 text-center">
              Showing {filteredEndpoints.length} of {endpoints.length} endpoints
              {searchQuery && ` · Filtered by "${searchQuery}"`}
              {activeCategory !== "All" && ` · Category: ${activeCategory}`}
            </p>
          </div>
        </div>
        </div>
      </div>

      <Footer />
      <BackToTop />
    </div>
  );
}
