import localFont from "next/font/local";
import "./globals.css";
import "../styles/premium-effects.css";
import { Navbar } from "@/components/Navbar";
import { ThemeProvider } from "@/context/ThemeContext";
import AuthProvider from "@/context/AuthProvider";
import { AuthProvider as AuthContextProvider } from "@/app/contexts/AuthContext";
import { PageMetaProvider } from "@/context/PageMetaContext";
import { AutoPageMetaUpdater } from "@/components/PageMetaUpdater";
import { AgeVerificationBanner } from "@/components/AgeVerificationBanner";
import { BanNoticeBanner } from "@/components/BanNoticeBanner";
import { siteConfig, generateRootJsonLd } from "./metadata";
import type { Metadata } from "next";
import Script from "next/script";
import { SWRegistration } from "@/components/SWRegistration";
import { JsonLdScript } from "@/components/JsonLdScript";
import { Toaster } from "sonner";
import { isRealVerificationCode } from "@/lib/verification";
import { ChristmasDayOverlay } from "@/components/christmas/ChristmasDay";

/**
 * Real verification codes only — anything missing, empty or an obvious
 * .env.example placeholder ("your-...", "change-me", "xxx", "dummy") is
 * ignored so no broken meta tag reaches crawlers.
 */
const googleVerification = isRealVerificationCode(
  process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION,
)
  ? process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
  : undefined;
const bingVerification = isRealVerificationCode(
  process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION,
)
  ? process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION
  : undefined;

// Space Grotesk - DSGVO-konform lokal geladen
const spaceGrotesk = localFont({
  src: [
    { path: "../../public/fonts/SpaceGrotesk-Regular.woff2", weight: "400" },
    { path: "../../public/fonts/SpaceGrotesk-Medium.woff2", weight: "500" },
    { path: "../../public/fonts/SpaceGrotesk-Bold.woff2", weight: "700" },
  ],
  variable: "--font-space-grotesk",
  display: "swap",
});

// JetBrains Mono - system monospace fallback
const jetBrainsMono = {
  variable: "--font-jetbrains-mono",
  className: "font-mono",
};

let dbInitPromise: Promise<void> | null = null;

async function ensureDbInit(): Promise<void> {
  if (!dbInitPromise) {
    dbInitPromise = import("@/lib/init")
      .then(({ initializeDatabase }) => initializeDatabase())
      .catch((err: unknown) => {
        console.error("Database initialization failed:", err);
      });
  }
  return dbInitPromise;
}

export const metadata: Metadata = {
  title: {
    default: "f0ck.org - Anonymous Imageboard",
    template: "%s | f0ck.org",
  },
  description:
    "f0ck.org is a free anonymous imageboard: browse and share images, GIFs and videos by tag, upload safe content without an account, comment, collect pools and explore the public API. 18+ only, no third-party trackers.",
  metadataBase: new URL(siteConfig.url),
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/favicon.ico", type: "image/x-icon" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  openGraph: {
    title: siteConfig.name,
    description: siteConfig.description,
    siteName: siteConfig.name,
    locale: siteConfig.locale,
    type: "website",
    url: siteConfig.url,
    images: [
      {
        url: siteConfig.ogImage,
        width: 1200,
        height: 630,
        alt: "f0ck.org - Anonymous Imageboard",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    site: siteConfig.twitterHandle,
    creator: siteConfig.twitterHandle,
    title: siteConfig.name,
    description: siteConfig.description,
    images: [siteConfig.ogImage],
  },
  robots: {
    index: true,
    follow: true,
  },
  verification: {
    // Emit only REAL codes — a placeholder copied from .env.example would
    // tell Google/Bing to verify against a non-existent token.
    ...(googleVerification ? { google: googleVerification } : {}),
    ...(bingVerification
      ? {
          other: {
            "msvalidate.01": bingVerification,
          },
        }
      : {}),
  },
  // NOTE: no root-level canonical on purpose. A canonical here is inherited
  // by every page that doesn't declare its own alternates — which silently
  // canonicalized the whole site to the homepage. The homepage declares its
  // own canonical ("/"); every other public page declares its own URL.
  keywords: [
    "imageboard",
    "anonymous",
    "f0ck",
    "memes",
    "images",
    "videos",
    "community",
    "cats",
    "upload",
    "share",
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  ensureDbInit();

  // Organization + WebSite als @graph in EINEM JSON-LD-Block.
  // Bewusst ein schlichtes <script> (siehe components/JsonLdScript): nur so
  // landet der Block im SSR-HTML, statt erst nach Hydration injiziert
  // zu werden.
  const rootJsonLd = generateRootJsonLd();

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <JsonLdScript id="json-ld-root" data={rootJsonLd} />
        <meta name="theme-color" content="#09090b" />
        {/* Prevent white flash: set dark class before first paint */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var s=localStorage.getItem('settings');var p=s?JSON.parse(s):{};var d=p.darkTheme!==false;var h=document.documentElement;h.classList.toggle('dark',d);h.style.colorScheme=d?'dark':'light';h.style.background=d?'#09090b':'#ffffff';var m=document.querySelector('meta[name=theme-color]');if(m)m.setAttribute('content',d?'#09090b':'#ffffff')}catch(e){document.documentElement.classList.add('dark')}`,
          }}
        />
        {/* hCaptcha: MUST load before interactive to be ready when pages render */}
        <Script
          src="https://js.hcaptcha.com/1/api.js?render=explicit"
          strategy="beforeInteractive"
        />
      </head>
      <body
        className={`${spaceGrotesk.variable} ${jetBrainsMono.variable} antialiased`}
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[9999] focus:px-4 focus:py-2 focus:bg-purple-600 focus:text-white focus:rounded-md focus:outline-none focus:ring-2 focus:ring-white"
        >
          Skip to main content
        </a>
        <AuthProvider>
          <AuthContextProvider>
            <ThemeProvider>
              <PageMetaProvider>
                <AutoPageMetaUpdater />
                <AgeVerificationBanner />
                <Navbar />
                {/* Fixed overlay: never shifts the layout. Renders only after
                    sign-in when a ban explanation is still pending. */}
                <BanNoticeBanner />
                <main id="main-content">
                  {children}
                </main>
                {/* Toasts: sonner renders an aria-live region so success and
                    error feedback is announced by screen readers. */}
                <Toaster
                  position="top-center"
                  richColors
                  closeButton
                  toastOptions={{ duration: 4000 }}
                />
                <ChristmasDayOverlay />
              </PageMetaProvider>
            </ThemeProvider>
          </AuthContextProvider>
        </AuthProvider>
        <SWRegistration />
      </body>
    </html>
  );
}
