"use client";
import { useCallback, useEffect, useRef } from "react";
import { useDropzone } from "react-dropzone";
import {
  HARD_MAX_UPLOAD_BYTES,
  maxUploadBytesForTier,
  uploadLimitMessage,
} from "@/lib/upload-limits";

const ALLOWED_EXTENSIONS = [
  ".jpg",
  ".png",
  ".gif",
  ".webm",
  ".mp4",
  ".mov",
  ".heif",
  ".heic",
  ".webp",
  ".avif",
  ".bmp",
  ".tiff",
  ".apng",
  ".ogg",
];

const ALLOWED_FILE_TYPES = [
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
] as const;

const MAX_FILE_SIZE_LABEL = `${HARD_MAX_UPLOAD_BYTES / (1024 * 1024)}MB`;

function isValidUploadFile(
  file: File,
  isPremium = false,
): { ok: boolean; message?: string } {
  const isValidType = ALLOWED_FILE_TYPES.includes(file.type as typeof ALLOWED_FILE_TYPES[number]);

  if (!isValidType) {
    console.warn(`Rejected file due to invalid type: ${file.type}`);
    return {
      ok: false,
      message: `"${file.name}" has an unsupported format (${file.type || "unknown"}).`,
    };
  }

  // Tier-aware size gate BEFORE any upload from the single source of truth
  // (GIF: 10MB free / 50MB premium, everything else: 100MB).
  const maxBytes = maxUploadBytesForTier(isPremium, file.type, file.name);
  if (file.size > maxBytes) {
    console.warn(
      `Rejected file due to size: ${(file.size / (1024 * 1024)).toFixed(2)}MB (limit ${(maxBytes / (1024 * 1024)).toFixed(0)}MB)`,
    );
    return {
      ok: false,
      message: uploadLimitMessage(file.name, file.size, isPremium, file.type),
    };
  }

  return { ok: true };
}

export function UploadBox({
  onFileDrop,
  onRejected,
  isPremium = false,
}: {
  onFileDrop: (files: File[]) => void;
  onRejected?: (messages: string[]) => void;
  /** Premium tier of the viewer — drives the 10MB/50MB GIF pre-check. */
  isPremium?: boolean;
}) {
  const dropzoneRef = useRef<HTMLDivElement>(null);

  const onDrop = useCallback(
    (acceptedFiles: File[]) => {
      const rejected: string[] = [];
      const validFiles = acceptedFiles.filter((file) => {
        const check = isValidUploadFile(file, isPremium);
        if (!check.ok) {
          rejected.push(
            check.message ||
              `"${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) was rejected — check format and the ${MAX_FILE_SIZE_LABEL} limit.`,
          );
          return false;
        }
        return true;
      });

      if (rejected.length > 0) {
        onRejected?.(rejected);
      }

      onFileDrop(validFiles);
    },
    [onFileDrop, onRejected, isPremium],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "image/*": [
        ".jpg",
        ".jpeg",
        ".png",
        ".gif",
        ".webp",
        ".avif",
        ".heif",
        ".heic",
        ".bmp",
        ".tiff",
        ".apng",
      ],
      "video/*": [".webm", ".mp4", ".mov", ".avi", ".mkv", ".ogg"],
    },
  });

  // Handle clipboard paste events
  useEffect(() => {
    const handleDropzonePaste = (e: ClipboardEvent) => {
      // Prüfen, ob der Fokus innerhalb oder auf der Dropzone ist
      const isDropzoneActive =
        dropzoneRef.current &&
        (dropzoneRef.current === document.activeElement ||
          dropzoneRef.current.contains(document.activeElement));

      // Wenn ein Input-Element fokussiert ist und NICHT in der Dropzone
      const inputActive =
        (document.activeElement instanceof HTMLInputElement ||
          document.activeElement instanceof HTMLTextAreaElement) &&
        !isDropzoneActive;

      if (inputActive) return; // Input-Felder außerhalb der Dropzone haben Vorrang

      // Nur Datei-Paste verarbeiten
      if (e.clipboardData && e.clipboardData.files.length > 0) {
        e.preventDefault(); // Verhindern Sie das Standard-Einfügen
        const files = Array.from(e.clipboardData.files);
        const rejected: string[] = [];
        const valid = files.filter((file) => {
          const check = isValidUploadFile(file, isPremium);
          if (!check.ok) {
            rejected.push(
              check.message ||
                `"${file.name}" was rejected — check format and the ${MAX_FILE_SIZE_LABEL} limit.`,
            );
            return false;
          }
          return true;
        });
        if (rejected.length > 0) onRejected?.(rejected);
        onFileDrop(valid);
      }
    };

    // Füge den Event-Listener zur Dropzone hinzu, nicht zum Dokument
    const dropzoneElement = dropzoneRef.current;
    if (dropzoneElement) {
      dropzoneElement.addEventListener("paste", handleDropzonePaste);
      return () =>
        dropzoneElement.removeEventListener("paste", handleDropzonePaste);
    }

    return undefined;
  }, [onFileDrop, onRejected, isPremium]);

  return (
    <div
      {...getRootProps()}
      ref={dropzoneRef}
      className={`
        relative h-48 rounded-lg overflow-hidden transition-all duration-300
        border-2 border-dashed p-8 text-center cursor-pointer
        ${
          isDragActive
            ? "border-purple-500 bg-purple-50/10"
            : "border-gray-300 dark:border-gray-700 hover:border-gray-400 dark:hover:border-gray-600"
        }
      `}
    >
      <input {...getInputProps()} id="upload-file-input" aria-label="Choose files to upload" />
      <div className="absolute inset-0 bg-gradient-to-b from-gray-50/50 via-transparent to-transparent dark:from-gray-900/50"></div>
      <div className="relative z-10 h-full flex flex-col items-center justify-center space-y-3 px-2">
        <div className="text-gray-800 dark:text-gray-300 text-center">
          <p className="text-lg sm:text-xl font-medium">
            Drop or paste your files here!
          </p>
          <p className="text-sm">Or just click on this box.</p>
        </div>
        <div className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 text-center space-y-1">
          <p>
            <span className="font-medium">Allowed extensions:</span>{" "}
            {ALLOWED_EXTENSIONS.join(", ")}
          </p>
          {/* <p className="text-gray-400 dark:text-gray-400">
            (not live yet) You can also use directlinks like<br className="hidden sm:block" />
            <span className="sm:hidden"> </span>YouTube, Twitter, Instagram, Twitch clips and more!
          </p> */}
          <p className="font-medium text-gray-600 dark:text-gray-300">
            Pro tip: You can paste (Ctrl+V) images directly from your clipboard!
          </p>
        </div>
      </div>
      {isDragActive && (
        <div className="absolute inset-0 bg-gradient-to-r from-[#2A1736]/20 via-[#C787F6]/10 to-[#2A1736]/20 animate-pulse"></div>
      )}
    </div>
  );
}
