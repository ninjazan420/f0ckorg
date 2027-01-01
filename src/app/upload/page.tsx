"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import { UploadBox } from "./components/UploadBox";
import { usePremiumSettings } from "@/hooks/usePremiumSettings";
import { UploadOptions } from "./components/UploadOptions";
import { AutoTagCard } from "./components/AutoTagCard";
import { FileList } from "./components/FileList";
import { UrlInput, PreviewImageUrlData } from "./components/UrlInput";
import { BatchTagging } from "./components/BatchTagging";
import { Loader2 } from "lucide-react";
import {
  TAG_MAX_COUNT,
  TAG_MIN_COUNT,
  normalizeTag,
  unionTags,
} from "@/lib/tags";

export interface FileItem {
  id: string;
  name: string;
  type: "file" | "url";
  size?: number;
  tags: string[];
  index: number;
  thumbnail?: string;
  dimensions?: { width: number; height: number };
  format?: string;
  contentRating: "safe" | "sketchy" | "unsafe";
  error?: string;
  tempFilePath?: string; // Added missing property
  fileObject?: File; // Added for file uploads
  uploadStatus?: "pending" | "uploading" | "success" | "failed";
  uploadProgress?: number;
}

/** Near-duplicate warning returned by /api/upload (`file.duplicateOf`). */
interface DuplicateWarning {
  itemName: string;
  newPostId: string;
  original: {
    postId: string;
    title: string;
    thumbnailUrl: string;
    distance: number;
  };
}

export default function UploadPage() {
  const router = useRouter();
  const { data: session } = useSession();
  const premiumSettings = usePremiumSettings();
  const isPremiumOrAdmin =
    premiumSettings.isPremium ??
    ["premium", "admin", "moderator"].includes(session?.user?.role || "");
  // const [files, setFiles] = useState<File[]>([]); // No longer needed, managed by fileItems
  // const [urlData, setUrlData] = useState<PreviewImageUrlData[]>([]); // No longer needed, managed by fileItems
  const [error, setError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  // const [isProcessingUrls, setIsProcessingUrls] = useState(false); // Covered by isUploading or specific item states
  // const [fileRatings, setFileRatings] = useState<{[key: string]: 'safe' | 'sketchy' | 'unsafe'}>({}); // Moved to FileItem
  const [fileItems, setFileItems] = useState<FileItem[]>([]);
  const [processingPaste, setProcessingPaste] = useState(false);
  // Prefilled link (PWA share target → /upload?url=<encoded>).
  const [prefillUrl, setPrefillUrl] = useState<string | null>(null);
  // Near-duplicate warnings from the last upload (never auto-navigated past).
  const [duplicateWarnings, setDuplicateWarnings] = useState<
    DuplicateWarning[]
  >([]);
  const [options, setOptions] = useState({
    skipDuplicate: true, // Default, can be changed by UploadOptions component
    forceUploadSimilar: false,
    uploadAnonymously: false,
    autoTag: false,
  });
  // Auto-tag is premium-only and cannot run for anonymous uploads (there is no
  // account to authorize the sidecar call).
  const autoTagActive =
    options.autoTag && isPremiumOrAdmin && !options.uploadAnonymously;

  // itemMap and getItemTags can be simplified or adjusted if tags are always directly on fileItems
  const getItemTags = useCallback(
    (itemId: string): string[] => {
      const item = fileItems.find((fi) => fi.id === itemId);
      return item ? item.tags : [];
    },
    [fileItems],
  );

  const uuidv4 = () => {
    const c = (typeof globalThis !== "undefined"
      ? globalThis.crypto
      : undefined) as Partial<Crypto> | undefined;
    if (typeof c?.randomUUID === "function") return c.randomUUID();
    if (typeof c?.getRandomValues === "function") {
      const bytes = c.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
    return `id-${Date.now()}`;
  };

  const handleFileDrop = useCallback(
    async (acceptedFiles: File[], acceptedUrlsInput?: string[]) => {
      setError(null);
      let localErrorAccumulator = "";
      const newItemsToAdd: FileItem[] = [];

      for (const file of acceptedFiles) {
        // Check GIF size against premium limits
        const isGif = file.type === "image/gif";
        const gifLimit = isGif ? (isPremiumOrAdmin ? 50 * 1024 * 1024 : 10 * 1024 * 1024) : 100 * 1024 * 1024;
        const isValidSize = file.size <= gifLimit;
        if (!isValidSize) {
          if (isGif) {
            localErrorAccumulator += `GIF "${file.name}" exceeds ${isPremiumOrAdmin ? '50MB' : '10MB'} limit${isPremiumOrAdmin ? '' : ' (50MB with Premium)'}. `;
          } else {
            localErrorAccumulator += `File "${file.name}" exceeds 100MB limit. `;
          }
          continue;
        }
        const isValidType = [
          // Image formats
          "image/jpeg",
          "image/png",
          "image/x-png",
          "image/gif",
          "image/webp",
          "image/avif",
          "image/heif",
          "image/heic",
          "image/bmp",
          "image/tiff",
          "image/apng",
          // Video formats
          "video/webm",
          "video/mp4",
          "video/quicktime",
          "video/avi",
          "video/x-msvideo",
          "video/mkv",
          "video/x-matroska",
          "video/ogg",
          // Legacy support
          "application/x-shockwave-flash",
        ].includes(file.type);
        if (!isValidType) {
          localErrorAccumulator += `File "${file.name}": Format is not supported yet; `;
          continue;
        }
        if (
          options.skipDuplicate &&
          fileItems.some(
            (fi) =>
              fi.type === "file" &&
              fi.name === file.name &&
              fi.size === file.size,
          )
        ) {
          localErrorAccumulator += `File "${file.name}" was already in upload process (skipped); `;
          continue;
        }
        const thumbnailUrl = URL.createObjectURL(file);
        newItemsToAdd.push({
          id: uuidv4(),
          name: file.name,
          type: "file",
          size: file.size,
          tags: [],
          index: fileItems.length + newItemsToAdd.length,
          thumbnail: thumbnailUrl,
          format: file.type || "",
          contentRating: "safe",
          fileObject: file, // Keep the file object for upload
        } as FileItem); // Type assertion for fileObject
      }

      if (acceptedUrlsInput) {
        for (const url of acceptedUrlsInput) {
          try {
            new URL(url); // Validate URL
            if (
              options.skipDuplicate &&
              fileItems.some((fi) => fi.type === "url" && fi.name === url)
            ) {
              localErrorAccumulator += `URL "${url}" was already in upload process (skipped); `;
              continue;
            }
            setIsUploading(true); // Indicate processing
            const response = await fetch(
              `/api/preview-url?url=${encodeURIComponent(url)}`,
            );
            setIsUploading(false);
            if (!response.ok) throw new Error("Failed to fetch preview");
            const data = await response.json();
            newItemsToAdd.push({
              id: uuidv4(),
              name: url,
              type: "url",
              tags: [],
              index: fileItems.length + newItemsToAdd.length,
              thumbnail: data.previewUrl || "/uploads/temp/placeholder.jpg",
              contentRating: "safe",
              tempFilePath: data.tempFilePath || "",
              dimensions: data.dimensions,
            });
          } catch (err) {
            setIsUploading(false);
            localErrorAccumulator += `Error processing URL "${url}": ${(err as Error).message}; `;
            newItemsToAdd.push({
              id: uuidv4(),
              name: url,
              type: "url",
              tags: [],
              index: fileItems.length + newItemsToAdd.length,
              thumbnail: "/uploads/temp/placeholder.jpg",
              contentRating: "safe",
              error: `Failed to process URL: ${(err as Error).message}`,
            });
          }
        }
      }

      if (newItemsToAdd.length > 0) {
        setFileItems((prevItems) => [...prevItems, ...newItemsToAdd]);
      }
      if (localErrorAccumulator) {
        setError((prevError) =>
          prevError ? prevError + localErrorAccumulator : localErrorAccumulator,
        );
      }
    },
    // NOTE: isPremiumOrAdmin is intentionally in the deps — without it the
    // GIF tier pre-check below would close over a stale (logged-out) role
    // and wrongly enforce the 10MB free limit for premium users whose
    // session resolves after mount.
    [fileItems, options.skipDuplicate, isPremiumOrAdmin],
  );

  const handleUrlAdd = useCallback(
    (urlDataInput: PreviewImageUrlData) => {
      setError(null);
      setFileItems((prevItems) => {
        if (
          options.skipDuplicate &&
          prevItems.some(
            (fi) => fi.type === "url" && fi.name === urlDataInput.url,
          )
        ) {
          setError(
            `URL "${urlDataInput.url}" was already in upload process (skipped).`,
          );
          return prevItems;
        }

        return [
          ...prevItems,
          {
            id: uuidv4(),
            name: urlDataInput.url,
            type: "url",
            tags: [],
            index: prevItems.length,
            thumbnail:
              urlDataInput.previewUrl || "/uploads/temp/placeholder.jpg",
            contentRating: "safe",
            tempFilePath: urlDataInput.tempFilePath || "",
            dimensions: urlDataInput.dimensions,
          },
        ];
      });
    },
    [options.skipDuplicate],
  );

  const handleRemoveItem = useCallback((itemId: string) => {
    setFileItems((prevItems) => {
      const itemToRemove = prevItems.find((item) => item.id === itemId);
      if (
        itemToRemove?.thumbnail &&
        itemToRemove.thumbnail.startsWith("blob:")
      ) {
        URL.revokeObjectURL(itemToRemove.thumbnail);
      }
      return prevItems.filter((item) => item.id !== itemId);
    });
  }, []);

  const handleClearAll = useCallback(() => {
    fileItems.forEach((item) => {
      if (item.thumbnail && item.thumbnail.startsWith("blob:")) {
        URL.revokeObjectURL(item.thumbnail);
      }
    });
    setFileItems([]);
    setDuplicateWarnings([]);
    setError(null);
  }, [fileItems]);

  const handleUpdateItemRating = useCallback(
    (itemId: string, rating: "safe" | "sketchy" | "unsafe") => {
      setFileItems((prevItems) =>
        prevItems.map((item) =>
          item.id === itemId
            ? { ...item, contentRating: rating, error: undefined }
            : item,
        ),
      );
    },
    [],
  );

  const handleUpdateItemTags = useCallback(
    (itemId: string, tags: string[], errorMsg?: string) => {
      setFileItems((prevItems) =>
        prevItems.map((item) =>
          item.id === itemId
            ? { ...item, tags: tags, error: errorMsg || undefined }
            : item,
        ),
      );
    },
    [],
  );

  /**
   * Loss-free tag append. Unions `tagsToAdd` into the CURRENT item state via
   * a functional update, so rapid successive commits (typing + paste +
   * suggestions) accumulate instead of overwriting each other. This fixes
   * the stale-snapshot race that dropped the first-entered tags.
   */
  const handleAppendItemTags = useCallback(
    (itemId: string, tagsToAdd: string[]) => {
      if (tagsToAdd.length === 0) return;
      setFileItems((prevItems) =>
        prevItems.map((item) =>
          item.id === itemId
            ? {
                ...item,
                tags: unionTags(item.tags, tagsToAdd),
                error: undefined,
              }
            : item,
        ),
      );
    },
    [],
  );

  /** Error-only setter: never touches the tag list, so it cannot drop tags. */
  const handleSetItemError = useCallback(
    (itemId: string, errorMsg: string | undefined) => {
      setFileItems((prevItems) =>
        prevItems.map((item) =>
          item.id === itemId
            ? { ...item, error: errorMsg || undefined }
            : item,
        ),
      );
    },
    [],
  );

  const hasFiles = fileItems.length > 0; // Updated to use fileItems

  /**
   * Share-target hydration: `/upload?url=<encoded>` prefills the URL field and
   * `/upload?shareError=1` explains a failed share. Read from
   * `window.location` in an effect (no Suspense boundary needed in the App
   * Router) and strip the params so a reload/back-nav does not repeat it.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const sharedUrl = params.get("url");
    const shareFailed = params.get("shareError") === "1";
    if (!sharedUrl && !shareFailed) return;

    if (sharedUrl) setPrefillUrl(sharedUrl);
    if (shareFailed) {
      setError(
        (prev) =>
          prev ??
          "Sharing failed: the shared file could not be uploaded. Please pick it here and add tags — or share a direct image link instead.",
      );
    }
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname,
    );
  }, []);

  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      if (processingPaste) return;

      try {
        setProcessingPaste(true);

        const activeEl = document.activeElement;
        const isInputEmpty =
          activeEl instanceof HTMLInputElement && !activeEl.value;

        if (
          activeEl instanceof HTMLInputElement ||
          activeEl instanceof HTMLTextAreaElement
        ) {
          if (!isInputEmpty) {
            return;
          }
        }

        if (e.clipboardData && e.clipboardData.files.length > 0) {
          e.preventDefault();
          const filesArray = Array.from(e.clipboardData.files);
          handleFileDrop(filesArray);
          return;
        }

        if (e.clipboardData && e.clipboardData.getData("text")) {
          const text = e.clipboardData.getData("text");
          try {
            new URL(text);
          } catch (e) {
            // Keine gültige URL, ignorieren
          }
        }
      } finally {
        setTimeout(() => setProcessingPaste(false), 100);
      }
    };

    window.addEventListener("paste", handleGlobalPaste);
    return () => window.removeEventListener("paste", handleGlobalPaste);
  }, [handleFileDrop, processingPaste]);

  useEffect(() => {
    if (processingPaste || isUploading) {
      // Changed from isProcessingUrls
      document.body.style.cursor = "wait";
    } else {
      document.body.style.cursor = "default";
    }
    return () => {
      document.body.style.cursor = "default";
    };
  }, [processingPaste, isUploading]); // Changed from isProcessingUrls

  const handleUpload = useCallback(async () => {
    setIsUploading(true);
    setError(null);
    setDuplicateWarnings([]);
    let overallUploadSuccess = true;

    let itemsToProcess = fileItems.map((item) => {
      // Min tags apply to every upload (anonymous included - the server
      // rejects < 3 as well, so surface it here before uploading). Premium
      // auto-tagging generates the tags server-side, so it is exempt.
      if (!autoTagActive && item.tags.length < TAG_MIN_COUNT) {
        overallUploadSuccess = false;
        return {
          ...item,
          error: `At least ${TAG_MIN_COUNT} tags for "${item.name}".`,
        };
      }
      if (item.tags.length > TAG_MAX_COUNT) {
        overallUploadSuccess = false;
        return {
          ...item,
          error: `Max ${TAG_MAX_COUNT} tags for "${item.name}" allowed.`,
        };
      }
      return { ...item, error: undefined };
    });

    setFileItems(itemsToProcess);

    if (!overallUploadSuccess) {
      setError("Please correct tag errors before uploading.");
      setIsUploading(false);
      return;
    }

    const successfulApiUploads: {
      id: string;
      serverId: string;
      type: "file" | "url";
      name: string;
    }[] = [];

    // Near-duplicate warnings collected during this run. The upload is never
    // blocked or overwritten — the user sees the warning and decides.
    const duplicateFound: DuplicateWarning[] = [];

    for (const item of itemsToProcess) {
      if (item.error) continue;

      setFileItems((prev) =>
        prev.map((f) =>
          f.id === item.id
            ? { ...f, uploadStatus: "uploading" as const, uploadProgress: 0 }
            : f,
        ),
      );

      try {
        const formData = new FormData();
        if (item.type === "file" && (item as any).fileObject) {
          formData.append("file", (item as any).fileObject);
        } else if (item.type === "url") {
          formData.append("imageUrl", item.name);
          if ((item as any).tempFilePath)
            formData.append("tempFilePath", (item as any).tempFilePath);
          if (item.dimensions)
            formData.append("dimensions", JSON.stringify(item.dimensions));
        }
        formData.append("rating", item.contentRating);
        formData.append("uploadAnonymously", String(options.uploadAnonymously));
        formData.append("autoTag", String(autoTagActive));
        formData.append(
          "forceUploadSimilar",
          String(options.forceUploadSimilar),
        );
        formData.append("tags", JSON.stringify(item.tags));
        formData.append("skipDuplicate", String(options.skipDuplicate));
        formData.append("uploadId", item.id);

        const apiUrl = process.env.NEXT_PUBLIC_API_URL || "/api/upload";
        const data = await new Promise<any>((resolve, reject) => {
          const xhr = new XMLHttpRequest();

          let progressInterval: any;

          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
              const uploadProgress = Math.round((e.loaded / e.total) * 100);
              // Limit upload progress to 95% to leave room for transcode progress
              const totalProgress = Math.round(uploadProgress * 0.9);
              setFileItems((prev) =>
                prev.map((f) =>
                  f.id === item.id
                    ? { ...f, uploadProgress: totalProgress }
                    : f,
                ),
              );

              if (uploadProgress === 100 && item.format?.startsWith("video/")) {
                // Start polling for transcode progress
                progressInterval = setInterval(async () => {
                  try {
                    const res = await fetch(`/api/upload?uploadId=${item.id}`);
                    if (res.ok) {
                      const { progress } = await res.json();
                      const totalProgress = 90 + Math.round(progress * 0.1);
                      setFileItems((prev) =>
                        prev.map((f) =>
                          f.id === item.id
                            ? { ...f, uploadProgress: totalProgress }
                            : f,
                        ),
                      );
                    }
                  } catch (e) {
                    console.error("Error polling progress:", e);
                  }
                }, 1000);
              }
            }
          };
          xhr.onload = () => {
            if (progressInterval) clearInterval(progressInterval);
            if (xhr.status >= 200 && xhr.status < 300) {
              try {
                resolve(JSON.parse(xhr.responseText));
              } catch (error) {
                console.warn("Failed to parse upload response as JSON:", error);
                resolve({});
              }
            } else {
              try {
                const payload = JSON.parse(xhr.responseText || "{}");
                reject(
                  new Error(
                    payload.error ||
                      `Upload error: ${xhr.status} ${xhr.statusText}`,
                  ),
                );
              } catch (error) {
                console.warn("Failed to parse upload error response:", error);
                reject(
                  new Error(`Upload error: ${xhr.status} ${xhr.statusText}`),
                );
              }
            }
          };
          xhr.onerror = () => {
            if (progressInterval) clearInterval(progressInterval);
            reject(new Error("Network error"));
          };
          xhr.open("POST", apiUrl);
          xhr.withCredentials = true;
          xhr.send(formData);
        });

        if (data.file && data.file.id) {
          successfulApiUploads.push({
            id: item.id,
            serverId: String(data.file.id),
            type: item.type,
            name: item.name,
          });

          const duplicate = data.file.duplicateOf;
          if (duplicate && duplicate.postId !== undefined && duplicate.postId !== null) {
            duplicateFound.push({
              itemName: item.name,
              newPostId: String(data.file.id),
              original: {
                postId: String(duplicate.postId),
                title:
                  typeof duplicate.title === "string" && duplicate.title.trim()
                    ? duplicate.title
                    : `Post #${duplicate.postId}`,
                thumbnailUrl:
                  typeof duplicate.thumbnailUrl === "string"
                    ? duplicate.thumbnailUrl
                    : "",
                distance: Number(duplicate.distance) || 0,
              },
            });
          }

          const failedTags: { tag: string; reason: string }[] = Array.isArray(
            data.file.tagErrors,
          )
            ? data.file.tagErrors
            : [];
          const tagWarning =
            failedTags.length > 0
              ? `Uploaded, but these tags could not be saved: ${failedTags.map((t) => `"${t.tag}"`).join(", ")}. You can re-add them on the post page.`
              : undefined;
          if (tagWarning) {
            console.warn(`Tag warnings for "${item.name}":`, failedTags);
          }
          setFileItems((prev) =>
            prev.map((fi) =>
              fi.id === item.id
                ? {
                    ...fi,
                    error: tagWarning,
                    uploadStatus: "success" as const,
                    uploadProgress: 100,
                  }
                : fi,
            ),
          );
          itemsToProcess = itemsToProcess.map((fi) =>
            fi.id === item.id
              ? { ...fi, error: tagWarning, uploadStatus: "success" }
              : fi,
          );
        } else {
          throw new Error(
            data.error || `No server ID returned for "${item.name}".`,
          );
        }
      } catch (uploadError) {
        overallUploadSuccess = false;
        const errorMsg = (uploadError as Error).message;
        setFileItems((prev) =>
          prev.map((fi) =>
            fi.id === item.id
              ? {
                  ...fi,
                  error: errorMsg,
                  uploadStatus: "failed" as const,
                  uploadProgress: 0,
                }
              : fi,
          ),
        );
        itemsToProcess = itemsToProcess.map((fi) =>
          fi.id === item.id
            ? { ...fi, error: errorMsg, uploadStatus: "failed" }
            : fi,
        );
      }
    }

    setIsUploading(false);

    // A near-duplicate stops the silent redirect: the panel below shows both
    // posts and lets the user continue deliberately.
    if (duplicateFound.length > 0) {
      setDuplicateWarnings(duplicateFound);
      if (!overallUploadSuccess) {
        setError("Some uploads failed. Please check the details.");
      }
      return;
    }

    const attemptedUploadsCount =
      itemsToProcess.filter((it) => !(it as any).uploadStatus && !it.error)
        .length +
      successfulApiUploads.length +
      itemsToProcess.filter((it) => (it as any).uploadStatus === "failed")
        .length;
    const successfullyUploadedCount = successfulApiUploads.length;

    if (
      overallUploadSuccess &&
      successfullyUploadedCount === attemptedUploadsCount &&
      successfullyUploadedCount > 0
    ) {
      if (successfullyUploadedCount === 1) {
        router.push(`/post/${successfulApiUploads[0].serverId}`);
      } else {
        router.push("/posts");
      }
    } else if (!overallUploadSuccess) {
      setError("Some uploads failed. Please check the details.");
    } else if (successfullyUploadedCount === 0 && attemptedUploadsCount > 0) {
      setError("All attempted uploads failed.");
    } else if (attemptedUploadsCount === 0 && fileItems.length > 0) {
      setError("No files to upload due to previous errors (e.g., tags).");
    }
  }, [fileItems, options, router]);

  const handleRetryUpload = useCallback(
    async (itemId: string) => {
      const item = fileItems.find((f) => f.id === itemId);
      if (!item) return;

      setFileItems((prev) =>
        prev.map((f) =>
          f.id === itemId
            ? { ...f, uploadStatus: "pending" as const, error: "" }
            : f,
        ),
      );
    },
    [fileItems],
  );

  const handleBatchTagging = useCallback(
    (selectedFileIds: string[], newTags: string[]) => {
      setFileItems((prevItems) => {
        const updatedItems = prevItems.map((item) => {
          if (selectedFileIds.includes(item.id)) {
            // Normalize exactly like every other layer (trim → lower →
            // spaces to "_"); drop empties. Structural validation happens
            // in BatchTagging; the server re-validates with explicit errors.
            const cleanedNewTags = newTags
              .map((t) => normalizeTag(t))
              .filter((t) => t.length > 0);
            const combinedTags = unionTags(item.tags, cleanedNewTags);
            return { ...item, tags: combinedTags, error: undefined }; // Clear previous error on successful tagging
          }
          return item;
        });
        return updatedItems;
      });
    },
    [setFileItems],
  ); // Added setFileItems to dependency array

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="mx-auto w-full max-w-6xl px-4 pt-4">
      </div>
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <h1 className="sr-only">Upload Images, GIFs &amp; Videos Anonymously</h1>
        <div className="p-6 rounded-xl bg-gray-50/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800">
          <div className="space-y-6">
            {error && (
              <div
                role="alert"
                className="p-4 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 flex items-start gap-3"
              >
                <span aria-hidden="true" className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-red-500/15 text-sm font-bold">!</span>
                <p className="min-w-0 flex-1 text-sm break-words">{error}</p>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label="Dismiss error"
                  className="shrink-0 rounded-md p-1 text-red-500 hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-300 transition-colors"
                >
                  ×
                </button>
              </div>
            )}

            {/* Near-duplicate warning — shown instead of auto-navigating away. */}
            {duplicateWarnings.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4"
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-sm font-bold text-amber-700 dark:text-amber-300"
                  >
                    !
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">
                      Possible duplicate
                    </p>
                    <p className="mt-1 text-sm text-amber-900/90 dark:text-amber-200/90">
                      Your upload was published, but it looks like content that
                      is already on f0ck. Nothing was deleted or replaced.
                    </p>
                    <ul className="mt-3 space-y-2">
                      {duplicateWarnings.map((warning) => (
                        <li
                          key={`${warning.newPostId}-${warning.original.postId}`}
                          className="rounded-lg bg-white/70 dark:bg-black/20 p-3 text-sm"
                        >
                          <p className="text-gray-800 dark:text-gray-200 break-words">
                            &quot;{warning.itemName}&quot; resembles{" "}
                            {warning.original.title}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                            <Link
                              href={`/post/${warning.original.postId}`}
                              className="font-medium text-purple-700 dark:text-purple-300 underline hover:no-underline"
                            >
                              Original post #{warning.original.postId}
                            </Link>
                            <Link
                              href={`/post/${warning.newPostId}`}
                              className="font-medium text-purple-700 dark:text-purple-300 underline hover:no-underline"
                            >
                              Your upload #{warning.newPostId}
                            </Link>
                            <span className="text-gray-500 dark:text-gray-400">
                              hash distance {warning.original.distance}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const target =
                            duplicateWarnings.length === 1
                              ? `/post/${duplicateWarnings[0].newPostId}`
                              : "/posts";
                          router.push(target);
                        }}
                        className="rounded-lg bg-purple-500 px-3 py-1 text-sm font-medium text-white transition-colors hover:bg-purple-600"
                      >
                        Continue
                      </button>
                      <button
                        type="button"
                        onClick={() => setDuplicateWarnings([])}
                        className="rounded-lg border border-amber-300 dark:border-amber-800 px-3 py-1 text-sm font-medium text-amber-800 dark:text-amber-200 transition-colors hover:bg-amber-100 dark:hover:bg-amber-900/30"
                      >
                        Stay here
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Upload limits hint — shown upfront so users know constraints before uploading */}
            <div className="rounded-xl border border-purple-200/40 dark:border-purple-800/40 bg-purple-50/60 dark:bg-purple-950/30 backdrop-blur-sm p-4 text-sm">
              <p className="font-semibold text-purple-700 dark:text-purple-300 mb-1">
                Upload limits
              </p>
              <ul className="list-disc list-inside space-y-0.5 text-gray-700 dark:text-gray-300">
                <li>Images &amp; GIFs: up to 100 MB (GIFs: 10 MB free / 50 MB Premium)</li>
                <li>Videos: up to 100 MB, max 5 min, transcoded to MP4</li>
                <li>
                  At least {3} tags per upload - Premium auto-tagging fills 7-8
                  tags for you
                </li>
                {isPremiumOrAdmin ? (
                  <li className="text-green-600 dark:text-green-400">Premium: original video quality preserved</li>
                ) : (
                  <li className="text-gray-500 dark:text-gray-400">Free: videos downscaled to 720p</li>
                )}
              </ul>
            </div>
            <UploadBox
              onFileDrop={handleFileDrop}
              isPremium={isPremiumOrAdmin}
              onRejected={(messages) =>
                setError((prev) =>
                  prev ? `${prev} ${messages.join(" ")}` : messages.join(" "),
                )
              }
            />
            <UrlInput
              // Remount once when the share-target prefill arrives so the
              // field starts with the shared URL (no effect, no auto-submit).
              key={prefillUrl ?? "upload-url"}
              onUrlAdd={handleUrlAdd}
              onImagePaste={handleFileDrop}
              initialUrl={prefillUrl ?? undefined}
              premium={isPremiumOrAdmin}
            />
            {hasFiles && (
              <>
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <UploadOptions
                    options={options}
                    onOptionsChange={setOptions}
                  />
                  <div className="flex gap-4">
                    <button
                      onClick={handleClearAll}
                      className="px-3 py-1 text-sm rounded-lg text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                    >
                      Clear All
                    </button>
                    <button
                      onClick={handleUpload}
                      disabled={isUploading}
                      className={`px-4 py-1 rounded-lg text-white font-medium transition-all flex items-center justify-center min-w-[100px] ${
                        isUploading
                          ? "bg-purple-400 cursor-not-allowed shadow-inner"
                          : "bg-purple-500 hover:bg-purple-600 shadow-sm hover:shadow-md active:scale-95"
                      }`}
                    >
                      {isUploading ? (
                        <>
                          <Loader2
                            className="w-4 h-4 mr-2 animate-spin"
                            aria-hidden="true"
                          />
                          <span>Uploading...</span>
                        </>
                      ) : (
                        "Upload"
                      )}
                    </button>
                  </div>
                </div>

                {/* Auto-tag sits under the tag row and spans the upload column,
                    so it reads as part of the tagging flow. */}
                <AutoTagCard
                  enabled={options.autoTag}
                  premium={isPremiumOrAdmin}
                  anonymous={options.uploadAnonymously}
                  onChange={(next) => setOptions({ ...options, autoTag: next })}
                />

                {fileItems.length > 1 && (
                  <BatchTagging
                    fileItems={fileItems} // Pass fileItems directly
                    onApplyTags={handleBatchTagging}
                  />
                )}
                <FileList
                  items={fileItems}
                  onRemoveFile={handleRemoveItem}
                  onUpdateRating={handleUpdateItemRating}
                  onUpdateItemTags={handleUpdateItemTags}
                  onAppendItemTags={handleAppendItemTags}
                  onSetItemError={handleSetItemError}
                  onRetry={handleRetryUpload}
                  isUploading={isUploading}
                  autoTag={autoTagActive}
                />
              </>
            )}
          </div>
        </div>
      </div>

      <Footer />
    </div>
  );
}
