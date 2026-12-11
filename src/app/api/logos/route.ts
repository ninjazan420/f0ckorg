import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { normalizePngLogoPath } from "@/logos/utils";

export const dynamic = "force-dynamic";

/**
 * Known-good fallback. These files ship with the repo under `public/logos/`.
 * Returned whenever the directory cannot be read (e.g. standalone production
 * builds where `public/` is served but not visible on disk), so the homepage
 * never ends up with an empty logo slot.
 */
export const FALLBACK_LOGOS = [
  "/logos/1.png",
  "/logos/2.png",
  "/logos/3.png",
  "/logos/4.png",
  "/logos/5.png",
];

const CACHE_HEADERS = {
  "Cache-Control": "public, max-age=300, s-maxage=600",
};

export async function GET() {
  try {
    const logosDirectory = path.join(process.cwd(), "public", "logos");
    const entries = await fs.readdir(logosDirectory, { withFileTypes: true });

    const logos = entries
      .filter((entry) => entry.isFile())
      .map((entry) => normalizePngLogoPath(entry.name))
      .filter((value): value is string => Boolean(value))
      .sort((a, b) => a.localeCompare(b));

    if (logos.length === 0) {
      return NextResponse.json({ logos: FALLBACK_LOGOS }, { headers: CACHE_HEADERS });
    }

    return NextResponse.json({ logos }, { headers: CACHE_HEADERS });
  } catch (error) {
    console.warn("Failed to read logos directory, serving fallback list:", error);
    return NextResponse.json({ logos: FALLBACK_LOGOS }, { headers: CACHE_HEADERS });
  }
}
