"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { usePageMeta } from "@/context/PageMetaContext";

// This component can be used on any page to update metadata
export default function PageMetaUpdater({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const { setPageMeta } = usePageMeta();

  useEffect(() => {
    setPageMeta(title, description);
  }, [title, description, setPageMeta]);

  return null; // This component renders nothing
}

// This component uses the current metadata from the document
export function AutoPageMetaUpdater() {
  const pathname = usePathname();
  const { setPageMeta } = usePageMeta();
  const prevPathRef = useRef(pathname);

  useEffect(() => {
    // Only execute if the path has actually changed
    if (prevPathRef.current === pathname) {
      return;
    }

    prevPathRef.current = pathname;

    // Function that retrieves current metadata from the document
    const updateMetaFromDocument = () => {
      // Default values if nothing is found
      let title = "f0ck.org";
      let description = "Anonymous Imageboard";

      // Try to get the title from the document
      if (typeof document !== "undefined") {
        // For the title
        const titleElement = document.querySelector("title");
        if (titleElement && titleElement.textContent) {
          // Remove potential suffixes like "| f0ck.org"
          title = titleElement.textContent.split("|")[0].trim();
        }

        // For the description
        const metaDescription = document.querySelector(
          'meta[name="description"]',
        );
        if (metaDescription && metaDescription.getAttribute("content")) {
          description = metaDescription.getAttribute("content") || description;
        }
      }

      setPageMeta(title, description);
    };

    // Execute the update after a short delay to ensure
    // that the document is fully loaded
    const timer = setTimeout(updateMetaFromDocument, 50);

    return () => clearTimeout(timer);
  }, [pathname, setPageMeta]);

  return null;
}
