"use client";

import Image from "next/image";
import { useContentRatingFilter } from "@/hooks/useContentRatingFilter";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { RandomLogo } from "@/components/RandomLogo";
import {
  Snowfall,
  LightString,
  AdventGreeting,
  useSeasonalState,
  useSeason,
  featuredCardClass,
  featuredBadgeClass,
} from "@/components/christmas/ChristmasHome";
import { AnniversaryLogo } from "@/components/christmas/AnniversaryLogo";
import {
  ChristmasBottomSnow,
  ChristmasGreeting,
  ChristmasHeroDecor,
  ChristmasLogoDecor,
  useChristmasOverlayHidden,
} from "@/components/christmas/ChristmasDay";
import christmasDayStyles from "@/components/christmas/ChristmasDay.module.css";
import {
  AnniversaryGreeting,
  RibbonDivider,
} from "@/components/christmas/AnniversaryGreeting";
import packageJson from "../../package.json";

/** The 7.0.0 release post ("we're out of beta"). */
const RELEASE_POST_SLUG = "f0ck-org-7-0-0-we-re-out-of-beta";

export default function HomeClient() {
  // `mode` is null on the server and on the first client paint, so the
  // prerendered HTML always matches hydration.
  const { mode: season, adventOrdinal } = useSeasonalState();
  const { hidden: xmasOverlayHidden } = useChristmasOverlayHidden();
  const showChristmas = season === "christmas";
  // While the full-screen overlay is open its canvas owns the snowfall; the
  // lightweight CSS snowfall only runs on the base page (overlay closed).
  const showSeasonal =
    season !== null && (season !== "christmas" || xmasOverlayHidden);

  return (
    <div className="min-h-[calc(100vh-36.8px)] flex flex-col items-center">
      {showSeasonal && (
        <Snowfall
          density={
            season === "anniversary" || season === "christmas"
              ? "light"
              : "full"
          }
        />
      )}
      <div className="flex-1 flex flex-col items-center w-full">
        <section
          className={`relative flex w-full flex-col items-center gap-3 overflow-hidden px-4 pt-8 ${
            showChristmas ? "pb-14" : "pb-6"
          }`}
          aria-label="Welcome"
        >
          {/* Soft site-wide glow — blends into the page, no hard edges */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <div className="absolute -top-32 left-1/2 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-gradient-to-r from-fuchsia-500/10 via-purple-500/10 to-indigo-500/10 blur-[100px] dark:from-fuchsia-500/15 dark:via-purple-500/15 dark:to-indigo-500/15" />
          </div>
          {showChristmas && <ChristmasHeroDecor />}

          <div
            className={
              showChristmas
                ? `relative ${christmasDayStyles.logoStage}`
                : "relative"
            }
          >
            {season === "anniversary" ? <AnniversaryLogo /> : <RandomLogo />}
            {(season === "advent" || showChristmas) && <LightString />}
            {showChristmas && <ChristmasLogoDecor />}
          </div>

          <div className="blur-text-lines relative z-10 space-y-1 text-center">
            <h1 className="text-xl font-[family-name:var(--font-space-grotesk)] text-gray-800 dark:text-zinc-200">
              Anonymous imageboard for{" "}
              <span className="shiny-text bg-gradient-to-r from-fuchsia-500 via-purple-400 to-fuchsia-500">
                memes, cats &amp; more
              </span>
            </h1>
            <p className="text-gray-600 dark:text-gray-400 text-xs font-[family-name:var(--font-space-grotesk)]">
              <span className="sr-only">Version </span>
              <Link href={`/f0ck/blog/${RELEASE_POST_SLUG}`} className="hover:underline">
                {packageJson.version}
              </Link>
              <span className="ml-1">·</span>
              <Link href={`/f0ck/blog/${RELEASE_POST_SLUG}`} className="ml-1 hover:underline">
                Out of beta
              </Link>
            </p>
          </div>

          {season === "advent" && <AdventGreeting ordinal={adventOrdinal ?? 2} />}
          {showChristmas && <ChristmasGreeting />}
          {season === "anniversary" && <AnniversaryGreeting />}
          {season === "anniversary" && <RibbonDivider />}
        </section>

        <section aria-label="Featured post" className="mt-4 w-full flex justify-center">
          <FeaturedPostSection />
        </section>

        <section aria-label="Site statistics">
          <StatsSection />
        </section>

        <nav aria-label="Quick actions" className="flex items-center justify-center gap-2 pb-2">
          <Link href="/posts" className="btn-primary px-4 py-1.5 text-sm">
            Explore posts
          </Link>
          <Link href="/upload" className="btn-ghost px-4 py-1.5 text-sm">
            Upload
          </Link>
        </nav>

        <section
          aria-labelledby="about-f0ck-heading"
          className="w-full max-w-3xl mx-auto px-4 pb-10 pt-4"
        >
          <div className="rounded-2xl border border-zinc-200/80 bg-white/50 p-5 text-left dark:border-zinc-800/80 dark:bg-zinc-900/50 sm:p-6">
            <h2
              id="about-f0ck-heading"
              className="text-lg font-semibold text-gray-900 dark:text-zinc-100 font-[family-name:var(--font-space-grotesk)]"
            >
              Anonymous imageboard for images, GIFs, videos and memes
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-zinc-400">
              f0ck.org is a free anonymous imageboard built around tags, content
              ratings and community-driven discovery. Browse safe images, GIFs
              and videos without an account, upload safe media anonymously, or
              sign up to comment with a name, follow tags and uploaders, save
              favorites and collect posts in pools.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-zinc-400">
              Every post is tagged and rated so you can filter what you see.
              Search and browse by tag, uploader, media type or date, read the
              full documentation for the public REST API, or check the community
              rules before posting. The platform is for adults 18+ and stores no
              third-party analytics or advertising trackers.
            </p>
            <nav
              aria-label="Explore f0ck.org"
              className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-purple-600 dark:text-purple-400"
            >
              <Link href="/posts" className="hover:underline">
                Browse all posts
              </Link>
              <Link href="/tags" className="hover:underline">
                Explore tags
              </Link>
              <Link href="/upload" className="hover:underline">
                Upload anonymously
              </Link>
              <Link href="/f0ck/api" className="hover:underline">
                Public API docs
              </Link>
              <Link href="/help" className="hover:underline">
                Help &amp; FAQ
              </Link>
              <Link href="/rules" className="hover:underline">
                Community rules
              </Link>
            </nav>
          </div>
        </section>
      </div>
      {showChristmas && <ChristmasBottomSnow />}
      <Footer />
    </div>
  );
}

// Client Component für Featured Post
import { useEffect, useState } from "react";

// Definiere zuerst einen Typ für den Featured Post
interface Author {
  username: string;
  avatar?: string;
}

interface FeaturedPost {
  contentRating?: string;
  id: string;
  title: string;
  imageUrl: string;
  description?: string;
  author?: Author;
  stats?: {
    comments: number;
  };
  tags?: string[];
  createdAt: string | number | Date;
}

function FeaturedPostSection() {
  const [featuredPost, setFeaturedPost] = useState<FeaturedPost | null>(null);
  const { isBlurred, isVisible } = useContentRatingFilter();
  const [loading, setLoading] = useState(true);
  const season = useSeason();
  const visualSeason = season;

  useEffect(() => {
    async function fetchFeaturedPost() {
      try {
        const response = await fetch("/api/featured");
        const data = await response.json();

        if (data.featured) {
          setFeaturedPost(data.featured);
        }
      } catch (error) {
        console.error("Error fetching featured post:", error);
      } finally {
        setLoading(false);
      }
    }

    fetchFeaturedPost();
  }, []);

  if (loading) {
    return (
      <div
        className="w-full max-w-2xl mx-auto px-4 py-8"
        role="status"
        aria-busy="true"
      >
        <span className="sr-only">Loading featured post</span>
        <div className="relative aspect-[16/9] rounded-lg overflow-hidden bg-gray-200 dark:bg-gray-800 animate-pulse" />
      </div>
    );
  }

  if (!featuredPost) {
    return (
      <div className="w-full max-w-2xl mx-auto px-4 py-8">
        <Link
          href="/posts"
          className="block relative aspect-[16/9] rounded-2xl overflow-hidden border border-gray-200/60 bg-white/50 backdrop-blur-sm hover:opacity-90 transition-opacity dark:border-zinc-800/60 dark:bg-zinc-900/50"
          aria-label="Explore all posts"
        >
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="px-4 py-2 bg-purple-500 text-white text-sm rounded hover:bg-purple-600 transition-colors">
              Explore Posts
            </div>
          </div>
        </Link>
      </div>
    );
  }

  const featuredRating = featuredPost.contentRating;
  const featuredRestricted =
    !!featuredRating && featuredRating !== "safe";
  const featuredBlurred =
    featuredRestricted &&
    (isBlurred(featuredRating) || !isVisible(featuredRating));

  return (
    <article className="w-full max-w-2xl mx-auto px-4">
      <div
        className={`rounded-2xl overflow-hidden border border-gray-200/60 bg-white/70 backdrop-blur-sm dark:border-zinc-800/60 dark:bg-zinc-900/60 ${visualSeason ? featuredCardClass : ""}`}
      >
        <Link href={`/post/${featuredPost.id}`} aria-label={`View post: ${featuredPost.title}`}>
          <div className="relative aspect-[16/9] overflow-hidden bg-gray-100 dark:bg-gray-800">
            {visualSeason && (
              <span className={featuredBadgeClass} aria-hidden="true">
                {visualSeason === "advent" ? "❄ ADVENT" : visualSeason === "christmas" ? "🎄 CHRISTMAS" : "7.1.1 UPDATE"}
              </span>
            )}
            <img
              src={featuredPost.imageUrl}
              alt={featuredPost.title || "Featured post image"}
              className={`w-full h-full object-cover transition-transform hover:scale-105${
                featuredBlurred ? " blur-xl scale-105" : ""
              }`}
              loading="lazy"
            />
            {featuredBlurred && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/30">
                <span className="rounded-lg bg-black/75 px-3 py-1.5 text-xs font-semibold tracking-wide text-white uppercase">
                  {featuredRating} · sign in to view
                </span>
              </span>
            )}
          </div>
        </Link>

        <div className="p-4">
          <Link href={`/post/${featuredPost.id}`} className="hover:underline" aria-label={`View post: ${featuredPost.title}`}>
            <h2 className="text-lg font-medium text-gray-900 dark:text-gray-100 mb-2 font-[family-name:var(--font-space-grotesk)]">
              {featuredPost.title}
            </h2>
          </Link>

          {featuredPost.description && (
            <p className="text-gray-600 dark:text-gray-400 text-sm mb-3 line-clamp-2">
              {featuredPost.description}
            </p>
          )}

          <div className="flex items-center justify-between mt-2">
            <div className="flex items-center">
              {featuredPost.author && (
                <Link
                  href={`/user/${featuredPost.author.username}`}
                  className="flex items-center hover:underline"
                  aria-label={`View profile of ${featuredPost.author.username}`}
                >
                  {featuredPost.author.avatar ? (
                    <img
                      src={featuredPost.author.avatar}
                      alt={`${featuredPost.author.username}'s avatar`}
                      className="w-6 h-6 rounded mr-2"
                      loading="lazy"
                    />
                  ) : (
                    <div
                      className="w-6 h-6 bg-purple-500 rounded flex items-center justify-center text-white text-xs mr-2"
                      aria-hidden="true"
                    >
                      {featuredPost.author.username.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <span className="text-xs text-gray-700 dark:text-gray-300">
                    {featuredPost.author.username}
                  </span>
                </Link>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
              <Link
                href={`/post/${featuredPost.id}`}
                className="flex items-center hover:text-blue-500 transition-colors"
                aria-label={`${featuredPost.stats?.comments || 0} comments`}
              >
                <svg
                  className="w-4 h-4 mr-1"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
                <span>{featuredPost.stats?.comments || 0}</span>
              </Link>

              <Link
                href={`/post/${featuredPost.id}`}
                className="flex items-center hover:text-blue-500 transition-colors"
                aria-label={`${Array.isArray(featuredPost.tags) ? featuredPost.tags.length : 0} tags`}
              >
                <svg
                  className="w-4 h-4 mr-1"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                  <line x1="7" y1="7" x2="7.01" y2="7" />
                </svg>
                <span>
                  {Array.isArray(featuredPost.tags)
                    ? featuredPost.tags.length
                    : 0}
                </span>
              </Link>

              <time
                dateTime={new Date(featuredPost.createdAt).toISOString()}
                className="hover:text-blue-500 transition-colors"
              >
                {new Date(featuredPost.createdAt).toLocaleDateString()}
              </time>
              <span className="sr-only">
                Posted {new Date(featuredPost.createdAt).toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

// Client Component für Stats
function StatsSection() {
  const [stats, setStats] = useState({
    activeUsers: 0,
    newPosts: 0,
    newComments: 0,
    totalTags: 0,
    totalPosts: 0,
    totalUsers: 0,
  });

  useEffect(() => {
    async function fetchStats() {
      try {
        const response = await fetch("/api/stats");
        const data = await response.json();
        setStats({
          activeUsers: data.activeUsers || 0,
          newPosts: data.newPosts || 0,
          newComments: data.newComments || 0,
          totalTags: data.totalTags || 0,
          totalPosts: data.totalPosts || 0,
          totalUsers: data.totalUsers || 0,
        });
      } catch (error) {
        console.error("Error fetching stats:", error);
      }
    }
    fetchStats();
  }, []);

  return (
    <div className="w-full max-w-2xl mx-auto px-4 mb-6 mt-4">
      <div className="flex items-center justify-center gap-6 text-xs text-gray-600 dark:text-gray-400" role="group" aria-label="Site statistics">
        <Link href="/posts" className="hover:text-gray-700 dark:hover:text-gray-300 transition-colors">
          {stats.totalPosts.toLocaleString()} posts
        </Link>
        <span className="text-gray-300 dark:text-gray-700">·</span>
        <Link href="/tags" className="hover:text-gray-700 dark:hover:text-gray-300 transition-colors">
          {stats.totalTags.toLocaleString()} tags
        </Link>
        <span className="text-gray-300 dark:text-gray-700">·</span>
        <Link href="/users" className="hover:text-gray-700 dark:hover:text-gray-300 transition-colors">
          {stats.totalUsers.toLocaleString()} users
        </Link>
        {stats.newPosts > 0 && (
          <>
            <span className="text-gray-300 dark:text-gray-700">·</span>
            <span className="text-green-600 dark:text-green-400">+{stats.newPosts} today</span>
          </>
        )}
      </div>
    </div>
  );
}
