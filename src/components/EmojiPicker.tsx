"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import data from "@emoji-mart/data";
import Picker from "@emoji-mart/react";
import { useTheme } from "@/context/ThemeContext";

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose?: () => void;
  anchorRef?: React.RefObject<HTMLElement | null>;
}

interface EmojiData {
  native: string;
  id: string;
  unified: string;
}

// Approximate picker footprint used for viewport-aware placement.
const PICKER_WIDTH = 352;
const PICKER_HEIGHT = 435;

export function EmojiPicker({
  onSelect,
  onClose,
  anchorRef,
}: EmojiPickerProps) {
  const [mounted, setMounted] = useState(false);
  const [position, setPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);
  // ThemeContext is provided at the app root; fall back to DOM detection
  // if the picker is ever rendered outside the provider (e.g. tests).
  let theme: "light" | "dark" = "dark";
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    theme = useTheme().theme;
  } catch {
    if (
      typeof document !== "undefined" &&
      !document.documentElement.classList.contains("dark")
    ) {
      theme = "light";
    }
  }

  const handleClose = useCallback(() => {
    if (onClose) onClose();
  }, [onClose]);
  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;

  // Mount gate — runs once
  useEffect(() => {
    mountedRef.current = true;
    setMounted(true);
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Position relative to the anchor: prefer above the button, fall back
  // below when there is no room. Clamped into the viewport.
  const calculatePosition = useCallback(() => {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    let top: number;
    let left: number;

    if (anchorRef?.current) {
      const rect = anchorRef.current.getBoundingClientRect();
      const roomAbove = rect.top;
      const roomBelow = viewportHeight - rect.bottom;
      if (roomAbove >= PICKER_HEIGHT + 12 || roomAbove >= roomBelow) {
        top = Math.max(8, rect.top - PICKER_HEIGHT - 8);
      } else {
        top = Math.min(
          rect.bottom + 8,
          Math.max(8, viewportHeight - PICKER_HEIGHT - 8),
        );
      }
      left = Math.min(
        Math.max(8, rect.left),
        Math.max(8, viewportWidth - PICKER_WIDTH - 8),
      );
    } else {
      top = Math.max(8, viewportHeight / 2 - PICKER_HEIGHT / 2);
      left = Math.max(8, viewportWidth / 2 - PICKER_WIDTH / 2);
    }
    return { top, left };
  }, [anchorRef]);

  // Calculate position after mount + keep it glued to the anchor on
  // scroll/resize so the picker never drifts off-screen.
  useEffect(() => {
    if (!mounted) return;
    setPosition(calculatePosition());

    const handleReposition = () => {
      if (mountedRef.current) setPosition(calculatePosition());
    };
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [mounted, calculatePosition]);

  // Dismiss: outside click + Escape. Stable handler via ref so listeners
  // are attached once and reliably removed on unmount.
  useEffect(() => {
    if (!mounted) return;

    const handleClickOutside = (event: MouseEvent) => {
      const anchor = anchorRef?.current;
      if (
        anchor &&
        anchor.contains(event.target as Node)
      ) {
        return; // let the toggle button handle its own clicks
      }
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        handleCloseRef.current();
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        handleCloseRef.current();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [mounted, anchorRef]);

  if (!mounted || !position) return null;

  return createPortal(
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Emoji picker"
      className="fixed z-[9999] rounded-xl shadow-xl overflow-hidden border border-gray-200 dark:border-white/10 bg-white dark:bg-[#16161a]"
      style={{
        top: position.top,
        left: position.left,
        maxWidth: "calc(100vw - 16px)",
      }}
    >
      <button
        type="button"
        onClick={handleClose}
        aria-label="Close emoji picker"
        title="Close"
        className="absolute top-1.5 right-1.5 z-10 w-6 h-6 rounded-md text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors text-sm leading-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500"
      >
        <span aria-hidden="true">×</span>
      </button>
      <Picker
        data={data}
        onEmojiSelect={(emojiData: EmojiData) => {
          if (emojiData?.native) {
            onSelect(emojiData.native);
          }
        }}
        theme={theme}
        previewPosition="none"
        skinTonePosition="none"
        searchPosition="none"
        navPosition="none"
        perLine={8}
        maxFrequentRows={1}
      />
    </div>,
    document.body,
  );
}
