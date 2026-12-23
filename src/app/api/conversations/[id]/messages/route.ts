import { getClientIp } from "@/lib/client-ip";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import dbConnect from "@/lib/db/mongodb";
import Conversation from "@/models/Conversation";
import Message from "@/models/Message";
import mongoose from "mongoose";
import { promises as fs } from "fs";
import { join } from "path";
import { randomBytes } from "crypto";
import { fileTypeFromBuffer } from "file-type";
import { rateLimitLegacy } from "@/lib/rateLimit";
import { isPremiumUser } from "@/lib/premium-access";
import {
  ALLOWED_ATTACHMENT_MIMES,
  MAX_MESSAGE_LENGTH,
  attachmentSizeLimitBytes,
  canSendMessage,
  validateAttachments,
  validateMessageContent,
} from "@/lib/message-limits";
import {
  encryptContentForStorage,
  isMessageEncryptionEnabled,
  isMessageEncryptionRequired,
} from "@/lib/message-crypto";
import { serializeMessage } from "@/lib/message-view";
import { NotificationService } from "@/lib/services/notificationService";

const MESSAGES_DIR = join(process.cwd(), "public", "uploads", "messages");

/**
 * Authenticated URL prefix for DM attachments. Bytes still live under
 * `public/uploads/messages` (moving them would orphan existing messages), but
 * that public path is refused by `/uploads/[...path]`; the only read path is
 * `/api/attachments/messages/<file>`, which checks session + participant.
 */
const ATTACHMENT_API_PREFIX = "/api/attachments/messages/";

/** Legacy public prefix, still stored on messages written before this fix. */
const LEGACY_MESSAGES_PREFIX = "/uploads/messages/";

/** Server-generated attachment names only; rejects traversal and separators. */
const SAFE_ATTACHMENT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Stored file name for an attachment URL in either the legacy or API form. */
function attachmentFileName(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  let pathname = url;
  if (/^https?:\/\//i.test(url)) {
    try {
      pathname = new URL(url).pathname;
    } catch {
      return null;
    }
  }
  for (const prefix of [ATTACHMENT_API_PREFIX, LEGACY_MESSAGES_PREFIX]) {
    if (pathname.startsWith(prefix)) {
      const name = pathname.slice(prefix.length);
      return SAFE_ATTACHMENT_FILE.test(name) && !name.includes("..")
        ? name
        : null;
    }
  }
  return null;
}

/**
 * Attachment URL as clients must receive it: the authenticated API form. Old
 * rows keep their stored `/uploads/messages/...` value in the database and are
 * normalised here on read, so existing messages keep working without a
 * migration (and without ever advertising the public path).
 */
function toAuthenticatedAttachmentUrl(url: unknown): string {
  if (typeof url !== "string" || !url) return "";
  if (url.startsWith(ATTACHMENT_API_PREFIX)) return url;
  const fileName = attachmentFileName(url);
  return fileName ? `${ATTACHMENT_API_PREFIX}${fileName}` : url;
}

function withAuthenticatedAttachmentUrls<T extends { attachments?: unknown }>(
  message: T,
): T {
  const attachments = (message as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments) || attachments.length === 0) return message;
  return {
    ...message,
    attachments: (attachments as Array<{ url?: unknown }>).map((attachment) => ({
      ...attachment,
      url: toAuthenticatedAttachmentUrl(attachment?.url),
    })),
  };
}

async function requireParticipant(conversationId: string, userId: string) {
  if (!mongoose.Types.ObjectId.isValid(conversationId)) return null;
  await dbConnect();
  const conversation = await Conversation.findById(conversationId).lean();
  if (!conversation) return null;
  const ok = ((conversation as any).participants ?? []).some(
    (p: any) => String(p) === userId,
  );
  return ok ? conversation : null;
}

/**
 * GET /api/conversations/[id]/messages?limit=&page= — newest first.
 * Participants only. Auth required.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const conversation = await requireParticipant(id, session.user.id);
    if (!conversation) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }

    const url = new URL(req.url);
    const requestedLimit = Number(url.searchParams.get("limit") || "30");
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 30;
    const pageRaw = Number(url.searchParams.get("page") || "1");
    const page = Number.isFinite(pageRaw) ? Math.max(pageRaw, 1) : 1;

    const [messages, total] = await Promise.all([
      Message.find({ conversation: (conversation as any)._id })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("sender", "username avatar")
        .lean(),
      Message.countDocuments({ conversation: (conversation as any)._id }),
    ]);

    return NextResponse.json({
      // Decrypted content only — ciphertext never leaves the server.
      // Attachment URLs are rewritten to the authenticated endpoint; the
      // public `/uploads/messages/...` form is never handed out.
      messages: (messages as any[]).map((message) =>
        withAuthenticatedAttachmentUrls(serializeMessage(message)),
      ),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasMore: page * limit < total,
      },
    });
  } catch (error) {
    console.error("Error fetching messages:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/conversations/[id]/messages — send a message.
 * Accepts JSON { content, attachments? } or multipart FormData
 * { content, files[] }. Attachments are enforced server-side:
 * count, MIME whitelist (magic-byte verified for direct uploads),
 * per-file tier size caps on REAL bytes. Daily free-tier cap is
 * enforced from the real sent-today count. Auth required.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const conversation = await requireParticipant(id, session.user.id);
    if (!conversation) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }

    const ip = getClientIp(req);
    const limited = rateLimitLegacy(
      `message_send_${session.user.id}_${ip}`,
      30,
      60,
    );
    if (limited) return limited;

    const premium = await isPremiumUser(session.user.id);

    // Daily free-tier cap from REAL sent-today count.
    const dayStart = new Date();
    dayStart.setHours(0, 0, 0, 0);
    const sentToday = await Message.countDocuments({
      sender: new mongoose.Types.ObjectId(session.user.id),
      createdAt: { $gte: dayStart },
    });
    const gate = canSendMessage(sentToday, premium);
    if (!gate.allowed) {
      return NextResponse.json(
        { error: gate.reason, sentToday, isUnlimited: false },
        { status: 403 },
      );
    }

    const contentType = req.headers.get("content-type") || "";
    let content = "";
    let attachments: Array<{ url: string; name: string; size: number; mime: string }> = [];

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      content = typeof form.get("content") === "string" ? (form.get("content") as string) : "";
      const files = form.getAll("files").filter((f) => f instanceof File) as File[];
      const stored = await storeUploadedFiles(files, premium);
      if (!stored.ok) {
        return NextResponse.json({ error: stored.error }, { status: 400 });
      }
      attachments = stored.value;
    } else {
      const body = await req.json().catch(() => null);
      content = typeof body?.content === "string" ? body.content : "";
      const check = validateAttachments(body?.attachments, premium);
      if (!check.ok) {
        return NextResponse.json({ error: check.error }, { status: 400 });
      }
      attachments = check.value;
    }

    const textCheck = validateMessageContent(content, attachments.length);
    if (!textCheck.ok) {
      return NextResponse.json({ error: textCheck.error }, { status: 400 });
    }

    // At-rest encryption: only ciphertext is persisted. A missing key either
    // fails the request (opt-in strict mode) or degrades to legacy plaintext.
    if (
      isMessageEncryptionRequired() &&
      !isMessageEncryptionEnabled() &&
      textCheck.value
    ) {
      return NextResponse.json(
        {
          error:
            "Message encryption is required but MESSAGE_ENCRYPTION_KEY is not configured.",
        },
        { status: 503 },
      );
    }

    const stored = encryptContentForStorage(
      textCheck.value.substring(0, MAX_MESSAGE_LENGTH),
    );
    const message = await Message.create({
      conversation: (conversation as any)._id,
      sender: new mongoose.Types.ObjectId(session.user.id),
      content: stored.content,
      contentEncrypted: stored.contentEncrypted,
      attachments,
    });
    await Conversation.findByIdAndUpdate((conversation as any)._id, {
      lastMessageAt: new Date(),
    });

    // DM notification for the other participant (honors their `dms` opt-out).
    // The preview is deliberately content-free: message text must not leak
    // into notification documents or Web Push payloads, which are neither
    // encrypted at rest nor end-to-end encrypted in transit.
    try {
      const otherId = (((conversation as any).participants ?? []) as any[])
        .map(String)
        .find((pid) => pid !== session.user.id);
      if (otherId) {
        const preview = attachments.length > 0 ? "Sent an attachment" : "New message";
        await NotificationService.notifyDirectMessage(
          otherId,
          session.user.id,
          String((conversation as any)._id),
          String(message._id),
          preview,
        );
      }
    } catch (notifyError) {
      console.error("Error sending DM notification:", notifyError);
    }

    const clientMessage = withAuthenticatedAttachmentUrls({
      id: String(message._id),
      content: textCheck.value.substring(0, MAX_MESSAGE_LENGTH),
      attachments: ((message.attachments ?? []) as Array<{
        url: string;
        name: string;
        size: number;
        mime: string;
      }>).map((a) => ({
        url: a.url,
        name: a.name,
        size: a.size,
        mime: a.mime,
      })),
      read: message.read,
      createdAt: message.createdAt,
    });

    return NextResponse.json({ message: clientMessage });
  } catch (error) {
    console.error("Error sending message:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/**
 * PATCH /api/conversations/[id]/messages { markRead: true } — mark all
 * messages from the other participant as read. Participants only.
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const conversation = await requireParticipant(id, session.user.id);
    if (!conversation) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }
    const body = await req.json().catch(() => null);
    if (body?.markRead !== true) {
      return NextResponse.json(
        { error: "markRead must be true" },
        { status: 400 },
      );
    }

    const result = await Message.updateMany(
      {
        conversation: (conversation as any)._id,
        sender: { $ne: new mongoose.Types.ObjectId(session.user.id) },
        read: false,
      },
      { read: true },
    );
    return NextResponse.json({
      success: true,
      markedRead: result.modifiedCount ?? 0,
    });
  } catch (error) {
    console.error("Error marking messages read:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/**
 * DELETE /api/conversations/[id]/messages?messageId=<id> — delete a single
 * message. Only the sender may delete their own message. Participants only.
 * Auth required.
 */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await params;
    const url = new URL(req.url);
    const body = await req.json().catch(() => null);
    const messageId =
      url.searchParams.get("messageId") ??
      (typeof body?.messageId === "string" ? body.messageId : "");
    if (!messageId || !mongoose.Types.ObjectId.isValid(messageId)) {
      return NextResponse.json(
        { error: "A valid messageId is required" },
        { status: 400 },
      );
    }
    const conversation = await requireParticipant(id, session.user.id);
    if (!conversation) {
      return NextResponse.json(
        { error: "Conversation not found" },
        { status: 404 },
      );
    }
    const message = await Message.findOne({
      _id: new mongoose.Types.ObjectId(messageId),
      conversation: (conversation as any)._id,
    }).lean();
    if (!message) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 });
    }
    if (String((message as any).sender) !== session.user.id) {
      return NextResponse.json(
        { error: "You can only delete your own messages" },
        { status: 403 },
      );
    }

    // Best-effort removal of stored attachment files.
    for (const a of ((message as any).attachments ?? []) as Array<{
      url?: string;
    }>) {
      try {
        // Accepts both the legacy stored form and the authenticated API form.
        const fileName = attachmentFileName(a?.url);
        if (fileName) {
          await fs.unlink(join(MESSAGES_DIR, fileName)).catch(() => {});
        }
      } catch {
        /* best effort */
      }
    }

    await Message.deleteOne({ _id: (message as any)._id });
    const newest = await Message.findOne({
      conversation: (conversation as any)._id,
    })
      .sort({ createdAt: -1 })
      .select("createdAt")
      .lean();
    await Conversation.findByIdAndUpdate((conversation as any)._id, {
      lastMessageAt:
        (newest as any)?.createdAt ?? (conversation as any).createdAt,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error deleting message:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}

/**
 * Stores multipart-uploaded files under public/uploads/messages and returns
 * validated attachment metadata. REAL bytes are enforced: size cap per tier
 * and magic-byte MIME verification (never trust the client filename/type).
 *
 * The bytes stay in that directory for backward compatibility with existing
 * messages, but the stored URL keeps the legacy `/uploads/messages/...` form
 * only as a storage key: every read path rewrites it to the authenticated
 * `/api/attachments/messages/...` URL, and the public uploads route refuses
 * this directory. Callers must therefore emit URLs via
 * `withAuthenticatedAttachmentUrls()`, never `attachment.url` directly.
 */
async function storeUploadedFiles(
  files: File[],
  isPremium: boolean,
): Promise<
  | { ok: true; value: Array<{ url: string; name: string; size: number; mime: string }> }
  | { ok: false; error: string }
> {
  const { MAX_ATTACHMENTS_PER_MESSAGE } = await import("@/lib/message-limits");
  if (files.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    return {
      ok: false,
      error: `At most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`,
    };
  }
  const limit = attachmentSizeLimitBytes(isPremium);
  const out: Array<{ url: string; name: string; size: number; mime: string }> = [];
  await fs.mkdir(MESSAGES_DIR, { recursive: true });

  for (const file of files) {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length === 0 || buffer.length > limit) {
      const mb = Math.round(limit / (1024 * 1024));
      return {
        ok: false,
        error: `Attachment "${file.name}" exceeds the ${mb}MB ${isPremium ? "Premium" : "free"} limit.`,
      };
    }
    const detected = await fileTypeFromBuffer(buffer).catch(() => undefined);
    const mime = detected?.mime ?? "";
    if (!(ALLOWED_ATTACHMENT_MIMES as readonly string[]).includes(mime)) {
      return {
        ok: false,
        error: `Attachment "${file.name}" has an unsupported file type.`,
      };
    }
    const ext = detected?.ext ?? "bin";
    const safeName = `${Date.now()}_${randomBytes(8).toString("hex")}.${ext}`;
    await fs.writeFile(join(MESSAGES_DIR, safeName), buffer);
    out.push({
      url: `/uploads/messages/${safeName}`,
      name: (file.name || "attachment").slice(0, 120),
      size: buffer.length,
      mime,
    });
  }
  return { ok: true, value: out };
}
