import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { readFile, stat } from "fs/promises";
import { isAbsolute, join, relative, resolve } from "path";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Conversation from "@/models/Conversation";
import Message from "@/models/Message";
import { ALLOWED_ATTACHMENT_MIMES } from "@/lib/message-limits";

/**
 * GET /api/attachments/messages/<file>
 *
 * The only way to read a private DM attachment. DM bytes still live in
 * `public/uploads/messages` (moving existing files would orphan old messages),
 * but nothing advertises that public path any more: the messages API rewrites
 * every attachment URL to this route and `/uploads/[...path]` refuses the
 * messages directory outright.
 *
 * Access requires a session AND participant membership in the conversation
 * that owns the file. A file that cannot be mapped to a conversation is
 * denied, so this endpoint is never an oracle for "does this file exist".
 * Responses never distinguish "no such conversation" from "not your
 * conversation" (both 403); malformed paths are 404.
 */

const MESSAGES_SEGMENT = "messages";

/** Directory that physically holds DM attachment bytes. */
const MESSAGES_DIR = join(process.cwd(), "public", "uploads", MESSAGES_SEGMENT);

/** Legacy public URL prefix, still stored on messages written before this fix. */
const LEGACY_MESSAGES_PREFIX = `/uploads/${MESSAGES_SEGMENT}/`;

/** Authenticated URL prefix served by this route. */
const MESSAGES_PREFIX = `/api/attachments/${MESSAGES_SEGMENT}/`;

/**
 * Stored attachment names are generated server-side (`<ts>_<hex>.<ext>`), so a
 * conservative pattern rejects traversal, dotfiles, separators and NULs.
 */
const SAFE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const EXTENSION_MIMES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  mp4: "video/mp4",
  webm: "video/webm",
};

function isSafeFileName(name: unknown): name is string {
  return typeof name === "string" && SAFE_FILE_NAME.test(name) && !name.includes("..");
}

/** Stored name for an attachment URL, accepting both URL forms. */
function storedFileName(url: unknown): string | null {
  if (typeof url !== "string") return null;
  for (const prefix of [MESSAGES_PREFIX, LEGACY_MESSAGES_PREFIX]) {
    if (url.startsWith(prefix)) {
      const name = url.slice(prefix.length);
      return isSafeFileName(name) ? name : null;
    }
  }
  return null;
}

function mimeForFile(fileName: string, storedMime: unknown): string {
  if (
    typeof storedMime === "string" &&
    (ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(storedMime)
  ) {
    return storedMime;
  }
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_MIMES[ext] ?? "application/octet-stream";
}

/** Resolve `public/uploads/messages/<file>` and prove containment. */
function resolveAttachmentPath(fileName: string): string | null {
  const absoluteBase = resolve(MESSAGES_DIR);
  const absoluteFile = resolve(join(absoluteBase, fileName));
  const rel = relative(absoluteBase, absoluteFile);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return absoluteFile;
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const resolvedParams = await params;
    const segments = Array.isArray(resolvedParams.path) ? resolvedParams.path : [];

    // Only `<prefix>/<file>` is served; anything else is treated as unknown.
    if (segments.length !== 2) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const [prefix, rawName] = segments;
    if (String(prefix).toLowerCase() !== MESSAGES_SEGMENT || !isSafeFileName(rawName)) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    const fileName = rawName;
    // Reject encoded separators / traversal that survived segment splitting.
    if (fileName.includes("/") || fileName.includes("\\")) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const filePath = resolveAttachmentPath(fileName);
    if (!filePath) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    // Map the file back to the message (and thus the conversation) that owns
    // it. Rows written before this fix may store the relative legacy path, an
    // absolute `https://host/uploads/messages/...` URL, or the new API form —
    // all three must resolve or old attachments would 403 for their owner.
    await dbConnect();
    const escapedName = fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const message = await Message.findOne({
      $or: [
        { "attachments.url": `${LEGACY_MESSAGES_PREFIX}${fileName}` },
        { "attachments.url": `${MESSAGES_PREFIX}${fileName}` },
        { "attachments.url": { $regex: `/uploads/messages/${escapedName}$` } },
      ],
    })
      .select("conversation attachments")
      .lean();

    if (!message) {
      // Unknown or orphaned file — deny without revealing whether it exists.
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const conversation = await Conversation.findById((message as any).conversation)
      .select("participants")
      .lean();
    if (!conversation) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const isParticipant = (((conversation as any).participants ?? []) as any[]).some(
      (participant) => String(participant) === session.user.id,
    );
    if (!isParticipant) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const attachment = (((message as any).attachments ?? []) as any[]).find(
      (entry) => storedFileName(entry?.url) === fileName,
    );

    let fileSize: number;
    try {
      const stats = await stat(filePath);
      if (!stats.isFile()) {
        return NextResponse.json({ error: "Not found" }, { status: 404 });
      }
      fileSize = stats.size;
    } catch {
      // Owner of the conversation, but the bytes are gone (e.g. message
      // deleted in between) — nothing to hide at this point.
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const data = await readFile(filePath);

    return new NextResponse(new Uint8Array(data), {
      status: 200,
      headers: {
        "Content-Type": mimeForFile(fileName, attachment?.mime),
        "Content-Length": String(fileSize),
        "Content-Disposition": `inline; filename="${fileName.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
        // Private data: never let a shared cache keep a copy.
        "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
        Expires: "0",
        Vary: "Cookie",
        "X-Content-Type-Options": "nosniff",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    console.error("Error serving attachment:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
