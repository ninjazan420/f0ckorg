import type { NextApiRequest, NextApiResponse } from "next";
import { getServerSession } from "next-auth";
import { createReadStream } from "fs";
import { realpath, stat } from "fs/promises";
import { resolve } from "path";
import { authOptions } from "@/lib/auth";
import {
  cacheControlForUploadPath,
  contentTypeForUploadPath,
  isPrivateMessageUpload,
  isWithinUploadRoot,
  parseByteRange,
  sanitizeUploadSegments,
} from "@/lib/upload-serving";

/**
 * Node.js file server behind the `/uploads/:path*` -> `/api/uploads/:path*`
 * afterFiles rewrite (next.config.mjs).
 *
 * `next start` snapshots `public/` at boot, so files uploaded afterwards miss
 * the static handler. App Router route handlers cannot serve these media files
 * correctly behind Cloudflare: Next strips `Content-Length` from their
 * streamed responses, which makes Cloudflare ignore byte ranges and return a
 * full `200` instead of `206` (iOS/Safari refuse to play video without 206).
 * The legacy Node API response keeps `Content-Length`, so ranges work.
 *
 * Existing files in the boot snapshot are still served by Next's static
 * handler first; only files created after boot reach this route. Private DM
 * attachments in `public/uploads/messages` are refused here as well as in the
 * proxy, so they remain readable only through `/api/attachments/...`.
 */

export const config = {
  api: {
    bodyParser: false,
    responseLimit: false,
  },
};

const UPLOADS_ROOT = resolve(process.cwd(), "public", "uploads");

function sendPlain(
  res: NextApiResponse,
  status: number,
  body: string | null,
  extraHeaders?: Record<string, string>,
) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (extraHeaders) {
    for (const [name, value] of Object.entries(extraHeaders)) {
      res.setHeader(name, value);
    }
  }
  res.end(body ?? undefined);
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
): Promise<void> {
  try {
    const method = (req.method || "GET").toUpperCase();
    if (method === "OPTIONS") {
      res.statusCode = 204;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Range, Content-Type");
      res.setHeader("Access-Control-Max-Age", "86400");
      res.end();
      return;
    }
    if (method !== "GET" && method !== "HEAD") {
      sendPlain(res, 405, "Method not allowed", { Allow: "GET, HEAD, OPTIONS" });
      return;
    }

    const segments = sanitizeUploadSegments(req.query?.path);
    if (!segments) {
      sendPlain(res, 400, "Invalid path");
      return;
    }

    // Private DM attachments: never served through the public uploads path.
    // Unauthenticated callers get the same 404 as a missing file; authenticated
    // callers get 403 because there is no ownership check here.
    if (isPrivateMessageUpload(segments)) {
      const session = await getServerSession(
        req,
        res,
        authOptions,
      ).catch(() => null);
      if (!session?.user) {
        sendPlain(res, 404, "Not found");
      } else {
        sendPlain(
          res,
          403,
          "Forbidden: message attachments are only available through /api/attachments",
        );
      }
      return;
    }

    const sanitizedPath = segments.join("/");
    const candidatePath = resolve(UPLOADS_ROOT, ...segments);
    if (!isWithinUploadRoot(UPLOADS_ROOT, candidatePath)) {
      sendPlain(res, 400, "Invalid path");
      return;
    }

    let filePath: string;
    let size: number;
    let mtime: Date;
    try {
      const stats = await stat(candidatePath);
      if (!stats.isFile()) {
        sendPlain(res, 404, "File not found");
        return;
      }
      size = stats.size;
      mtime = stats.mtime;

      // Follow symlinks only after proving the real target still lives under
      // the uploads root (e.g. no symlink pointing at /etc/passwd).
      const [realRoot, realFile] = await Promise.all([
        realpath(UPLOADS_ROOT),
        realpath(candidatePath),
      ]);
      if (!isWithinUploadRoot(realRoot, realFile)) {
        sendPlain(res, 400, "Invalid path");
        return;
      }
      filePath = realFile;
    } catch {
      sendPlain(res, 404, "File not found");
      return;
    }

    const range = parseByteRange(req.headers.range, size);
    if (range.kind === "unsatisfiable") {
      sendPlain(res, 416, null, {
        "Content-Range": `bytes */${size}`,
        "Accept-Ranges": "bytes",
      });
      return;
    }

    const isPartial = range.kind === "partial";
    const start = isPartial ? range.start : 0;
    const end = isPartial ? range.end : Math.max(0, size - 1);
    const contentLength = size === 0 ? 0 : end - start + 1;

    res.statusCode = isPartial ? 206 : 200;
    res.setHeader("Content-Type", contentTypeForUploadPath(sanitizedPath));
    res.setHeader("Content-Length", String(contentLength));
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", cacheControlForUploadPath(sanitizedPath));
    res.setHeader("Last-Modified", mtime.toUTCString());
    res.setHeader(
      "ETag",
      `W/"${size.toString(16)}-${Math.floor(mtime.getTime() / 1000).toString(16)}"`,
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Accept-Ranges, Content-Length, Content-Range",
    );
    if (isPartial) {
      res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    }

    if (method === "HEAD" || size === 0) {
      res.end();
      return;
    }

    await new Promise<void>((resolveDone) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolveDone();
      };

      const fileStream = createReadStream(
        filePath,
        isPartial ? { start, end } : undefined,
      );
      fileStream.on("error", (error) => {
        console.error("Error streaming upload:", error);
        fileStream.destroy();
        if (!res.writableEnded) {
          res.destroy(error);
        }
        finish();
      });
      res.once("finish", finish);
      res.once("close", () => {
        if (!res.writableEnded) {
          fileStream.destroy();
        }
        finish();
      });
      fileStream.pipe(res);
    });
  } catch (error) {
    console.error("Error serving upload:", error);
    if (!res.headersSent) {
      sendPlain(res, 500, "Error serving file");
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
