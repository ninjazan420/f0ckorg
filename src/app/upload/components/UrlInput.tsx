"use client";
import { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { useSession } from "next-auth/react";

export interface PreviewImageUrlData {
  url: string;
  previewUrl?: string;
  tempFilePath?: string; // Pfad zur temporären Datei auf dem Server
  dimensions?: {
    width: number;
    height: number;
  };
}

export function UrlInput({
  onUrlAdd,
  onImagePaste,
  initialUrl,
  premium = false,
}: {
  onUrlAdd: (urlData: PreviewImageUrlData) => void;
  onImagePaste?: (files: File[]) => void;
  /** Prefill (e.g. from `/upload?url=`); never auto-submits. */
  initialUrl?: string;
  /** URL imports are a Premium feature - stated before the upload starts. */
  premium?: boolean;
}) {
  const { status } = useSession();
  const [url, setUrl] = useState(initialUrl ?? "");
  const [isImageUrl, setIsImageUrl] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Last URL that failed, so the user gets a one-click retry path.
  const [lastFailedUrl, setLastFailedUrl] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Abort an in-flight download when the component unmounts; the server
  // removes its partial temp file when the request is aborted.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Die checkIfImageUrl-Funktion außerhalb des useEffect definieren, um stabile Referenzen zu gewährleisten
  const checkIfImageUrl = useCallback(async (urlToCheck: string) => {
    if (!urlToCheck || !urlToCheck.trim()) {
      setIsImageUrl(false);
      setPreviewImage(null);
      return;
    }

    try {
      const urlObj = new URL(urlToCheck);
      // Quick check for common image extensions
      const imageExtensions = [
        ".jpg",
        ".jpeg",
        ".png",
        ".gif",
        ".webp",
        ".avif",
        ".svg",
      ];
      const hasImageExtension = imageExtensions.some((ext) =>
        urlObj.pathname.toLowerCase().endsWith(ext),
      );

      if (hasImageExtension) {
        setIsImageUrl(true);
        // Try to load image for preview
        setPreviewImage(urlToCheck);
        return;
      }

      // For other URLs, we might need a more sophisticated check
      // This is kept simple for this implementation
      setIsImageUrl(false);
      setPreviewImage(null);
    } catch (e) {
      // Not a valid URL
      setIsImageUrl(false);
      setPreviewImage(null);
      setError("Invalid URL format");
    }
  }, []);

  // URL überprüfen, wenn sich die URL ändert
  useEffect(() => {
    if (!url.trim()) {
      setIsImageUrl(false);
      setIsChecking(false);
      setPreviewImage(null);
      return;
    }

    setIsChecking(true);
    setError(null);

    const timer = setTimeout(() => {
      checkIfImageUrl(url);
      setIsChecking(false);
    }, 300);

    return () => clearTimeout(timer);
  }, [url, checkIfImageUrl]);

  // Function to download the image and get a temporary file path
  const downloadImage = useCallback(
    async (imageUrl: string): Promise<PreviewImageUrlData> => {
      setIsDownloading(true);
      setError(null);
      setLastFailedUrl(null);
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        // Call the API endpoint to download the image
        const response = await fetch(
          `/api/download-temp-image?url=${encodeURIComponent(imageUrl)}`,
          { signal: controller.signal },
        );

        if (!response.ok) {
          // The route sends an actionable message that names the real limit.
          const data = await response.json().catch(() => null);
          throw new Error(
            data?.error || `Failed to download image (HTTP ${response.status})`,
          );
        }

        const data = await response.json();

        console.log("Image downloaded successfully:", data);

        return {
          url: imageUrl,
          previewUrl: data.previewUrl,
          tempFilePath: data.tempFilePath,
          dimensions: data.dimensions,
        };
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Error downloading image:", error);
          const message =
            error instanceof Error
              ? error.message
              : "Failed to download image.";
          setError(message);
          setLastFailedUrl(imageUrl);
        }
        throw error;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setIsDownloading(false);
      }
    },
    [],
  );

  // Handle paste events
  useEffect(() => {
    const urlInputElement = document.querySelector('input[type="url"]');

    const handleInputPaste = (e: ClipboardEvent) => {
      // Nur verarbeiten, wenn dieses Input-Element fokussiert ist
      if (document.activeElement !== urlInputElement) return;

      // Zuerst prüfen, ob Bilder in der Zwischenablage sind
      if (e.clipboardData && e.clipboardData.files.length > 0) {
        const file = e.clipboardData.files[0];
        if (file.type.startsWith("image/")) {
          e.preventDefault(); // Standard-Einfügen verhindern
          e.stopPropagation(); // WICHTIG: Verhindert Event-Bubbling zum globalen Handler

          // Statt einer Blob-URL im Eingabefeld,
          // Ereignis auslösen und an übergeordnete Komponente weiterleiten
          if (onImagePaste) {
            onImagePaste([file]);
          }

          // Optional: Kurze Information anzeigen
          setError("Image pasted and added to upload list");
          setTimeout(() => setError(null), 3000);

          return;
        }
      }

      // Dann versuchen, Text als URL zu verarbeiten
      if (e.clipboardData && e.clipboardData.getData("text")) {
        const text = e.clipboardData.getData("text");
        try {
          new URL(text); // URL validieren
          setUrl(text);
          e.preventDefault(); // Verhindere Standard-Einfügen
          e.stopPropagation(); // WICHTIG: Verhindert Event-Bubbling zum globalen Handler
        } catch (err) {
          // Kein gültiger URL, weiter mit Standard-Paste
        }
      }
    };
    if (urlInputElement) {
      (urlInputElement as HTMLElement).addEventListener(
        "paste",
        handleInputPaste as EventListener,
      );
      return () =>
        (urlInputElement as HTMLElement).removeEventListener(
          "paste",
          handleInputPaste as EventListener,
        );
    }

    return undefined;
  }, [onImagePaste]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // The server enforces this too (403 PREMIUM_REQUIRED); checking here keeps
    // the user from firing a request that can only fail.
    if (!premium || status !== "authenticated") {
      setError(
        status === "authenticated"
          ? "URL uploads are a Premium feature."
          : "Sign in and upgrade to Premium to import from a URL.",
      );
      return;
    }
    if (url.trim()) {
      if (isImageUrl) {
        try {
          // Download the image and get the temporary file path
          const urlData = await downloadImage(url.trim());
          onUrlAdd(urlData);
          setUrl("");
          setIsImageUrl(false);
          setPreviewImage(null);
        } catch (err) {
          console.error("Error downloading image:", err);
        }
      } else {
        setError("URL doesn't appear to be an image");
      }
    }
  };

  const handleRetry = async () => {
    if (!lastFailedUrl || isDownloading) return;
    try {
      const urlData = await downloadImage(lastFailedUrl);
      onUrlAdd(urlData);
      setLastFailedUrl(null);
      setError(null);
      setUrl("");
      setIsImageUrl(false);
      setPreviewImage(null);
    } catch {
      // The error state (including the retry button) is already set.
    }
  };

  return (
    <div className="space-y-2">
      {status !== "loading" && !premium && (
        <div
          role="note"
          className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-3 py-2 text-[11px] leading-relaxed text-purple-700 dark:text-purple-300"
        >
          <span className="font-semibold">URL uploads are a Premium feature.</span>{" "}
          {status === "authenticated" ? (
            <Link href="/premium" className="underline hover:no-underline">
              Upgrade to import from a link
            </Link>
          ) : (
            <>
              <Link href="/login" className="underline hover:no-underline">
                Sign in
              </Link>{" "}
              and{" "}
              <Link href="/premium" className="underline hover:no-underline">
                upgrade
              </Link>{" "}
              to import from a link. Direct file uploads stay free.
            </>
          )}
        </div>
      )}
      <form onSubmit={handleSubmit} className="flex gap-2">
        <div className="flex-1 relative">
          <label htmlFor="upload-url-input" className="sr-only">
            Image direct link or URL
          </label>
          <input
            id="upload-url-input"
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste image directlink or URL here..."
            disabled={!premium || status !== "authenticated"}
            className={`w-full p-1 rounded-lg border ${
              isImageUrl
                ? "border-green-300 dark:border-green-700"
                : "border-gray-200 dark:border-gray-700"
            } bg-white/50 dark:bg-gray-800/50 text-gray-800 dark:text-gray-200 placeholder-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:cursor-not-allowed disabled:opacity-60`}
          />
          {isImageUrl && !isDownloading && (
            <div className="absolute right-3 top-1/2 transform -translate-y-1/2 text-green-500" aria-hidden="true">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                className="h-5 w-5"
                viewBox="0 0 20 20"
                fill="currentColor"
              >
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                  clipRule="evenodd"
                />
              </svg>
            </div>
          )}
          {(isChecking || isDownloading) && (
            <div
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-600 dark:text-gray-400"
              role="status"
            >
              <span className="sr-only">
                {isDownloading ? "Downloading image…" : "Checking URL…"}
              </span>
              <svg
                className="animate-spin h-5 w-5"
                aria-hidden="true"
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                ></circle>
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                ></path>
              </svg>
            </div>
          )}
        </div>
        <button
          type="submit"
          disabled={
            !isImageUrl ||
            isChecking ||
            isDownloading ||
            !premium ||
            status !== "authenticated"
          }
          aria-label={isDownloading ? "Downloading image" : "Add URL to upload list"}
          aria-busy={isDownloading || isChecking}
          className={`relative h-8 px-4 rounded-lg overflow-hidden transition-all duration-500 group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 ${
            !isImageUrl ||
            isChecking ||
            isDownloading ||
            !premium ||
            status !== "authenticated"
              ? "bg-gray-400 cursor-not-allowed"
              : "bg-gradient-to-b from-[#654358] via-[#17092A] to-[#2F0D64]"
          }`}
        >
          <span className="relative z-10 text-white">
            {isDownloading ? "Downloading..." : "Add URL"}
          </span>
          {isImageUrl && !isChecking && !isDownloading && (
            <div className="absolute inset-0 opacity-0 transition-opacity duration-300 bg-gradient-to-r from-[#2A1736]/20 via-[#C787F6]/10 to-[#2A1736]/20 group-hover:opacity-100"></div>
          )}
        </button>
      </form>

      {isDownloading && (
        <div role="status" aria-live="polite" className="space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded bg-gray-200 dark:bg-gray-700">
            <div className="h-full w-1/3 animate-pulse rounded bg-purple-500" />
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400">
            Downloading and validating the image… large GIFs can take a moment.
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-red-600 dark:text-red-400 text-sm"
        >
          <span>{error}</span>
          {lastFailedUrl && (
            <button
              type="button"
              onClick={handleRetry}
              disabled={isDownloading}
              className="rounded border border-red-300 px-2 py-0.5 text-xs font-medium hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-800 dark:hover:bg-red-900/20"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {previewImage && (
        <div className="mt-2 relative w-full">
          <div className="rounded-lg p-2 border border-gray-200 dark:border-gray-700 bg-white/20 dark:bg-gray-800/20">
            <div className="text-xs text-gray-600 dark:text-gray-400 mb-2">
              Image Preview:
            </div>
            <div className="relative h-40 bg-gray-100 dark:bg-gray-800 rounded-lg overflow-hidden">
              <Image
                src={previewImage}
                alt="Image preview"
                fill
                style={{ objectFit: "contain" }}
                onError={() => {
                  setError("Failed to load image preview");
                  setIsImageUrl(false);
                  setPreviewImage(null);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
