import { NextRequest, NextResponse } from "next/server";
import {
  downloadImageFromUrl,
  isInternalOrPrivateIP,
  UrlFetchError,
} from "@/lib/upload";
import { readFile, unlink } from "fs/promises";

// Liste erlaubter Domains für Bilddownloads
const ALLOWED_DOMAINS = [
  "imgur.com",
  "i.imgur.com",
  "unsplash.com",
  "images.unsplash.com",
  "pexels.com",
  "images.pexels.com",
  // Weitere vertrauenswürdige Domains
];

export async function GET(request: NextRequest) {
  // Get URL parameter
  const url = request.nextUrl.searchParams.get("url");

  if (!url) {
    return NextResponse.json(
      { error: "URL parameter is required" },
      { status: 400 },
    );
  }

  let tempFilePath: string | null = null;
  try {
    const urlObj = new URL(url);

    // SSRF-Schutz: Blockiere Anfragen an interne/private IPs
    if (await isInternalOrPrivateIP(urlObj.hostname)) {
      return NextResponse.json(
        { error: "Internal URLs are not allowed" },
        { status: 403 },
      );
    }

    // Prüfen, ob die Domain erlaubt ist. Label-basiertes Suffix-Matching:
    // erlaubt Subdomains (foo.imgur.com) aber blockiert "evilimgur.com"
    // oder "imgur.com.evil.com".
    const isAllowedDomain = ALLOWED_DOMAINS.some(
      (domain) =>
        urlObj.hostname === domain ||
        urlObj.hostname.endsWith("." + domain),
    );
    if (!isAllowedDomain) {
      return NextResponse.json(
        { error: "Downloads are only allowed from trusted domains" },
        { status: 403 },
      );
    }

    // Download the image from the URL (body is streamed to a temp file).
    const imageData = await downloadImageFromUrl(url);
    tempFilePath = imageData.tempFilePath;
    const fileBuffer = await readFile(tempFilePath);

    // Return the image as a response - convert Buffer to Uint8Array for Web Streams
    const uint8 = new Uint8Array(
      fileBuffer.buffer,
      fileBuffer.byteOffset,
      fileBuffer.byteLength,
    );
    return new Response(uint8 as unknown as BodyInit, {
      headers: {
        "Content-Type": imageData.contentType,
        "Content-Length": fileBuffer.length.toString(),
        "Cache-Control": "public, max-age=86400",
        "Content-Disposition": `filename="${encodeURIComponent(imageData.filename)}"`,
      },
    });
  } catch (error) {
    console.error("Error downloading image:", error);
    // Precise status (413 too large / 504 timeout / 403 internal) instead
    // of a generic 500.
    if (error instanceof UrlFetchError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Failed to download image" },
      { status: 500 },
    );
  } finally {
    // One-off download: the temp file must never outlive this request.
    if (tempFilePath) await unlink(tempFilePath).catch(() => {});
  }
}
