/** @type {import('next').NextConfig} */
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const nextConfig = {
  // Allow the local dev preview to be opened from the Mac / LAN / Tailscale
  // (hostnames only, without scheme or port — dev-only setting).
  allowedDevOrigins: [
    "nindscher",
    "nindscher.local",
    "nindscher-pc-new",
    "nindscher-pc-new.local",
    "100.101.213.76",
    "192.168.50.142",
  ],
  // NOTE: `output: "standalone"` was removed on purpose. The deployment runs
  // `next start` via pm2, not the standalone server, and the standalone trace
  // copy step (`.nft.json`) is what kept failing on the production host.
  outputFileTracingRoot: __dirname,
  // Allows building into a separate directory on the live host (atomic swap)
  // so the running process never serves HTML against replaced chunks.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  reactStrictMode: true,
  env: {
    MONGODB_URI: process.env.MONGODB_URI,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    NEXTAUTH_URL: process.env.NEXTAUTH_URL,
    NEXTAUTH_COOKIE_DOMAIN: process.env.NEXTAUTH_COOKIE_DOMAIN,
    PUBLIC_URL: process.env.PUBLIC_URL || 'http://localhost:3000',
    STRIPE_PUBLIC_KEY: process.env.STRIPE_PUBLIC_KEY,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
  },
  turbopack: {},
  experimental: {
    // Keep production builds inside the server's memory budget (webpack
    // previously spiked into the OOM killer on the shared host).
    webpackMemoryOptimizations: true,
    // Allow large file uploads (videos up to 100MB) through the Next.js server/proxy.
    // Default is 10MB which caused "failed to parse body as form data" for videos.
    proxyClientMaxBodySize: "100mb",
    serverActions: {
      bodySizeLimit: "100mb",
    },
  },
  webpack: (config) => {
    config.module.rules.push({
      test: /\.(ico|png|jpg|jpeg|gif)$/i,
      type: 'asset/resource'
    });
    return config;
  },
  images: {
    unoptimized: true,
    minimumCacheTTL: 0,
    qualities: [75, 95],
    remotePatterns: [
      // Erlaubte Domains mit korrektem Format
      {
        protocol: 'https',
        hostname: 'f0ck.org',
        pathname: '/**',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'placehold.co',
        pathname: '/**',
      },
      // Giphy Domains
      {
        protocol: 'https',
        hostname: '*.giphy.com',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'giphy.com',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'i.giphy.com',
        pathname: '/**',
      },
      // Discord CDN for avatars
      {
        protocol: 'https',
        hostname: 'cdn.discordapp.com',
        pathname: '/**',
      },
    ],
    dangerouslyAllowSVG: false,
    contentDispositionType: 'attachment',
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on'
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload'
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block'
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN'
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff'
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin'
          },
          {
            key: 'Content-Security-Policy',
            value: "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://js.stripe.com https://cdn.stripe.com https://js.hcaptcha.com https://newassets.hcaptcha.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://assets.hcaptcha.com; img-src 'self' data: https: blob:; media-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https://api.stripe.com https://api.giphy.com https://media.giphy.com https://discord.com https://cdn.discordapp.com https://api.hcaptcha.com https://*.hcaptcha.com https://newassets.hcaptcha.com https://cloudflareinsights.com wss: ws:; frame-src https://js.stripe.com https://hooks.stripe.com https://*.hcaptcha.com https://newassets.hcaptcha.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'; worker-src 'self' blob: https://newassets.hcaptcha.com;"
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com"), interest-cohort=()'
          }
        ]
      },
      {
        source: '/uploads/:path*',
        headers: [
          {
            key: 'Access-Control-Allow-Origin',
            value: '*',
          },
          {
            key: 'Access-Control-Allow-Methods',
            value: 'GET, OPTIONS',
          },
          {
            // Uploaded media used to be `no-store`, which forced a full
            // round-trip for every image on every view and hurt LCP/Core Web
            // Vitals. Thumbnails can be regenerated under the same name, so
            // they get a short TTL; originals are overridden below.
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        source: '/uploads/original/:path*',
        headers: [
          {
            // Original uploads keep their random filename forever.
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/api/images/:path*',
        headers: [
          {
            key: 'Access-Control-Allow-Origin',
            value: '*',
          },
          {
            key: 'Access-Control-Allow-Methods',
            value: 'GET, OPTIONS',
          },
          {
            key: 'Cache-Control',
            value: 'no-store, no-cache, must-revalidate, proxy-revalidate',
          },
          {
            key: 'Pragma',
            value: 'no-cache',
          },
          {
            key: 'Expires',
            value: '0',
          },
        ],
      },
      {
        source: '/api/auth/:path*',
        headers: [
          { key: 'Access-Control-Allow-Credentials', value: 'true' },
          { key: 'Access-Control-Allow-Origin', value: process.env.NEXTAUTH_URL || 'https://f0ck.org' },
          { key: 'Access-Control-Allow-Methods', value: 'GET,POST,OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version' },
        ],
      },
      {
        source: '/api/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: process.env.NEXTAUTH_URL || 'https://f0ck.org' },
          { key: 'Access-Control-Allow-Methods', value: 'GET, POST, PUT, DELETE, OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'Content-Type, Authorization, X-API-Key, X-CSRF-Token, X-Requested-With' },
          { key: 'Access-Control-Allow-Credentials', value: 'true' },
          { key: 'Deprecation', value: 'true' },
          { key: 'Sunset', value: '' },
        ],
      },
      {
        source: '/fonts/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/images/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=604800, s-maxage=604800',
          },
        ],
      },
      {
        source: '/logos/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=604800, s-maxage=604800',
          },
        ],
      },
      {
        source: '/favicon.ico',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/manifest.json',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400',
          },
        ],
      },
    ];
  },
  async rewrites() {
    return {
      // Files uploaded after `next start` took its public-folder snapshot are
      // not matched by the public filesystem route. Serve them through the
      // Node API upload handler (which preserves Content-Length so Cloudflare
      // honours byte ranges). Files that existed at boot still win above this
      // afterFiles rewrite and keep using Next's static handler.
      afterFiles: [
        {
          source: '/uploads/:path*',
          destination: '/api/uploads/:path*',
        },
      ],
    };
  },
  async redirects() {
    return [
      {
        // One canonical host: www duplicates every URL and produced
        // "alternate page with proper canonical tag" rows in Search Console.
        source: '/:path*',
        has: [{ type: 'host', value: 'www.f0ck.org' }],
        destination: 'https://f0ck.org/:path*',
        permanent: true,
      },
      {
        // Single canonical public docs page: /api-docs is an alias of /f0ck/api
        source: '/api-docs',
        destination: '/f0ck/api',
        permanent: true,
      },
    ];
  },
  typescript: {
    // Security: Do not ignore build errors in production
    ignoreBuildErrors: process.env.NODE_ENV !== 'production',
  }
};

export default nextConfig;
