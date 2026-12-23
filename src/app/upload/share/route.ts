import { NextRequest, NextResponse } from "next/server";
import { MAX_UPLOAD_SIZE } from "@/lib/storage-quota";
import {
  asShareText,
  buildShareTags,
  isShareTagListSufficient,
  pickSharedUrl,
} from "@/lib/share-target";
import { getPublicOrigin } from "@/lib/public-url";

/**
 * Web Share Target endpoint (7.0.0, workstream G).
 *
 * The manifest declares `action: "/upload/share"`, so the OS posts the shared
 * file(s) here as multipart/form-data. This route forwards the payload to the
 * existing `/api/upload` — every size, type, rating, quota and rate-limit
 * check stays in exactly one place — and answers with a 303 so the browser
 * always ends on a GET:
 *
 *   file(s) shared  → 303 to `/post/<id>` (or `/upload?shareError=1`)
 *   link shared     → 303 to `/upload?url=<encoded>` (prefilled, not submitted)
 *
 * Nothing is written to disk here, no secret is introduced, and the caller's
 * cookies are forwarded unchanged so a signed-in share keeps its identity
 * (the upload itself is always forced to `rating=safe` + anonymous, which is
 * the only thing an unauthenticated OS share may publish).
 */

export const dynamic = "force-dynamic";

/** The upload API itself rate-limits at 10/min; cap the fan-out the same way. */
const MAX_SHARED_FILES = 10;

function seeOther(_request: NextRequest, path: string): NextResponse {
  return NextResponse.redirect(new URL(path, getPublicOrigin()), 303);
}

function shareError(request: NextRequest): NextResponse {
  return seeOther(request, "/upload?shareError=1");
}

interface UploadApiResponse {
  file?: { id?: unknown };
  files?: { id?: unknown }[];
}

export async function POST(request: NextRequest) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch (error) {
    console.warn(
      "Share target: could not parse the share payload:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return shareError(request);
  }

  const title = asShareText(formData.get("title"));
  const text = asShareText(formData.get("text"));
  const sharedUrl = pickSharedUrl({ url: formData.get("url"), text, title });

  const files = formData
    .getAll("file")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  // Link-only share: hand the URL to the upload page (never auto-submit — the
  // user still has to pick tags and confirm).
  if (files.length === 0) {
    if (sharedUrl) {
      return seeOther(
        request,
        `/upload?url=${encodeURIComponent(sharedUrl)}`,
      );
    }
    return shareError(request);
  }

  if (files.length > MAX_SHARED_FILES) return shareError(request);
  for (const file of files) {
    // Cheap fail-fast mirror of the hard cap; the API re-validates by content.
    if (file.size > MAX_UPLOAD_SIZE) return shareError(request);
  }

  const tags = buildShareTags({
    title,
    text,
    fileName: files[0].name,
    mimeType: files[0].type,
  });
  // The API enforces the 3-tag minimum for every upload; fail here with the
  // documented fallback instead of a confusing rejection later.
  if (!isShareTagListSufficient(tags)) return shareError(request);

  const forward = new FormData();
  for (const file of files) {
    forward.append("file", file, file.name);
  }
  forward.append("rating", "safe");
  forward.append("uploadAnonymously", "true");
  forward.append("tags", JSON.stringify(tags));

  const cookie = request.headers.get("cookie");

  let response: Response;
  try {
    response = await fetch(new URL("/api/upload", request.nextUrl.origin), {
      method: "POST",
      body: forward,
      headers: cookie ? { cookie } : undefined,
      redirect: "manual",
      cache: "no-store",
    });
  } catch (error) {
    console.error(
      "Share target: forwarding to /api/upload failed:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return shareError(request);
  }

  if (!response.ok) {
    const detail = await response
      .text()
      .catch(() => "");
    console.warn(
      `Share target: upload rejected (${response.status}):`,
      detail.slice(0, 300),
    );
    return shareError(request);
  }

  const payload = (await response
    .json()
    .catch(() => null)) as UploadApiResponse | null;
  const id = payload?.file?.id ?? payload?.files?.[0]?.id;
  if (id === undefined || id === null || String(id).trim() === "") {
    console.warn("Share target: upload response carried no post id");
    return shareError(request);
  }

  return seeOther(request, `/post/${encodeURIComponent(String(id))}`);
}
