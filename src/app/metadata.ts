import { Metadata } from "next";
import { resolveVideoMimeType } from "@/lib/og-image";

export const siteConfig = {
  name: "f0ck.org",
  description:
    "f0ck.org is a free anonymous imageboard: browse and share images, GIFs and videos by tag, upload safe content without an account, comment, collect pools and explore the public API. 18+ only, no third-party trackers.",
  url: "https://f0ck.org",
  icon: "/favicon.ico",
  ogImage: "/default-og.png",
  locale: "en_US",
  twitterHandle: "@f0ck_org",
};

export interface GenerateMetadataParams {
  title?: string;
  description?: string;
  ogImage?: string;
  canonicalUrl?: string;
  noIndex?: boolean;
  keywords?: string | string[];
  /** Optional RSS feed advertised via <link rel="alternate">. */
  rssUrl?: string;
}

export function generateMetadata(
  params: GenerateMetadataParams = {},
): Metadata {
  const title = params.title
    ? `${params.title} | ${siteConfig.name}`
    : siteConfig.name;
  const description = params.description || siteConfig.description;
  const ogImage = params.ogImage
    ? params.ogImage.startsWith("http")
      ? params.ogImage
      : `${siteConfig.url}${params.ogImage}`
    : `${siteConfig.url}${siteConfig.ogImage}`;
  const canonicalUrl = params.canonicalUrl;

  return {
    title: { absolute: title },
    description,
    icons: {
      icon: [{ url: siteConfig.icon, type: "image/x-icon" }],
    },
    openGraph: {
      title,
      description,
      type: "website",
      siteName: siteConfig.name,
      locale: siteConfig.locale,
      url: canonicalUrl,
      images: [
        {
          url: ogImage,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      site: siteConfig.twitterHandle,
      creator: siteConfig.twitterHandle,
      images: [ogImage],
    },
    robots: params.noIndex
      ? { index: false, follow: false, noarchive: true, nosnippet: true }
      : { index: true, follow: true },
    alternates: {
      // Only emit a canonical when the page explicitly declares one.
      // Defaulting to the homepage here is what made /tags, /posts, ...
      // canonicalize to "/" and drop out of the index (Soft 404).
      ...(canonicalUrl ? { canonical: canonicalUrl } : {}),
      types: {
        // Points at a feed that actually exists (was /feed.xml, which 404s).
        "application/rss+xml": params.rssUrl || `${siteConfig.url}/posts/rss.xml`,
      },
    },
    keywords: Array.isArray(params.keywords)
      ? params.keywords.join(", ")
      : params.keywords || undefined,
  };
}

export function generatePostMetadata(post: {
  title: string;
  description?: string;
  imageUrl?: string;
  videoUrl?: string;
  postId: string | number;
  tags?: string[];
  authorName?: string;
  createdAt?: string;
  updatedAt?: string;
  contentRating?: string;
  isVideo?: boolean;
  /** Stored container format ("mp4" | "webm" | "mov") of the video file. */
  videoFormat?: string;
  /** Explicit `og:video:type`; derived from `videoFormat`/`videoUrl` if absent. */
  videoType?: string;
  videoWidth?: number;
  videoHeight?: number;
  /** Real pixel size of `imageUrl` when the caller knows it (optional). */
  imageWidth?: number;
  imageHeight?: number;
}): Metadata {
  // Never use a raw filename or URL-derived string as the title — fall back
  // to the tags and the uploader, which is what Google/Bing and social
  // previews actually want. Titles like "ssstwitter.com 1792325307138" or
  // "IMG_1234.jpg" are import artifacts, not descriptions of the content.
  const rawTitle = (post.title || "").trim();
  const looksLikeFilename =
    /\.\w{2,5}$/.test(rawTitle) || /_/.test(rawTitle);
  const looksLikeUrl = /\b[a-z0-9-]+\.[a-z]{2,}\b/i.test(rawTitle);
  const looksLikeId = /^\S+\s+\d{6,}$/.test(rawTitle);
  const hasDigits = /\d/.test(rawTitle);
  const isCamelCase = /^[A-Z][a-z]+[A-Z]/.test(rawTitle);
  const tooLong = rawTitle.length > 60;
  const isBadTitle =
    !rawTitle ||
    looksLikeFilename ||
    looksLikeUrl ||
    looksLikeId ||
    hasDigits ||
    isCamelCase ||
    tooLong;
  const tagLabel = post.tags?.slice(0, 3).join(", ");
  const authorLabel = post.authorName ? `by ${post.authorName}` : undefined;
  const cleanTitle =
    isBadTitle
      ? [tagLabel, authorLabel].filter(Boolean).join(" ") ||
        (post.isVideo ? `Video #${post.postId}` : `Image #${post.postId}`)
      : rawTitle;
  const title = `${cleanTitle} | ${siteConfig.name}`;
  // Beschreibung: echter Text zuerst; sonst Tags; sonst generischer Fallback.
  const tagSummary = post.tags && post.tags.length > 0
    ? post.tags.slice(0, 8).join(", ")
    : undefined;
  const description =
    (post.description && post.description.trim()) ||
    (tagSummary ? `${cleanTitle} — ${tagSummary}` : `View ${cleanTitle} on ${siteConfig.name}`);
  // Only safe posts are indexable / get their own media in OG previews.
  // Sketchy and unsafe posts stay noindex with the neutral site card.
  const isSafe =
    post.contentRating !== "sketchy" && post.contentRating !== "unsafe";
  const postUrl = `${siteConfig.url}/post/${post.postId}`;
  const imageUrl = isSafe && post.imageUrl
    ? post.imageUrl.startsWith("http")
      ? post.imageUrl
      : `${siteConfig.url}${post.imageUrl}`
    : `${siteConfig.url}${siteConfig.ogImage}`;
  // Inline playback (Telegram/Discord/X) needs the full `og:video` set:
  // url + secure_url + type, plus width/height when the upload stored them.
  const videoMimeType =
    post.isVideo && post.videoUrl
      ? post.videoType ||
        resolveVideoMimeType({ url: post.videoUrl, format: post.videoFormat })
      : undefined;
  // Declared `og:image` size: exact for the rendered card (1200x630), the real
  // pixel size when the caller knows both dimensions, and omitted for a video
  // poster whose size the upload pipeline does not store (a wrong size
  // letterboxes the preview).
  const hasExplicitImageSize =
    !!post.imageWidth &&
    post.imageWidth > 0 &&
    !!post.imageHeight &&
    post.imageHeight > 0;
  const imageWidth = hasExplicitImageSize
    ? post.imageWidth
    : post.isVideo
      ? undefined
      : 1200;
  const imageHeight = hasExplicitImageSize
    ? post.imageHeight
    : post.isVideo
      ? undefined
      : 630;

  return {
    title: { absolute: title },
    description,
    openGraph: {
      title,
      description,
      type: post.isVideo ? "video.other" : "article",
      url: postUrl,
      siteName: siteConfig.name,
      locale: siteConfig.locale,
      images: [
        {
          url: imageUrl,
          ...(imageWidth && imageHeight
            ? { width: imageWidth, height: imageHeight }
            : {}),
          alt: cleanTitle,
        },
      ],
      ...(post.isVideo && post.videoUrl && videoMimeType
        ? {
            videos: [
              {
                url: post.videoUrl,
                secureUrl: post.videoUrl,
                type: videoMimeType,
                ...(post.videoWidth && post.videoWidth > 0
                  ? { width: post.videoWidth }
                  : {}),
                ...(post.videoHeight && post.videoHeight > 0
                  ? { height: post.videoHeight }
                  : {}),
              },
            ],
          }
        : {}),
      tags: post.tags?.slice(0, 8),
      publishedTime: post.createdAt,
      modifiedTime: post.updatedAt || post.createdAt,
      authors: post.authorName ? [post.authorName] : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      site: siteConfig.twitterHandle,
      creator: post.authorName
        ? `@${post.authorName}`
        : siteConfig.twitterHandle,
      images: [imageUrl],
    },
    alternates: {
      canonical: postUrl,
    },
    robots: {
      index: isSafe,
      follow: true,
    },
    keywords: post.tags?.join(", "),
  };
}

/**
 * Shared title cleaner for posts. Returns a human-readable title derived
 * from tags + uploader when the stored title looks like a filename/URL/id;
 * otherwise returns the stored title. Use this everywhere a post title is
 * rendered in SEO/JSON-LD so OG and structured data stay consistent.
 */
export function cleanPostTitle(params: {
  title?: string;
  tags?: string[];
  authorName?: string;
  postId: string | number;
  isVideo?: boolean;
}): string {
  const rawTitle = (params.title || "").trim();
  const looksLikeFilename =
    /\.\w{2,5}$/.test(rawTitle) || /_/.test(rawTitle);
  const looksLikeUrl = /\b[a-z0-9-]+\.[a-z]{2,}\b/i.test(rawTitle);
  const looksLikeId = /^\S+\s+\d{6,}$/.test(rawTitle);
  const hasDigits = /\d/.test(rawTitle);
  const isCamelCase = /^[A-Z][a-z]+[A-Z]/.test(rawTitle);
  const tooLong = rawTitle.length > 60;
  const isBadTitle =
    !rawTitle ||
    looksLikeFilename ||
    looksLikeUrl ||
    looksLikeId ||
    hasDigits ||
    isCamelCase ||
    tooLong;
  const tagLabel = params.tags?.slice(0, 3).join(", ");
  const authorLabel = params.authorName ? `by ${params.authorName}` : undefined;
  if (isBadTitle) {
    const cleaned = [tagLabel, authorLabel].filter(Boolean).join(" ");
    if (cleaned) return cleaned;
    return params.isVideo
      ? `Video #${params.postId}`
      : `Image #${params.postId}`;
  }
  return rawTitle;
}

/* ---------------------------------------------------------------------------
 * JSON-LD (strukturierte Daten) — Shared Generators
 *
 * HARTE REGELN (gelten für alle Generatoren):
 * - Nur echte Werte aus DB/API. KEINE erfundenen Sterne, Preise, Ratings,
 *   Views, Likes oder andere Aggregate.
 * - Fehlende Werte werden weggelassen (JSON.stringify dropped `undefined`),
 *   nie durch Platzholder ersetzt.
 * - Ausgabe IMMER über `jsonLdToScriptHtml()` in ein
 *   `<script type="application/ld+json">` — das zusätzliche Escaping
 *   verhindert XSS über `</script>` in Nutzerdaten (Titel, Bio, Tags).
 * - Unsichere Inhalte (contentRating === "unsafe") bekommen KEIN
 *   ImageObject/VideoObject (siehe `shouldEmitPostMediaJsonLd`).
 * ------------------------------------------------------------------------- */

/** Basis-URL für absolute IDs/URLs. Produktions-URL hat Vorrang. */
export function getBaseUrl(): string {
  return process.env.NEXT_PUBLIC_BASE_URL || siteConfig.url;
}

/** Macht eine relative URL absolut. Externe URLs bleiben unverändert. */
export function absoluteUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  return `${getBaseUrl()}${url.startsWith("/") ? "" : "/"}${url}`;
}

/** ISO-8601-String oder `undefined` — nie einen Invalid Date durchlassen. */
export function toIsoDate(
  value?: Date | string | number | null,
): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isFinite(time) ? date.toISOString() : undefined;
}

/**
 * JSON-LD sicher in einen `<script>`-Tag einbetten.
 *
 * `JSON.stringify` escaped `<`, `>`, `&` und die Unicode-Line-Separators
 * NICHT. Ein Post-Titel wie `</script><script>alert(1)</script>` würde
 * damit aus dem JSON-LD-Block ausbrechen. Diese Funktion ist exakt das
 * von der Next.js-Dokumentation empfohlene Escaping.
 */
export function jsonLdToScriptHtml(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Host-Abbildung für User-Profile ohne eigenes Avatar.
 * Echte Route im Repo (src/app/api/user/default-avatar).
 */
function defaultAvatarUrl(username: string): string {
  return `${getBaseUrl()}/api/user/default-avatar?username=${encodeURIComponent(username)}`;
}

/** Person-Node; mit Profil-URL wenn ein Username bekannt ist. */
function personNode(
  name: string | undefined,
  username?: string,
): Record<string, unknown> {
  const base = getBaseUrl();
  if (!name) {
    return { "@type": "Organization", name: siteConfig.name, url: base };
  }
  return {
    "@type": "Person",
    name,
    ...(username ? { url: `${base}/user/${encodeURIComponent(username)}` } : {}),
  };
}

/** Publisher-Node mit echtem, existierendem Logo-Asset. */
function publisherNode(): Record<string, unknown> {
  const base = getBaseUrl();
  return {
    "@type": "Organization",
    name: siteConfig.name,
    url: base,
    logo: {
      "@type": "ImageObject",
      url: `${base}/logos/1.png`,
      width: 1646,
      height: 335,
    },
  };
}

/** Organisation + Website als `@graph`. Wird im Root-Layout einmal ausgespielt. */
export function generateRootJsonLd(): Record<string, unknown> {
  const base = getBaseUrl();
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${base}/#organization`,
        name: siteConfig.name,
        url: base,
        description: siteConfig.description,
        logo: {
          "@type": "ImageObject",
          "@id": `${base}/#logo`,
          url: `${base}/logos/1.png`,
          contentUrl: `${base}/logos/1.png`,
          width: 1646,
          height: 335,
          caption: siteConfig.name,
        },
      },
      {
        "@type": "WebSite",
        "@id": `${base}/#website`,
        name: siteConfig.name,
        url: base,
        description: siteConfig.description,
        inLanguage: siteConfig.locale,
        publisher: { "@id": `${base}/#organization` },
        potentialAction: {
          "@type": "SearchAction",
          target: `${base}/posts?search={search_term_string}`,
          "query-input": "required name=search_term_string",
        },
      },
    ],
  };
}

export interface ArticleJsonLdParams {
  title: string;
  description: string;
  url: string;
  image?: string;
  datePublished?: Date | string;
  dateModified?: Date | string;
  /** Anzeigename des Autors (z. B. Blog-Username). */
  authorName?: string;
  /** Optional: Route des Autors für die Person-URL. */
  authorUrl?: string;
  section?: string;
  keywords?: string[];
}

export function generateArticleJsonLd(
  article: ArticleJsonLdParams,
): Record<string, unknown> {
  const base = getBaseUrl();
  const image = absoluteUrl(article.image);
  const datePublished = toIsoDate(article.datePublished);
  const dateModified = toIsoDate(article.dateModified) || datePublished;
  const author = article.authorName
    ? {
        "@type": "Person",
        name: article.authorName,
        ...(article.authorUrl ? { url: article.authorUrl } : {}),
      }
    : { "@type": "Organization", name: siteConfig.name, url: base };

  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.description,
    url: article.url,
    ...(image ? { image: [image] } : {}),
    ...(datePublished ? { datePublished } : {}),
    ...(dateModified ? { dateModified } : {}),
    ...(article.section ? { articleSection: article.section } : {}),
    ...(article.keywords && article.keywords.length > 0
      ? { keywords: article.keywords }
      : {}),
    author,
    publisher: publisherNode(),
    isPartOf: { "@id": `${base}/#website` },
    mainEntityOfPage: { "@type": "WebPage", "@id": article.url },
    inLanguage: siteConfig.locale,
  };
}

export interface MediaJsonLdParams {
  title: string;
  description?: string;
  /** Tatsächliche Medien-URL (Bilddatei bzw. Videodatei). */
  contentUrl: string;
  /** URL der Post-Detailseite. */
  pageUrl: string;
  /** Thumbnail (bei Videos Pflicht für Google-Video-Rich-Results). */
  thumbnailUrl?: string;
  authorName?: string;
  datePublished?: Date | string;
  dateModified?: Date | string;
  /** Echte Breite/Höhe aus `Post.meta`. 0/unbekannt → Feld entfällt. */
  width?: number;
  height?: number;
}

/**
 * ImageObject für einen sicheren Bild-Post.
 * `width`/`height` werden nur mit echten Werten aus `Post.meta` gesetzt.
 */
export function generateImageObjectJsonLd(
  params: MediaJsonLdParams,
): Record<string, unknown> {
  const base = getBaseUrl();
  const datePublished = toIsoDate(params.datePublished);
  const dateModified = toIsoDate(params.dateModified) || datePublished;
  const author = params.authorName
    ? personNode(params.authorName, params.authorName)
    : { "@type": "Organization", name: siteConfig.name, url: base };

  return {
    "@context": "https://schema.org",
    "@type": "ImageObject",
    name: params.title,
    headline: params.title,
    description: params.description || params.title,
    url: params.pageUrl,
    contentUrl: params.contentUrl,
    ...(params.thumbnailUrl && params.thumbnailUrl !== params.contentUrl
      ? { thumbnailUrl: params.thumbnailUrl }
      : {}),
    ...(datePublished ? { datePublished } : {}),
    ...(dateModified ? { dateModified } : {}),
    author,
    copyrightHolder: { "@type": "Organization", name: siteConfig.name, url: base },
    isPartOf: { "@id": `${base}/#website` },
    ...(params.width && params.width > 0 ? { width: params.width } : {}),
    ...(params.height && params.height > 0 ? { height: params.height } : {}),
  };
}

/**
 * VideoObject für einen sicheren Video-Post.
 * Google verlangt mindestens `name`, `thumbnailUrl` und `uploadDate`.
 * `duration` wird nicht ausgegeben, weil die Pipeline sie nicht persistiert.
 */
export function generateVideoObjectJsonLd(
  params: MediaJsonLdParams,
): Record<string, unknown> {
  const base = getBaseUrl();
  const uploadDate =
    toIsoDate(params.datePublished) || toIsoDate(params.dateModified);
  const author = params.authorName
    ? personNode(params.authorName, params.authorName)
    : { "@type": "Organization", name: siteConfig.name, url: base };

  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: params.title,
    description: params.description || params.title,
    url: params.pageUrl,
    contentUrl: params.contentUrl,
    ...(params.thumbnailUrl ? { thumbnailUrl: params.thumbnailUrl } : {}),
    ...(uploadDate ? { uploadDate } : {}),
    author,
    publisher: publisherNode(),
    isPartOf: { "@id": `${base}/#website` },
    ...(params.width && params.width > 0 ? { width: params.width } : {}),
    ...(params.height && params.height > 0 ? { height: params.height } : {}),
  };
}

/**
 * Media-JSON-LD nur für Posts, die öffentlich indexiert werden DÜRFEN.
 * `unsafe` → kein ImageObject/VideoObject (Seite ist noindex).
 * `sketchy` → ebenfalls keins: das og:image ist das neutrale Site-Bild,
 *   nicht das Post-Medium; ein ImageObject würde also lügen.
 */
export function shouldEmitPostMediaJsonLd(
  contentRating?: string,
  mediaUrl?: string | null,
): boolean {
  // Only safe posts may describe their media to search engines. Sketchy posts
  // are blurred for anonymous visitors and must stay out of Google; unsafe
  // stays out as before (fail closed for unknown ratings).
  return contentRating === "safe" && !!mediaUrl;
}

export interface CollectionItem {
  name: string;
  url: string;
}

export interface CollectionPageJsonLdParams {
  name: string;
  description?: string;
  url: string;
  /** Erste Seite der Liste (max. ~10 Einträge). */
  items?: CollectionItem[];
  /** Gesamtzahl falls bekannt — nur echte Zählergebnisse. */
  numberOfItems?: number;
  /** Optional: `about`-Node (z. B. DefinedTerm für einen Tag). */
  about?: Record<string, unknown>;
}

/**
 * CollectionPage mit optionalem `mainEntity: ItemList`.
 * Google akzeptiert CollectionPage + ItemList für Listen-/Karussell-Ergebnisse.
 */
export function generateCollectionPageJsonLd(
  params: CollectionPageJsonLdParams,
): Record<string, unknown> {
  const base = getBaseUrl();
  const items = params.items ?? [];
  const total =
    typeof params.numberOfItems === "number" ? params.numberOfItems : items.length;

  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": `${params.url}#collection`,
    name: params.name,
    url: params.url,
    isPartOf: { "@id": `${base}/#website` },
    publisher: { "@id": `${base}/#organization` },
    inLanguage: siteConfig.locale,
    ...(params.description ? { description: params.description } : {}),
    ...(params.about ? { about: params.about } : {}),
    ...(total > 0 ? { numberOfItems: total } : {}),
    ...(items.length > 0
      ? {
          mainEntity: {
            "@type": "ItemList",
            numberOfItems: items.length,
            itemListElement: items.map((item, index) => ({
              "@type": "ListItem",
              position: index + 1,
              name: item.name,
              url: item.url,
            })),
          },
        }
      : {}),
  };
}

/** DefinedTerm für einen Tag (semantisch korrekt für /tag/[name]). */
export function generateDefinedTermJsonLd(
  name: string,
  url: string,
  description?: string,
): Record<string, unknown> {
  const base = getBaseUrl();
  return {
    "@type": "DefinedTerm",
    "@id": `${url}#term`,
    name,
    inDefinedTermSet: { "@id": `${base}/#website` },
    ...(description ? { description } : {}),
  };
}

export interface ProfilePageJsonLdParams {
  username: string;
  url: string;
  image?: string | null;
  description?: string;
}

/**
 * ProfilePage + `mainEntity: Person`.
 * Nur ausspielen wenn das Profil indexierbar ist (Privacy-Setting).
 */
export function generateProfilePageJsonLd(
  params: ProfilePageJsonLdParams,
): Record<string, unknown> {
  const base = getBaseUrl();
  const image = absoluteUrl(params.image) || defaultAvatarUrl(params.username);

  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    "@id": `${params.url}#profile`,
    name: `${params.username} on ${siteConfig.name}`,
    url: params.url,
    isPartOf: { "@id": `${base}/#website` },
    ...(params.description ? { description: params.description } : {}),
    mainEntity: {
      "@type": "Person",
      "@id": `${params.url}#person`,
      name: params.username,
      url: params.url,
      image: { "@type": "ImageObject", url: image, contentUrl: image },
      ...(params.description ? { description: params.description } : {}),
      mainEntityOfPage: { "@type": "ProfilePage", "@id": `${params.url}#profile` },
    },
  };
}

export default generateMetadata;
