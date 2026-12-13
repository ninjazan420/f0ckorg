import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";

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

/**
 * Previous/next for the post page (top arrows + A/D keys).
 *
 * The links carry the visitor's *site-wide* content-rating filter as
 * `?ratings=safe,sketchy`, which the server uses to compute the neighbours.
 * Before this, the component sent the legacy `?rating=<single>` value that the
 * page never read, so arrow navigation could land on a post the visitor had
 * filtered out.
 */
export function PostNavigation({
  currentId,
  nextPostId,
  previousPostId,
}: PostNavigationProps) {
  const router = useRouter();
  const { ratings, ready } = useContentRatingFilter();
  const ratingKey = ratings.join(",");

  const hrefFor = (id: string) => {
    const params = new URLSearchParams();
    if (ratings.length > 0) params.set("ratings", ratings.join(","));
    const query = params.toString();
    return `/post/${id}${query ? `?${query}` : ""}`;
  };

  // Nothing readable left (e.g. "unsafe only" for an anonymous visitor):
  // there is no neighbour to navigate to.
  const navDisabled = ready && ratings.length === 0;
  const prevId = navDisabled ? null : previousPostId;
  const nextId = navDisabled ? null : nextPostId;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (isUserTypingInInput()) return;
      if (navDisabled) return;

      if (
        (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") &&
        previousPostId
      ) {
        window.scrollTo({ top: 0, behavior: "instant" });
        router.push(hrefFor(previousPostId));
      } else if (
        (e.key === "ArrowRight" || e.key === "d" || e.key === "D") &&
        nextPostId
      ) {
        window.scrollTo({ top: 0, behavior: "instant" });
        router.push(hrefFor(nextPostId));
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // hrefFor is derived from `ratingKey`; the effect re-runs on it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, previousPostId, nextPostId, navDisabled, router, ratingKey]);

  return (
    <div className="flex items-center justify-between">
      {prevId ? (
        <Link
          href={hrefFor(prevId)}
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

      {nextId ? (
        <Link
          href={hrefFor(nextId)}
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
