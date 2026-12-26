import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdir, rm, writeFile } from "fs/promises";
import { join } from "path";
import { Writable } from "stream";
import {
  cacheControlForUploadPath,
  contentTypeForUploadPath,
  isPrivateMessageUpload,
  isWithinUploadRoot,
  parseByteRange,
  sanitizeUploadSegments,
} from "@/lib/upload-serving";

const authState = vi.hoisted(() => ({ session: null as any }));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(async () => authState.session),
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

import handler from "@/pages/api/uploads/[...path]";

describe("upload serving helpers", () => {
  it("maps stored media extensions to playable MIME types", () => {
    expect(contentTypeForUploadPath("original/4749_b2f92682f8d83b2c.mp4")).toBe(
      "video/mp4",
    );
    expect(contentTypeForUploadPath("original/clip.WEBM")).toBe("video/webm");
    expect(contentTypeForUploadPath("original/clip.mov")).toBe("video/quicktime");
    expect(contentTypeForUploadPath("original/img.webp")).toBe("image/webp");
    expect(contentTypeForUploadPath("thumbnails/thumb_1.jpg")).toBe("image/jpeg");
    expect(contentTypeForUploadPath("original/anim.gif")).toBe("image/gif");
    expect(contentTypeForUploadPath("original/unknown.bin")).toBe(
      "application/octet-stream",
    );
    expect(contentTypeForUploadPath("original/no-extension")).toBe(
      "application/octet-stream",
    );
  });

  it("accepts normal upload paths and rejects traversal / dotfiles", () => {
    expect(sanitizeUploadSegments(["original", "4749_abc.mp4"])).toEqual([
      "original",
      "4749_abc.mp4",
    ]);
    expect(
      sanitizeUploadSegments(["thumbnails", "legacy file (1).jpg"]),
    ).toEqual(["thumbnails", "legacy file (1).jpg"]);

    expect(sanitizeUploadSegments([])).toBeNull();
    expect(sanitizeUploadSegments(["..", "secret"])).toBeNull();
    expect(sanitizeUploadSegments(["original", "..", "secret"])).toBeNull();
    expect(sanitizeUploadSegments(["original", "."])).toBeNull();
    expect(sanitizeUploadSegments([".env"])).toBeNull();
    expect(sanitizeUploadSegments(["original", "a/b.mp4"])).toBeNull();
    expect(sanitizeUploadSegments(["original", "a\\b.mp4"])).toBeNull();
    expect(sanitizeUploadSegments(["original", "bad\u0000name.mp4"])).toBeNull();
    expect(sanitizeUploadSegments(["original", "a..mp4"])).toBeNull();
  });

  it("flags private message uploads case-insensitively", () => {
    expect(isPrivateMessageUpload(["messages", "secret.png"])).toBe(true);
    expect(isPrivateMessageUpload(["Messages", "secret.png"])).toBe(true);
    expect(isPrivateMessageUpload(["original", "messages", "x.png"])).toBe(true);
    expect(isPrivateMessageUpload(["original", "a.mp4"])).toBe(false);
  });

  it("keeps resolved candidates inside the uploads root", () => {
    const root = "/srv/app/public/uploads";
    expect(isWithinUploadRoot(root, "/srv/app/public/uploads/original/a.mp4")).toBe(
      true,
    );
    expect(isWithinUploadRoot(root, root)).toBe(false);
    expect(isWithinUploadRoot(root, "/srv/app/public/uploads/../secret")).toBe(
      false,
    );
    expect(isWithinUploadRoot(root, "/etc/passwd")).toBe(false);
  });

  it("parses single byte ranges with clamping and 416 detection", () => {
    expect(parseByteRange(null, 100)).toEqual({ kind: "full" });
    expect(parseByteRange("bytes=0-9", 100)).toEqual({
      kind: "partial",
      start: 0,
      end: 9,
    });
    expect(parseByteRange("bytes=90-", 100)).toEqual({
      kind: "partial",
      start: 90,
      end: 99,
    });
    expect(parseByteRange("bytes=-10", 100)).toEqual({
      kind: "partial",
      start: 90,
      end: 99,
    });
    expect(parseByteRange("bytes=-500", 100)).toEqual({
      kind: "partial",
      start: 0,
      end: 99,
    });
    expect(parseByteRange("bytes=50-500", 100)).toEqual({
      kind: "partial",
      start: 50,
      end: 99,
    });
    expect(parseByteRange("bytes=100-", 100)).toEqual({
      kind: "unsatisfiable",
    });
    expect(parseByteRange("bytes=9-2", 100)).toEqual({
      kind: "unsatisfiable",
    });
    expect(parseByteRange("bytes=0-9", 0)).toEqual({
      kind: "unsatisfiable",
    });
    expect(parseByteRange("bytes=abc", 100)).toEqual({ kind: "full" });
    expect(parseByteRange("bytes=0-1,5-6", 100)).toEqual({ kind: "full" });
    expect(parseByteRange("items=0-1", 100)).toEqual({ kind: "full" });
  });

  it("matches the public cache policy per upload directory", () => {
    expect(cacheControlForUploadPath("original/a.mp4")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(cacheControlForUploadPath("thumbnails/a.jpg")).toBe(
      "public, max-age=86400, stale-while-revalidate=604800",
    );
  });
});

describe("/api/uploads/[...path] handler", () => {
  const tempDir = join(process.cwd(), "public", "uploads", "temp");
  const fileName = `vitest-upload-serving-${process.pid}.mp4`;
  const filePath = join(tempDir, fileName);
  const body = Buffer.from("0123456789abcdef");

  class MockResponse extends Writable {
    statusCode = 200;
    headers = new Map<string, string>();
    chunks: Buffer[] = [];

    setHeader(name: string, value: string | number | readonly string[]) {
      this.headers.set(
        name.toLowerCase(),
        Array.isArray(value) ? value.join(", ") : String(value),
      );
      return this;
    }

    getHeader(name: string) {
      return this.headers.get(name.toLowerCase());
    }

    removeHeader(name: string) {
      this.headers.delete(name.toLowerCase());
    }

    _write(
      chunk: Buffer | string,
      encoding: BufferEncoding,
      callback: (error?: Error | null) => void,
    ) {
      this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      callback();
    }

    body() {
      return Buffer.concat(this.chunks);
    }
  }

  async function callHandler(
    method: string,
    path: string[],
    headers: Record<string, string> = {},
  ) {
    const req = {
      method,
      headers,
      query: { path },
    } as any;
    const res = new MockResponse();
    await handler(req, res as any);
    return res;
  }

  beforeAll(async () => {
    await mkdir(tempDir, { recursive: true });
    await writeFile(filePath, body);
  });

  afterEach(() => {
    authState.session = null;
  });

  afterAll(async () => {
    await rm(filePath, { force: true });
  });

  it("streams full files with the real video MIME type and Content-Length", async () => {
    const res = await callHandler("GET", ["temp", fileName]);
    expect(res.statusCode).toBe(200);
    expect(res.getHeader("content-type")).toBe("video/mp4");
    expect(res.getHeader("content-length")).toBe(String(body.length));
    expect(res.getHeader("accept-ranges")).toBe("bytes");
    expect(res.getHeader("cache-control")).toContain("max-age=");
    expect(res.body()).toEqual(body);
  });

  it("answers byte-range requests with 206 and the requested slice", async () => {
    const res = await callHandler("GET", ["temp", fileName], {
      range: "bytes=4-7",
    });
    expect(res.statusCode).toBe(206);
    expect(res.getHeader("content-range")).toBe(
      `bytes 4-7/${body.length}`,
    );
    expect(res.getHeader("content-length")).toBe("4");
    expect(res.body().toString()).toBe("4567");
  });

  it("supports HEAD without streaming a body but keeps Content-Length", async () => {
    const res = await callHandler("HEAD", ["temp", fileName]);
    expect(res.statusCode).toBe(200);
    expect(res.getHeader("content-type")).toBe("video/mp4");
    expect(res.getHeader("content-length")).toBe(String(body.length));
    expect(res.body().length).toBe(0);
  });

  it("returns 416 for unsatisfiable ranges", async () => {
    const res = await callHandler("GET", ["temp", fileName], {
      range: "bytes=999-1000",
    });
    expect(res.statusCode).toBe(416);
    expect(res.getHeader("content-range")).toBe(
      `bytes */${body.length}`,
    );
  });

  it("rejects traversal attempts and hides private message files", async () => {
    const traversal = await callHandler("GET", ["..", "secret"]);
    expect(traversal.statusCode).toBe(400);

    const anonymous = await callHandler("GET", ["messages", "secret.png"]);
    expect(anonymous.statusCode).toBe(404);

    authState.session = { user: { id: "user-1" } };
    const signedIn = await callHandler("GET", ["messages", "secret.png"]);
    expect(signedIn.statusCode).toBe(403);
  });

  it("handles OPTIONS and rejects unsupported methods", async () => {
    const options = await callHandler("OPTIONS", ["temp", fileName]);
    expect(options.statusCode).toBe(204);
    expect(options.getHeader("access-control-allow-methods")).toContain(
      "GET, HEAD, OPTIONS",
    );

    const post = await callHandler("POST", ["temp", fileName]);
    expect(post.statusCode).toBe(405);
  });
});
