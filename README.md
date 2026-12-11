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
  <img src="https://img.shields.io/badge/version-6.3.1-blue?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/node-%3E%3D22.23.4-brightgreen?style=flat-square" alt="Node.js" />
  <img src="https://img.shields.io/badge/license-PolyForm%20Strict-blue?style=flat-square" alt="License" />
  <img src="https://img.shields.io/badge/next.js-16-black?style=flat-square" alt="Next.js" />
  <img src="https://img.shields.io/badge/react-19-61dafb?style=flat-square" alt="React" />
  <img src="https://img.shields.io/badge/tailwind-4-06b6d4?style=flat-square" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/mongodb-7-47a248?style=flat-square" alt="MongoDB" />
  <img src="https://img.shields.io/badge/tests-612%20passing-brightgreen?style=flat-square" alt="Tests" />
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
| Testing | Vitest 5.1 |
| State | Zustand |

## Features

**Content**
- Images, GIFs and videos, with chunked resumable uploads for large files
- Content ratings `safe` / `sketchy` / `unsafe` — `sketchy` is public, `unsafe` requires a session or an API key, enforced by the API, not the UI
- Tags with aliases, implications and follow support, pools (curated sets), favourites, likes
- Related posts on every post page, a `source` link and a gallery lightbox with keyboard/swipe navigation
- RSS feeds for posts, tags, users and comments
  
**Community**
- Threaded comments with mentions, emoji/GIF picker and moderation states
- Direct messages with attachments, encrypted at rest (AES-256-GCM)
- Contact tickets instead of a published mailbox
- Optional profiles with follow system, activity and statistics
- Moderation with temporary bans, reasons, forced logout, per-user history and a role hierarchy
- Personal tag blacklist (synced to the account, works without one)

**Premium**
- Card payments via Stripe, or Monero on-chain with a live rate and QR preview that is public — only the payment ticket needs an account
- Custom nickname styles and effects, avatar frames, a profile header image with overlay/blur/focus controls, ad-free browsing, larger uploads

**Operations**
- 129 API routes, documented with a live tester at `/f0ck/api`
- Sitemaps per content type, image sitemap entries, JSON-LD, canonicals
- Public moderation log, moderation dashboard, structured stats endpoints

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
  app/            Routes and pages; api/ holds 129 route handlers
  components/     Shared UI (navbar, footer, modals, premium widgets)
  lib/            Domain logic: auth, upload, content-access, sitemaps,
                  statistics, rate limiting, encryption, payments
  models/         Mongoose schemas (Post, User, Comment, Tag, Pool, Message…)
  hooks/ context/ Client state, theme and settings
  scripts/        Maintenance, backfills, migrations
tests/            Vitest suites (40 files, 612 tests)
```

## API

The API is public and documented with a live tester at
[f0ck.org/f0ck/api](https://f0ck.org/f0ck/api). Authentication is a session
cookie or an `X-API-Key` header.

| Area | Example endpoints |
|---|---|
| Posts | `GET /api/posts`, `GET /api/posts/[id]`, `POST /api/posts/[id]/favorite` |
| Feed | `GET /api/feed`, `GET /api/feed/[id]` |
| Uploads | `POST /api/upload`, `POST /api/upload/chunk`, `POST /api/upload/assemble-chunks` |
| Comments | `GET/POST /api/comments` |
| Tags | `GET /api/tags`, `GET /api/tags?stats=true`, `GET /api/tags/details` |
| Users | `GET /api/users`, `GET /api/user/stats` |
| Pools / Messages | `/api/pools`, `/api/conversations` |
| Moderation | `/api/moderation/*`, `/api/admin/*` |
| Feeds / SEO | `/sitemap.xml`, `/api/blog/rss` |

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
npm test              # vitest run - 612 tests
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
