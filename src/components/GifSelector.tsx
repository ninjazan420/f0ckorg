"use client";

import { useState, useRef, useEffect, useCallback } from "react";

interface GifSelectorProps {
  onSelect: (gifData: { url: string; id: string; source: string }) => void;
  onClose?: () => void;
}

interface GifData {
  id: string;
  url: string;
  preview: string;
  title: string;
}

type Status = "idle" | "loading" | "ready" | "error" | "no-key";

function GifThumb({
  gif,
  onSelect,
}: {
  gif: GifData;
  onSelect: () => void;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className="relative aspect-video rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-700 flex items-center justify-center"
        title={`GIF ${gif.id} unavailable`}
      >
        <span className="text-xs text-gray-400 dark:text-gray-400 px-2 text-center">
          Preview unavailable
        </span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onSelect}
      className="relative aspect-video rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-700/60 border border-transparent hover:border-purple-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 transition-colors"
      title={gif.title || `Select GIF ${gif.id}`}
      aria-label={gif.title || `Select GIF ${gif.id}`}
    >
      {/* Plain <img>: no Next optimizer round-trip, keeps animation, works
          with media*.giphy.com via img-src CSP. */}
      <img
        src={gif.preview}
        alt={gif.title || "GIF preview"}
        loading="lazy"
        className="absolute inset-0 h-full w-full object-cover"
        onError={() => setFailed(true)}
      />
    </button>
  );
}

export function GifSelector({ onSelect, onClose }: GifSelectorProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [gifs, setGifs] = useState<GifData[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const abortRef = useRef<AbortController | null>(null);
  // Stable onClose ref so global listeners don't re-subscribe every render.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const apiKey = process.env.NEXT_PUBLIC_GIPHY_API_KEY;

  const searchGifs = useCallback(
    async (term: string) => {
      if (!apiKey) {
        setStatus("no-key");
        setGifs([]);
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus("loading");
      setErrorMsg(null);
      try {
        const q = term.trim();
        const endpoint = q
          ? `https://api.giphy.com/v1/gifs/search?api_key=${apiKey}&q=${encodeURIComponent(q)}&limit=20&rating=g&bundle=messaging_non_clips`
          : `https://api.giphy.com/v1/gifs/trending?api_key=${apiKey}&limit=20&rating=g&bundle=messaging_non_clips`;
        const response = await fetch(endpoint, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Giphy responded with ${response.status}`);
        }
        const data = await response.json();
        const items: GifData[] = (data.data ?? [])
          .filter(
            (gif: any) =>
              gif?.id && gif?.images?.original?.url && gif?.images?.fixed_height_small?.url,
          )
          .map((gif: any) => ({
            id: gif.id,
            url: gif.images.original.url,
            preview: gif.images.fixed_height_small.url,
            title: gif.title ?? "",
          }));
        setGifs(items);
        setStatus("ready");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        console.error("Error fetching GIFs:", error);
        setErrorMsg(
          "GIF search is unavailable right now. Check your connection or try again.",
        );
        setStatus("error");
      }
    },
    [apiKey],
  );

  const retry = useCallback(() => {
    searchGifs(searchTerm);
  }, [searchGifs, searchTerm]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        onCloseRef.current?.();
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseRef.current?.();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (searchTimeout.current) {
      clearTimeout(searchTimeout.current);
    }
    searchTimeout.current = setTimeout(
      () => {
        searchGifs(searchTerm);
      },
      searchTerm ? 450 : 0,
    );
    return () => {
      if (searchTimeout.current) {
        clearTimeout(searchTimeout.current);
      }
    };
  }, [searchTerm, searchGifs]);

  useEffect(() => {
    if (!containerRef.current) return;

    const adjustPosition = () => {
      const el = containerRef.current;
      if (!el) return;

      const rect = el.getBoundingClientRect();
      const viewportWidth = window.innerWidth;

      // Reset styles
      el.style.left = "";
      el.style.right = "";

      // Check horizontal overflow
      if (rect.right > viewportWidth - 16) {
        el.style.left = "auto";
        el.style.right = "0";
      }
      if (rect.left < 16) {
        el.style.left = "0";
        el.style.right = "auto";
      }
    };

    requestAnimationFrame(adjustPosition);
  }, [gifs, status]);

  const loading = status === "loading" || status === "idle";

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="GIF search"
      className="absolute bottom-full left-0 mb-2 w-80 rounded-xl border border-gray-200 dark:border-white/10 bg-white/95 dark:bg-[#16161a]/95 backdrop-blur-md shadow-xl overflow-hidden z-[60]"
      style={{ maxWidth: "calc(100vw - 32px)" }}
    >
      <div className="p-3 border-b border-gray-200 dark:border-white/10">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search GIFs..."
            aria-label="Search GIFs"
            className="w-full px-3 py-2 rounded-lg bg-gray-100 dark:bg-white/5 border border-transparent focus:border-purple-500/50 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500/40"
            autoFocus
          />
          {onClose && (
            <button
              type="button"
              onClick={() => onClose()}
              aria-label="Close GIF search"
              className="shrink-0 w-8 h-8 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
            >
              ×
            </button>
          )}
        </div>
      </div>

      <div className="max-h-[40vh] md:max-h-96 overflow-y-auto p-2 min-h-[120px]">
        {loading ? (
          <div
            className="flex flex-col items-center justify-center gap-2 h-28"
            role="status"
            aria-label="Loading GIFs"
          >
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-purple-500"></div>
            <span className="text-xs text-gray-400 dark:text-gray-400">
              Loading GIFs…
            </span>
          </div>
        ) : status === "no-key" ? (
          <div className="flex flex-col items-center justify-center gap-1 h-28 text-center px-4">
            <span className="text-sm font-medium text-gray-600 dark:text-gray-300">
              GIF search is not configured
            </span>
            <span className="text-xs text-gray-400 dark:text-gray-400">
              The Giphy API key is missing. You can still post text comments.
            </span>
          </div>
        ) : status === "error" ? (
          <div className="flex flex-col items-center justify-center gap-2 h-32 text-center px-4">
            <span className="text-sm font-medium text-gray-600 dark:text-gray-300">
              Couldn&apos;t load GIFs
            </span>
            <span className="text-xs text-gray-400 dark:text-gray-400">
              {errorMsg}
            </span>
            <button
              type="button"
              onClick={retry}
              className="mt-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-300 border border-purple-500/30 hover:bg-purple-500/20 transition-colors"
            >
              Try again
            </button>
          </div>
        ) : gifs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1 h-28 text-center px-4">
            <span className="text-sm font-medium text-gray-600 dark:text-gray-300">
              No GIFs found
            </span>
            <span className="text-xs text-gray-400 dark:text-gray-400">
              Try a different search term.
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {gifs.map((gif) => (
              <GifThumb
                key={gif.id}
                gif={gif}
                onSelect={() =>
                  onSelect({
                    url: gif.url,
                    id: gif.id,
                    source: "giphy",
                  })
                }
              />
            ))}
          </div>
        )}
      </div>

      <div className="p-2 border-t border-gray-200 dark:border-white/10 text-center">
        <a
          href="https://giphy.com"
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-gray-400 dark:text-gray-400 hover:text-purple-500 transition-colors"
        >
          Powered by GIPHY
        </a>
      </div>
    </div>
  );
}
