```
  ▄▄▄▄▄▄▄▄▄▄▄   ▄▄▄▄▄▄▄▄▄   ▄▄▄▄▄▄▄▄▄▄▄  ▄    ▄     ▄▄▄▄▄▄▄▄▄▄▄  ▄▄▄▄▄▄▄▄▄▄▄  ▄▄▄▄▄▄▄▄▄▄▄
 ▐░░░░░░░░░░░▌ ▐░░░░░░░░░▌ ▐░░░░░░░░░░░▌▐░▌  ▐░▌   ▐░░░░░░░░░░░▌▐░░░░░░░░░░░▌▐░░░░░░░░░░░▌
 ▐░█▀▀▀▀▀▀▀▀▀ ▐░█░█▀▀▀▀▀█░▌▐░█▀▀▀▀▀▀▀▀▀ ▐░▌ ▐░▌    ▐░█▀▀▀▀▀▀▀█░▌▐░█▀▀▀▀▀▀▀█░▌▐░█▀▀▀▀▀▀▀▀▀
 ▐░▌          ▐░▌▐░▌    ▐░▌▐░▌          ▐░▌▐░▌     ▐░▌       ▐░▌▐░▌       ▐░▌▐░▌
 ▐░█▄▄▄▄▄▄▄▄▄ ▐░▌ ▐░▌   ▐░▌▐░▌          ▐░▌░▌      ▐░▌       ▐░▌▐░█▄▄▄▄▄▄▄█░▌▐░▌ ▄▄▄▄▄▄▄▄
 ▐░░░░░░░░░░░▌▐░▌  ▐░▌  ▐░▌▐░▌          ▐░░▌       ▐░▌       ▐░▌▐░░░░░░░░░░░▌▐░▌▐░░░░░░░░▌
 ▐░█▀▀▀▀▀▀▀▀▀ ▐░▌   ▐░▌ ▐░▌▐░▌          ▐░▌░▌      ▐░▌       ▐░▌▐░█▀▀▀▀█░█▀▀ ▐░▌ ▀▀▀▀▀▀█░▌
 ▐░▌          ▐░▌    ▐░▌▐░▌▐░▌          ▐░▌▐░▌     ▐░▌       ▐░▌▐░▌     ▐░▌  ▐░▌       ▐░▌
 ▐░▌          ▐░█▄▄▄▄▄█░█░▌▐░█▄▄▄▄▄▄▄▄▄ ▐░▌ ▐░▌  ▄ ▐░█▄▄▄▄▄▄▄█░▌▐░▌      ▐░▌ ▐░█▄▄▄▄▄▄▄█░▌
 ▐░▌           ▐░░░░░░░░░▌ ▐░░░░░░░░░░░▌▐░▌  ▐░▌▐░▌▐░░░░░░░░░░░▌▐░▌       ▐░▌▐░░░░░░░░░░░▌
  ▀             ▀▀▀▀▀▀▀▀▀   ▀▀▀▀▀▀▀▀▀▀▀  ▀    ▀  ▀  ▀▀▀▀▀▀▀▀▀▀▀  ▀         ▀  ▀▀▀▀▀▀▀▀▀▀▀
```

<h1 align="center">f0ck.org</h1>

<p align="center">
  <strong>Anonymous imageboard — upload, rate, comment, collect.</strong><br>
  Next.js 16 · React 19 · TypeScript 6 · MongoDB
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-7.1.3-blue?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/node-%3E%3D22.23.4-brightgreen?style=flat-square" alt="Node.js" />
  <img src="https://img.shields.io/badge/license-PolyForm%20Strict-blue?style=flat-square" alt="License" />
  <img src="https://img.shields.io/badge/next.js-16-black?style=flat-square" alt="Next.js" />
  <img src="https://img.shields.io/badge/react-19-61dafb?style=flat-square" alt="React" />
  <img src="https://img.shields.io/badge/tailwind-4-06b6d4?style=flat-square" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/mongodb-7-47a248?style=flat-square" alt="MongoDB" />
  <img src="https://img.shields.io/badge/tests-1009%20passing-brightgreen?style=flat-square" alt="Tests" />
</p>

<p align="center">
  <a href="https://f0ck.org">Website</a> &middot;
  <a href="https://f0ck.org/f0ck/api">API</a> &middot;
  <a href="https://f0ck.org/f0ck/changelog">Changelog</a> &middot;
  <a href="https://github.com/ninjazan420/f0ckorg">GitHub</a>
</p>

---

## About

f0ck.org is an anonymous imageboard. Uploading, browsing and rating need no
account; an account only unlocks the restricted ratings, comments, favourites,
pools, direct messages and the optional profile. Content is organised by tags,
collected in pools, and surfaced through statistics on profiles and tag pages.

Moderation is intentionally light, but the technical side is strict: every
mutation is rate limited, uploads are validated by magic bytes, private data is
encrypted at rest, and the content-rating gate is enforced on the server.

7.0.0 is the first release out of beta. The old boards are fully imported and
the 5.x/6.x rebuilds are done, so this line ships features on top of a stable
base: shuffle browsing, comment permalinks, dynamic link previews, a live
premium subscription center, search (text and optional CLIP embeddings),
anonymous reactions, tag wikis, duplicate detection and a moderation suite.

## Stack

| Area | Technology |
|---|---|
| Runtime | Node.js ≥ 22.23.4, Next.js 16.5 (App Router, webpack build) |
| Language | TypeScript 6.0 |
| UI | React 19.3, Tailwind CSS 4.3 |
| Database | MongoDB 7 (Mongoose 9.13) |
| Auth | NextAuth 4 (JWT sessions), hCaptcha, optional GitHub/Discord login |
| Media | sharp, file-type |
| Payments | Stripe 23.3 (subscriptions) and Monero (on-chain XMR) |
| Realtime | Socket.IO client + push notifications (web-push) |
| Search | MongoDB filters + optional CLIP embeddings + Qdrant |
| Reactions | anonymous, hashed visitor identity |
| Testing | Vitest 5.1 |
| State | Zustand |

## Features

**Content**
- Images, GIFs and videos, with chunked resumable uploads for large files
- Content ratings `safe` / `sketchy` / `unsafe` — `sketchy` is public, `unsafe` requires a session or an API key, enforced by the API, not the UI
- Tags with aliases, implications and follow support, pools (curated sets), favourites, likes
- Related posts on every post page, a `source` link and a gallery lightbox with keyboard/swipe navigation
- RSS feeds for posts, tags, users and comments
- Shuffle mode: one dice randomises the whole listing (pages stay in the same shuffled order) and the post pager/lightbox follows it
- Comment permalinks: `/comment/<id>` plus `#comment-<id>` anchors everywhere (post page, notifications, profile activity, `/comments`)
- Dynamic Open Graph cards per post and proper video metadata, so links preview (and play inline) on Discord, Telegram and X
- Tag wiki and landing pages: description, top posts, aliases and related tags
  
**Community**
- Threaded comments with mentions, emoji/GIF picker and moderation states
- Direct messages with attachments, encrypted at rest (AES-256-GCM)
- Contact tickets instead of a published mailbox
- Optional profiles with follow system, activity and statistics
- Free profile banners (static or animated GIF) and animated GIF avatars for every account
- Moderation with temporary bans, reasons, forced logout, per-user history and a role hierarchy
- Personal tag blacklist (synced to the account, works without one)
- Anonymous reactions (fire/like/love/laugh/wow) on posts and comments - no account, rate-limited, hashed visitor identity
- PWA Web Share Target: share an image/video from the phone's share sheet into the upload flow
- Perceptual-hash duplicate detection with a link to the original before the upload is confirmed

**Premium**
- Card payments via Stripe, or Monero on-chain with a live rate and QR preview that is public - only the payment ticket needs an account
- Custom nickname styles and effects, avatar frames, ad-free browsing, larger uploads (profile banners and GIF avatars are free for every account)
- Live subscription center: plan, price, start, renewal/expiry and provider, with a merged Stripe + Monero payment history and real cancellation
- Optional automatic tag suggestions per post (7-8 tags) when a CLIP auto-tag service is configured

**Operations**
- 144 API routes, documented with a live tester at `/f0ck/api`
- Search: full-text over titles, tags and uploaders with media-type (image/GIF/video), rating, tag, date and sort filters; semantic ranking when CLIP/Qdrant are configured
- Sitemaps per content type, image sitemap entries, JSON-LD, canonicals
- Public moderation log, moderation dashboard, structured stats endpoints
- Moderation suite: image-hash blocklist, advisory spam score on upload, report queue with age/SLA numbers, disposable-email rejection at registration

## Quick start

### Prerequisites

- Node.js ≥ 22.23.4
- MongoDB (local or Atlas)

### Development

```bash
git clone https://github.com/ninjazan420/f0ckorg.git
cd f0ckorg
npm install
cp .env.example .env.local     # then fill in the values below
npm run dev                    # http://localhost:3001 (Turbopack)
```

`npm run build` uses `next build --webpack`; `npm start` serves on port 3000.

### Production

```bash
npm ci
npm run build
npm start
```

The app is configured entirely through the environment; `.env.example` lists
every key.

## Configuration

Everything is read from the environment; `.env.example` lists all keys.

### Required

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | Connection string (Atlas or local) |
| `NEXTAUTH_SECRET` | Session/JWT encryption |
| `NEXTAUTH_URL` | Public base URL, e.g. `https://f0ck.org` |
| `NEXT_PUBLIC_SITE_URL` | Canonical site URL for metadata |

### Auth

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_HCAPTCHA_SITE_KEY` / `HCAPTCHA_SECRET` | Captcha on register/login. With the secret set, login fails closed if the token is missing |
| `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` | GitHub login (optional) |
| `AUTH_DISCORD_ID` / `AUTH_DISCORD_SECRET` | Discord login (optional) |

### Payments

| Variable | Purpose |
|---|---|
| `STRIPE_SECRET_KEY` / `STRIPE_PUBLIC_KEY` | Card checkout |
| `STRIPE_WEBHOOK_SECRET` | Webhook signature verification (required for activation) |
| `STRIPE_MONTHLY_PLAN_ID` / `_QUARTERLY_` / `_HALFYEARLY_` / `_YEARLY_PLAN_ID` | Price IDs per plan |
| `MONERO_WALLET_ADDRESS` + view/spend keys | On-chain XMR payments and the public quote |

### Search and auto-tagging (optional)

| Variable | Purpose |
|---|---|
| `QDRANT_URL` / `QDRANT_API_KEY` / `QDRANT_COLLECTION` | Vector store for semantic search |
| `SEARCH_EMBEDDINGS_URL` / `SEARCH_EMBEDDINGS_TOKEN` | CLIP sidecar (`POST /embed`) |
| `AUTO_TAG_URL` / `AUTO_TAG_TOKEN` | Premium tag suggestions (`POST /tags`) |
| `SEARCH_SEMANTIC_DISABLED` | Kill switch for indexing and semantic ranking |
| `EMAIL_REPUTATION_URL` / `EMAIL_REPUTATION_TOKEN` | Optional disposable-email reputation check |

Without these, search stays text-only, semantic controls/auto-tagging are
hidden, and the local disposable-domain list is used.

### Encryption keys (server-only, fail-closed)

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"  # CONTACT_ENCRYPTION_KEY / MESSAGE_ENCRYPTION_KEY
node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"  # CONTACT_IP_SALT
```

`MESSAGE_ENCRYPTION_REQUIRED=true` makes a missing message key an error instead
of a plaintext fallback.

### Mail, push and SEO

`SMTP_*` for transactional mail, `CRON_SECRET` for scheduled endpoints,
`NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` / `NEXT_PUBLIC_BING_SITE_VERIFICATION`
for search console verification, `PUBLIC_URL` as an asset-URL override.

## Project structure

```
src/
  app/            Routes and pages; api/ holds 144 route handlers
  components/     Shared UI (navbar, footer, modals, premium widgets)
  lib/            Domain logic: auth, upload, content-access, sitemaps,
                  statistics, rate limiting, encryption, payments
  models/         Mongoose schemas (Post, User, Comment, Tag, Pool, Message…)
  hooks/ context/ Client state, theme and settings
  scripts/        Maintenance, backfills, migrations
tests/            Vitest suites (61 files, 1009 tests)
```

## API

Plain JSON over HTTPS at `https://f0ck.org/api`. The full reference is served
at [f0ck.org/api/docs](https://f0ck.org/api/docs) (HTML, readable without an
account), the interactive tester at
[f0ck.org/f0ck/api](https://f0ck.org/f0ck/api), and `GET /api` returns the same
endpoint inventory as JSON.

### Authentication

| Credential | Use |
|---|---|
| Session cookie | Browser requests. NextAuth sets it; every session-scoped route reads it automatically. |
| API key | `X-API-Key: f0ck_…` for scripts. Create keys in Settings → Premium (a premium account is required). Scope `read` can only read; scope `full` can also write and upload. |
| Staff session | `/api/moderation/*` and `/api/admin/*` additionally require the `moderator` or `admin` role. |

Anonymous callers need no credential: they can read every `safe` and
`sketchy` post and write `safe` content. `unsafe` content always requires a
session or an API key, and `sketchy` writes accept either a session/key or the
`f0ck_age_ok=1` cookie set by the 18+ banner.

### Endpoints

| Area | Endpoints |
|---|---|
| Posts | `GET/POST /api/posts`, `GET/PATCH /api/posts/[id]`, `…/related`, `POST …/vote`, `POST/DELETE …/like`, `…/dislike`, `…/favorite` |
| Comments | `GET/POST /api/comments`, `PATCH/DELETE /api/comments/[id]` |
| Tags | `GET /api/tags`, `GET /api/tags/[id]`, `GET /api/tags/details`, `GET /api/tags/suggest`, `GET /api/tags/validate` |
| Users | `GET /api/users`, `GET /api/users/[username]`, `…/activity`, `GET /api/users/search`, `GET/POST/DELETE …/follow` |
| Search | `GET /api/search?q=&type=image\|gif\|video&rating=&tag=&sort=` — semantic when Qdrant is configured |
| Reactions | `GET/POST /api/reactions` |
| Uploads | `POST /api/upload`, `POST /api/upload/chunk`, `POST /api/upload/assemble-chunks` |
| Auth | `POST /api/auth/register`, `…/forgot-password`, `…/reset-password`, `/api/auth/[...nextauth]` |
| Account | `GET/PUT /api/user`, `/api/user/avatar`, `/api/user/profile-header`, `/api/user/profile-theme`, `/api/user/premium`, `/api/user/api-keys` |
| Stats | `GET /api/stats`, `/api/public/status`, `/api/stats/follows`, `/api/featured`, `/api/site-config` |
| Pools | `GET/POST /api/pools`, `GET/PUT/POST/DELETE /api/pools/[id]` |
| Versioned aliases | `GET/POST /api/v1/posts`, `GET /api/v1/tags`, `GET /api/v1/users` |
| Blog / feeds | `GET/POST /api/blog`, `GET/PUT/DELETE /api/blog/[slug]`, `GET /api/blog/rss` |
| Contact | `POST /api/contact`, `GET /api/contact/[ticketNumber]`, `POST …/reply` |
| Moderation | `GET /api/moderation/public-activity`; `/api/moderation/*` and `/api/admin/*` are staff-only |

`/api/feed` exists for the web client but is internal — external consumers
should use `/api/posts`. Debug and cron routes are not part of the public API.

### Uploads

`POST /api/upload` takes `multipart/form-data`: one or more `file` parts, **or**
an `imageUrl` / `url` part to import a remote image (SSRF-guarded, redirects
capped and re-validated). Every upload needs a `tags` JSON array (3–30 tags).

- GIFs: 10 MB free, 50 MB with Premium.
- All other files: the 100 MB ceiling.
- Video: free uploads are transcoded to 720p; Premium keeps the original
  resolution.
- URL imports follow the same tier limits as direct uploads.
- Profile banners (JPG/PNG/WebP/animated GIF up to 5 MB, with overlay, blur and
  focus controls) and animated GIF avatars are free for every account; Premium
  also unlocks auto-tagging, private pools, API keys and 5 MB static avatars.

Rate limits are per IP (or per identity) with a `429` response. The enforced
values are listed in the [API reference](https://f0ck.org/api/docs#rate-limits).

## Security

Hardened by default: server-side captcha, JWT revalidation against the
database, Stripe webhook signature + price verification, upload path
containment, SSRF protection with pinned DNS, per-session upload quotas,
encrypted DMs and contact tickets, restricted attachments served only to
conversation participants, redacted moderation logs, rate limits keyed on the
real client IP.

See [SECURITY.md](./SECURITY.md) for the disclosure policy.

## Testing

```bash
npm test              # vitest run - 1009 tests
npm run lint          # eslint
npm run secret-scan   # scan staged files for secrets
```

## Changelog

Every release is documented in [CHANGELOG.md](./CHANGELOG.md).

## Contributing

This repository is a source-available release mirror. The source is published
for transparency and reference only; pull requests and forks are not accepted.
See [LICENSE](./LICENSE).

## License

PolyForm Strict License 1.0.0 - the source is available, but copying,
modifying and distributing the software are not permitted. See
[LICENSE](./LICENSE).

---

<p align="center">
  <a href="https://f0ck.org">f0ck.org</a> &middot;
  <a href="https://github.com/ninjazan420/f0ckorg">GitHub</a>
</p>
