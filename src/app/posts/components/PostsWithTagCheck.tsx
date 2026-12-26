"use client";
import { useState, useEffect } from "react";
import { useSearchParams, usePathname, useRouter } from "next/navigation";

interface PostsWithTagCheckProps {
  children: React.ReactNode;
}

export function PostsWithTagCheck({ children }: PostsWithTagCheckProps) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [hasNoResults, setHasNoResults] = useState(false);
  const tagParam = searchParams?.get("tag");

  useEffect(() => {
    // No tag parameter present, reset state and stop.
    if (!tagParam) {
      setLoading(false);
      setHasError(false);
      setHasNoResults(false);
      return;
    }

    console.log(`Checking tag: ${tagParam}`);
    setLoading(true);
    setHasError(false);
    setHasNoResults(false);

    // Verify whether posts exist for the selected tag.
    const checkTagExists = async () => {
      try {
        // Run a dedicated request for one tagged post.
        const tagCheckParams = new URLSearchParams();
        tagCheckParams.append("tag", tagParam);
        tagCheckParams.append("limit", "1"); // One result is enough for existence checks.

        // Add a cache buster to avoid stale client caches.
        tagCheckParams.append("_cb", Date.now().toString());

        console.log(
          `Sending tag check request: /api/feed?${tagCheckParams.toString()}`,
        );
        const response = await fetch(`/api/feed?${tagCheckParams.toString()}`);

        if (!response.ok) {
          throw new Error("Failed to check tag");
        }

        const data = await response.json();
        console.log(`Tag check response:`, data);

        // If no posts are found, show the empty-state.
        if (!data.posts || data.posts.length === 0) {
          console.log(`No posts found with tag: ${tagParam}`);
          setHasNoResults(true);
        } else {
          console.log(`Found ${data.posts.length} posts with tag: ${tagParam}`);
          setHasNoResults(false);

          // Keep URL and active tag parameter in sync after navigation.
          const currentParams = new URLSearchParams(window.location.search);

          // Add or normalize the tag parameter in the URL.
          if (
            !currentParams.has("tag") ||
            currentParams.get("tag") !== tagParam
          ) {
            currentParams.set("tag", tagParam);
            // Re-push the normalized URL.
            const newUrl = `${pathname}?${currentParams.toString()}`;
            console.log(`Enforcing correct URL parameters: ${newUrl}`);
            router.push(newUrl);
          }
        }
      } catch (error) {
        console.error("Error checking tag:", error);
        setHasError(true);
      } finally {
        setLoading(false);
      }
    };

    // Execute the tag existence check.
    checkTagExists();
  }, [tagParam, pathname, router]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 border-t-2 border-b-2 border-purple-500 rounded-full animate-spin"></div>
          <p className="text-gray-600 dark:text-gray-400">
            Searching posts with tag &quot;{tagParam}&quot;...
          </p>
        </div>
      </div>
    );
  }

  if (hasError) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="bg-red-50 dark:bg-red-900/20 p-6 rounded-xl max-w-md">
          <h2 className="text-xl font-semibold text-red-700 dark:text-red-400 mb-2">
            Error searching for tag
          </h2>
          <p className="text-red-600 dark:text-red-300">
            An error occurred while searching for posts with the tag &quot;
            {tagParam}&quot;. Please try again later.
          </p>
        </div>
      </div>
    );
  }

  if (hasNoResults && tagParam) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="bg-amber-50 dark:bg-amber-900/10 p-6 rounded-xl max-w-md">
          <h2 className="text-xl font-semibold text-amber-700 dark:text-amber-400 mb-2">
            No Posts with this tag
          </h2>
          <p className="text-amber-700 dark:text-amber-300">
            No posts were found with the tag &quot;{tagParam}&quot;.
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
