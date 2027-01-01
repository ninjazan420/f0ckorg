"use client";

import { useEffect, useRef, useState } from "react";

interface VideoPlayerProps {
  src: string;
  thumbnailSrc?: string;
  width?: string | number;
  height?: string | number;
  autoPlay?: boolean;
  controls?: boolean;
  className?: string;
  poster?: string;
  muted?: boolean;
  loop?: boolean;
  onVideoLoaded?: () => void;
}

// Constant for the localStorage key
const VOLUME_STORAGE_KEY = "videoPlayerVolume";

export function VideoPlayer({
  src,
  thumbnailSrc,
  width = "100%",
  height = "auto",
  autoPlay = false,
  controls = true,
  className = "",
  poster,
  muted = false,
  loop = false,
  onVideoLoaded,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const onVideoLoadedRef = useRef(onVideoLoaded);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [videoFormat, setVideoFormat] = useState<string | null>(null);
  // prefers-reduced-motion = hartes Autoplay-Veto (WCAG), egal was Caller übergeben.
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    onVideoLoadedRef.current = onVideoLoaded;
  }, [onVideoLoaded]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const effectiveAutoPlay = autoPlay && !reducedMotion;

  // Debug log (development only)
  if (process.env.NODE_ENV === "development") {
    console.log("VideoPlayer rendering with:", { src, thumbnailSrc, poster });
  }

  // Effect to load and save volume
  useEffect(() => {
    const videoElement = videoRef.current;
    if (!videoElement) return;

    // Load saved volume during initialization
    const loadSavedVolume = () => {
      try {
        const savedVolume = localStorage.getItem(VOLUME_STORAGE_KEY);
        if (savedVolume !== null) {
          // Volume values are between 0 and 1
          videoElement.volume = parseFloat(savedVolume);
          if (process.env.NODE_ENV === "development") {
            console.log("Loaded saved volume:", videoElement.volume);
          }
        }
      } catch (error) {
        // Error handling if localStorage is not available
        console.error("Error loading saved volume:", error);
      }
    };

    // Save volume when user changes it
    const handleVolumeChange = () => {
      try {
        localStorage.setItem(
          VOLUME_STORAGE_KEY,
          videoElement.volume.toString(),
        );
        if (process.env.NODE_ENV === "development") {
          console.log("Saved volume:", videoElement.volume);
        }
      } catch (error) {
        console.error("Error saving volume:", error);
      }
    };

    // Event listener for volume changes
    videoElement.addEventListener("volumechange", handleVolumeChange);

    // Load saved volume at start
    loadSavedVolume();

    return () => {
      videoElement.removeEventListener("volumechange", handleVolumeChange);
    };
  }, []);

  // Video loading functionality
  useEffect(() => {
    // Empty source: fail fast instead of spinning forever
    if (!src) {
      setError("No video source available.");
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    setVideoFormat(null);

    const videoElement = videoRef.current;
    if (!videoElement) return;

    let settled = false;

    const markLoaded = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (process.env.NODE_ENV === "development") {
        console.log("Video loaded successfully");
      }
      setIsLoading(false);
      setError(null);

      // Determine video format from source
      try {
        const url = new URL(src);
        const extension = url.pathname.split(".").pop()?.toLowerCase();
        if (extension) {
          setVideoFormat(extension);
        }
      } catch (e) {
        // Ignore if URL is not valid
      }

      if (onVideoLoadedRef.current) {
        onVideoLoadedRef.current();
      }
    };

    const handleError = (e: Event) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      const target = e.target as HTMLMediaElement & {
        error?: MediaError | null;
        message?: string;
      };
      console.error("Video loading error:", target?.error || e);
      setError(
        `Failed to load video: ${
          target?.error?.message || target?.message || "Unknown error"
        }`,
      );
      setIsLoading(false);
    };

    // Safety net: never spin longer than 15s without metadata/data/error.
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      setError(
        "Video is taking too long to load. The format may not be supported in your browser.",
      );
      setIsLoading(false);
    }, 15000);

    videoElement.addEventListener("loadedmetadata", markLoaded);
    videoElement.addEventListener("loadeddata", markLoaded);
    videoElement.addEventListener("canplay", markLoaded);
    videoElement.addEventListener("error", handleError);

    // React can reuse this component when navigating between posts (page
    // navigation and the lightbox). Updating the <source> child alone does
    // NOT restart resource selection, so the player kept the previous/blank
    // source and hit the 15s timeout. Explicitly reload the new source.
    videoElement.load();

    return () => {
      clearTimeout(timeout);
      videoElement.removeEventListener("loadedmetadata", markLoaded);
      videoElement.removeEventListener("loadeddata", markLoaded);
      videoElement.removeEventListener("canplay", markLoaded);
      videoElement.removeEventListener("error", handleError);
    };
  }, [src]);

  // Determine the appropriate fallback format
  const getSourceForMimeType = () => {
    if (!src) return null;

    const sourceElements = [];

    // Add main source
    sourceElements.push(
      <source key="main" src={src} type={getTypeFromExtension(src)} />,
    );

    return sourceElements;
  };

  // Helper function to determine MIME type from file extension
  const getTypeFromExtension = (url: string): string => {
    try {
      const extension = url.split(".").pop()?.toLowerCase();
      switch (extension) {
        case "mp4":
          return "video/mp4";
        case "webm":
          return "video/webm";
        case "ogg":
          return "video/ogg";
        case "mov":
          return "video/quicktime";
        default:
          return "video/mp4"; // Fallback
      }
    } catch (e) {
      return "video/mp4"; // Fallback on error
    }
  };

  return (
    <div
      ref={containerRef}
      className="video-container relative rounded-xl overflow-hidden"
      style={{
        width: "100%",
        maxWidth: "100%",
        height: "auto",
        maxHeight: "70vh",
      }}
    >
      {isLoading && (
        // Keep the poster/video visible while the metadata loads (transparent
        // + non-interactive): an opaque overlay covering the player made
        // crawlers treat the video as hidden behind another element.
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center bg-transparent"
        >
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-purple-500"></div>
        </div>
      )}

      <video
        ref={videoRef}
        width="100%"
        controls={controls}
        autoPlay={effectiveAutoPlay}
        preload="metadata"
        poster={poster || thumbnailSrc}
        className={`w-full h-auto object-contain ${className}`}
        style={{
          width: "100%",
          height: "auto",
          maxHeight: "70vh",
          objectFit: "contain",
        }}
        muted={muted}
        loop={loop}
        playsInline
      >
        {getSourceForMimeType()}
        Your browser does not support the video tag.
      </video>

      {error && (
        // Non-covering status row: the video/poster stays visible even if the
        // client cannot load the media, so the page still exposes its video.
        <div
          role="alert"
          className="flex items-start gap-2 border-t border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-800/50 dark:bg-red-950/40 dark:text-red-300"
        >
          <svg
            className="mt-0.5 h-4 w-4 shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
