import { readFile } from "fs/promises";
import { join } from "path";
import { NextRequest, NextResponse } from "next/server";
import { isPathWithinBase, validateAndSanitizePath } from "@/lib/path-utils";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string }> },
) {
  try {
    // Get path parameter (may include subdirectories)
    // Ensure the path parameter is resolved
    const resolvedParams = await params;

    // Since we now use the path directly without URL encoding, we must
    // ensure that the path is correct and does not allow unauthorized access
    const imagePath = validateAndSanitizePath(resolvedParams.path);
    if (!imagePath) {
      return new NextResponse("Invalid path", { status: 400 });
    }

    // Determine image type
    const imageType = imagePath.endsWith(".png")
      ? "image/png"
      : imagePath.endsWith(".jpg") || imagePath.endsWith(".jpeg")
        ? "image/jpeg"
        : imagePath.endsWith(".gif")
          ? "image/gif"
          : "image/jpeg";

    // Log the requested path for debugging
    console.log("Requested image path:", imagePath);

    // Construct the path to the file in public/uploads with error handling
    let filePath;
    try {
      filePath = join(process.cwd(), "public", "uploads", imagePath);
      const uploadsBase = join(process.cwd(), "public", "uploads");
      if (!isPathWithinBase(uploadsBase, imagePath)) {
        return new NextResponse("Invalid path", { status: 400 });
      }
      console.log("Full file path:", filePath);
    } catch (error) {
      console.error("Error constructing file path:", error);
      return new NextResponse("Invalid path", { status: 400 });
    }

    // Read the image file
    try {
      const data = await readFile(filePath);

      // Return the image with cache headers for better performance
      return new NextResponse(data, {
        headers: {
          "Content-Type": imageType,
          "Cache-Control": "public, max-age=86400, s-maxage=604800, immutable",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Cross-Origin-Resource-Policy": "cross-origin",
        },
      });
    } catch (error) {
      console.error(`Error reading file at ${filePath}:`, error);
      return new NextResponse("Image not found", { status: 404 });
    }
  } catch (error) {
    console.error("Error loading image:", error);
    return new NextResponse("Image not found", { status: 404 });
  }
}
