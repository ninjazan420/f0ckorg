import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { readFile, stat } from "fs/promises";
import { join } from "path";
import { authOptions } from "@/lib/auth";

/**
 * Private DM attachments are still stored under `public/uploads/messages`, but
 * they must only be readable through `/api/attachments/messages/<file>`, which
 * requires a session and conversation-participant membership. This public
 * passthrough therefore refuses that directory entirely. Every other uploads
 * path (avatars, originals, thumbnails, …) keeps working exactly as before.
 */

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  try {
    // params auflösen
    const resolvedParams = await params;
    // Join path segments
    const sanitizedPath = resolvedParams.path
      .filter((segment) => {
        // Segmente ablehnen, die mit Punkt beginnen oder verdächtige Zeichen enthalten
        return !segment.startsWith(".") && !/[<>:"|?*\\]/.test(segment);
      })
      .join("/");

    // Prüfen, ob der normalisierte Pfad versucht, auf Verzeichnisse außerhalb zuzugreifen
    if (sanitizedPath.includes("..") || sanitizedPath.startsWith("/")) {
      return new NextResponse("Invalid path", { status: 400 });
    }

    // Private DM attachments: never served through the public uploads path.
    // Segment check (case-insensitive) so no encoding trick can reach the
    // directory. Unauthenticated callers get the same 404 as a missing file;
    // authenticated callers get 403 because there is no ownership check here.
    const requestsMessagesDir =
      (resolvedParams.path ?? []).some(
        (segment) => String(segment).toLowerCase() === "messages",
      ) || sanitizedPath.toLowerCase().startsWith("messages/");
    if (requestsMessagesDir) {
      const session = await getServerSession(authOptions).catch(() => null);
      if (!session?.user) {
        return new NextResponse("Not found", { status: 404 });
      }
      return new NextResponse(
        "Forbidden: message attachments are only available through /api/attachments",
        { status: 403 },
      );
    }

    // Danach den sanitierten Pfad verwenden
    const filePath = join(process.cwd(), "public", "uploads", sanitizedPath);
    console.log("Full file path:", filePath);

    // Check if file exists
    try {
      const stats = await stat(filePath);
      console.log("File exists:", filePath);
      console.log("File size:", stats.size);
    } catch (err) {
      console.error("File not found:", filePath);
      return new NextResponse("File not found", { status: 404 });
    }

    // Determine content type
    let contentType = "application/octet-stream";
    if (sanitizedPath.endsWith(".jpg") || sanitizedPath.endsWith(".jpeg"))
      contentType = "image/jpeg";
    else if (sanitizedPath.endsWith(".png")) contentType = "image/png";
    else if (sanitizedPath.endsWith(".gif")) contentType = "image/gif";

    // Read the file
    const data = await readFile(filePath);

    // Return the file with appropriate headers
    return new NextResponse(data, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-cache, no-store, must-revalidate, max-age=0",
        Pragma: "no-cache",
        Expires: "0",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Cross-Origin-Resource-Policy": "cross-origin",
      },
    });
  } catch (error) {
    console.error("Error serving upload:", error);
    return new NextResponse("Error serving file", { status: 500 });
  }
}
