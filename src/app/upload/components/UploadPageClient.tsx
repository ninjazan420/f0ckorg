"use client";

import { useState } from "react";
import { RandomLogo } from "@/components/RandomLogo";
import { Footer } from "@/components/Footer";
import { UploadBox } from "./UploadBox";
import { UploadOptions } from "./UploadOptions";
import { FileList } from "./FileList";
import { UrlInput, PreviewImageUrlData } from "./UrlInput";
import {
  maxUploadBytesForTier,
  uploadLimitMessage,
} from "@/lib/upload-limits";

export function UploadPageClient({ isPremium = false }: { isPremium?: boolean }) {
  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [options, setOptions] = useState({
    skipDuplicate: false,
    forceUploadSimilar: false,
    uploadAnonymously: false,
    autoTag: false,
  });

  const uploadItems = [
    ...files.map((file, index) => ({
      id: `file-${index}-${file.name}`,
      name: file.name,
      type: "file" as const,
      size: file.size,
      tags: [] as string[],
      index,
      contentRating: "safe" as const,
    })),
    ...urls.map((url, index) => ({
      id: `url-${index}`,
      name: url,
      type: "url" as const,
      tags: [] as string[],
      index,
      contentRating: "safe" as const,
    })),
  ];

  const handleUpdateRating = (
    itemId: string,
    rating: "safe" | "sketchy" | "unsafe",
  ) => {};
  const handleUpdateItemTags = (
    itemId: string,
    tags: string[],
    error?: string,
  ) => {};
  const handleRetry = (itemId: string) => {};

  const handleFileDrop = (newFiles: File[]) => {
    const validFiles = newFiles.filter((file) => {
      // Single source of truth: GIF uses the tier limit, everything else the
      // hard ceiling. The server re-checks with the proven tier anyway.
      const maxBytes = maxUploadBytesForTier(
        isPremium,
        file.type,
        file.name,
      );
      const isValidSize = file.size <= maxBytes;
      const isValidType = [
        // Image formats
        "image/jpeg",
        "image/png",
        "image/gif",
        "image/webp",
        "image/avif",
        "image/heif",
        "image/heic",
        "image/bmp",
        "image/tiff",
        "image/svg+xml",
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

      if (!isValidSize) {
        setError(
          uploadLimitMessage(file.name, file.size, isPremium, file.type),
        );
        return false;
      }
      if (!isValidType) {
        setError("One or more files have an unsupported format");
        return false;
      }
      return true;
    });

    setFiles((prevFiles) => [...prevFiles, ...validFiles]);
    if (validFiles.length > 0) {
      setError(null);
    }
  };

  const handleUrlAdd = (urlData: PreviewImageUrlData) => {
    try {
      new URL(urlData.url);
      setUrls((prevUrls) => [...prevUrls, urlData.url]);
      setError(null);
    } catch (error) {
      console.warn("Invalid URL provided to UploadPageClient:", error);
      setError("Invalid URL");
    }
  };

  const handleRemoveFile = (index: number) => {
    setFiles((prevFiles) => prevFiles.filter((_, i) => i !== index));
  };

  const handleRemoveUrl = (index: number) => {
    setUrls((prevUrls) => prevUrls.filter((_, i) => i !== index));
  };

  const handleClearAll = () => {
    setFiles([]);
    setUrls([]);
    setError(null);
  };

  const hasFiles = uploadItems.length > 0;

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col">
      <div className="w-full flex justify-center py-8">
        <RandomLogo />
      </div>

      <div className="container mx-auto px-4 py-4 max-w-4xl flex-grow">
        <div className="p-6 rounded-xl bg-gray-50/80 dark:bg-gray-900/50 backdrop-blur-sm border border-gray-100 dark:border-gray-800">
          <div className="space-y-6">
            {error && (
              <div className="p-4 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800">
                {error}
              </div>
            )}

            <UploadBox onFileDrop={handleFileDrop} />
            <UrlInput
              onUrlAdd={(urlData) => handleUrlAdd(urlData)}
              onImagePaste={(files) => handleFileDrop(files)}
            />
            {uploadItems.length > 0 && (
              <>
                <div className="flex items-center justify-between">
                  <UploadOptions
                    options={options}
                    onOptionsChange={setOptions}
                  />
                  <button
                    onClick={handleClearAll}
                    className="px-4 py-2 text-sm rounded-lg text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                  >
                    Clear All Uploads
                  </button>
                </div>
                <FileList
                  items={uploadItems}
                  onRemoveFile={handleRemoveFile}
                  onUpdateRating={handleUpdateRating}
                  onUpdateItemTags={handleUpdateItemTags}
                  onRetry={handleRetry}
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

