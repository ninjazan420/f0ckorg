"use client";
import Link from "next/link";
import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

function isUserTypingInInput(): boolean {
  const activeElement = document.activeElement;
  const isInputField =
    activeElement instanceof HTMLInputElement ||
    activeElement instanceof HTMLTextAreaElement ||
    activeElement instanceof HTMLSelectElement ||
    activeElement?.getAttribute("contenteditable") === "true";
  return !!isInputField;
}

interface PostNavigationProps {
  currentId: string;
  nextPostId?: string | null;
  previousPostId?: string | null;
}

export function PostNavigation({
  currentId,
  nextPostId,
  previousPostId,
}: PostNavigationProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const contentRating = searchParams.get("rating") || "safe";

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (isUserTypingInInput()) {
        return;
      }

      if (
        (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") &&
        previousPostId
      ) {
        window.scrollTo({ top: 0, behavior: "instant" });
        router.push(`/post/${previousPostId}?rating=${contentRating}`);
      } else if (
        (e.key === "ArrowRight" || e.key === "d" || e.key === "D") &&
        nextPostId
      ) {
        window.scrollTo({ top: 0, behavior: "instant" });
        router.push(`/post/${nextPostId}?rating=${contentRating}`);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentId, previousPostId, nextPostId, contentRating, router]);

  return (
    <div className="flex items-center justify-between">
      {previousPostId ? (
        <Link
          href={`/post/${previousPostId}?rating=${contentRating}`}
          onClick={() => window.scrollTo({ top: 0, behavior: "instant" })}
          className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400"
        >
          ← Previous Post
        </Link>
      ) : (
        <div className="p-2 invisible">← Previous Post</div>
      )}

      <Link
        href="/posts"
        className="text-gray-600 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400"
      >
        Back to Posts
      </Link>

      {nextPostId ? (
        <Link
          href={`/post/${nextPostId}?rating=${contentRating}`}
          onClick={() => window.scrollTo({ top: 0, behavior: "instant" })}
          className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-400"
        >
          Next Post →
        </Link>
      ) : (
        <div className="p-2 invisible">Next Post →</div>
      )}
    </div>
  );
}
