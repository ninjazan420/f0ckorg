<h1 align="center">Changelog</h1>

<p align="center">
  <img src="https://img.shields.io/badge/keep-a--changelog-blue" alt="Keep a Changelog" />
  <img src="https://img.shields.io/badge/semantic--versioning-green" alt="Semantic Versioning" />
  <img src="https://img.shields.io/badge/current-7.1.3-blue" alt="Current Version" />
</p>

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [7.1.3] - 2027-01-02

### Changed

- **Profile banners are free for every account.** Any signed-in user can
  upload a JPG, PNG, WebP or animated GIF banner (up to 5 MB) with overlay,
  opacity, blur, focus position and the public visibility toggle. Banners
  still respect `privacySettings.showProfileHeader` and private profiles, and
  staff can remove them through profile moderation.
- **Animated GIF avatars are free too.** Every account can upload an animated
  GIF avatar up to 5 MB (static images stay at 2 MB; Premium raises static
  avatars to 5 MB). GIFs keep their animation, get a static poster for reduced
  motion, and staff removal also deletes that poster.
- **Premium keeps its styling extras.** Nickname colours/effects and fonts,
  the twelve avatar frames, automatic tags, bigger uploads, private pools,
  tag categories, API keys, no ads and the rest stay Premium-only.
- **Clearer product copy.** Help, premium, README and the LLM/SEO files now
  document free profile banners and GIF avatars; the premium comparison table
  and FAQ no longer list banners as Premium.

### Fixed

- **Profile API returns the stored profile theme** so banners render
  consistently after client-side navigation and in direct API responses, while
  remaining hidden for restricted private profiles.

## [7.1.2] - 2026-12-28

### Fixed

- **Fresh uploads play reliably behind Cloudflare.** Files uploaded after
  `next start` snapshotted `public/` fell through to a legacy handler that sent
  them as chunked `application/octet-stream` without ranges; Cloudflare then
  answered range requests with a full `200`, so iOS/Safari and slow connections
  timed out. Uploads now go through a Node API handler (`/api/uploads/[...path]`)
  with correct MIME types, `Content-Length`, `206` byte ranges, `HEAD`, `ETag`,
  `Last-Modified`, path/symlink containment and the existing private-message
  block; the stale cached response for post 1898 was purged.
- **Video navigation reloads the new post.** `VideoPlayer` reused the same
  `<video>` element when navigating between video posts and only updated its
  `<source>`, leaving the previous source/error state behind. It now calls
  `load()` on source changes, resets timers/errors and listens to
  metadata/data/canplay so adjacent navigation (`1898 <-> 1897`, `1897 -> 1898`
  and the lightbox chain) works.
- **Post pages server-render their real content.** Removed the route-level
  `loading.tsx` streaming skeleton so crawlers and slow clients get the actual
  post, video/image, heading and metadata in the initial HTML.

### Changed

- **Video SEO.** Safe video posts now emit `<video:video>` entries in
  `sitemap_uploads.xml` (thumbnail, title, description, content location,
  duration once known, publication date), and `VideoObject` JSON-LD includes a
  real `duration` when stored. The upload pipeline persists `meta.duration` and
  existing videos are backfilled.
- **Visible post headings.** Every post page now renders an `<h1>` derived from
  the same cleaned title used by metadata (avoiding filename-only titles) and
  uses tag-rich descriptions for JSON-LD.
- **Thin tag archives no longer waste crawl budget.** Only tags with at least
  three safe posts are indexable and submitted in `sitemap_tags.xml`; smaller
  or zero-safe tags stay browsable but `noindex, follow`. Tag chips now link to
  canonical `/tag/<name>` pages, and `/posts?tag=<single>` permanently redirects
  there.
- **Filter/query URLs are consolidated.** `/posts`, `/comments`, `/users`,
  `/tags` and `/pools` filter views get `noindex, follow` with canonical base
  URLs; legacy `/post/...?contentRating=...` / `?rating=...` URLs redirect
  permanently to the clean post URL. RSS feeds send `X-Robots-Tag: noindex,
  follow`; utility pages were removed from the static sitemap.

## [7.1.1] - 2026-12-23

### Security

- **Staff gates re-check the database.** Every `/api/moderation/**`,
  `/api/admin/**` and staff-only route (including `withModeratorAuth`, tag
  administration, contact tickets and staff post controls) now verifies the
  current role and ban state from MongoDB instead of trusting the role claim in
  the session JWT. Demotions and bans take effect immediately for already-open
  sessions. Role changes bump `moderation.sessionVersion` and invalidate
  existing sessions; the enforced session lifetime (8 h default, 30 days with
  "stay logged in") now matches the advertised session expiry.
- **Login lockout hardened.** Failed logins are counted per trusted client IP
  (`cf-connecting-ip`, last `X-Forwarded-For` hop or `x-real-ip` - never the
  client-supplied first XFF entry) and additionally per account independent of
  IP, so rotating headers cannot bypass the lockout. Successful logins clear
  the counters; the same trusted-IP helper is used by the other API rate
  limiters and contact rate limits.
- **CSRF protection for cookie-authenticated API mutations.** All non-GET
  `/api/*` requests carrying a NextAuth session cookie must present a matching
  `Origin` (or `Referer`), compared by parsed origin; foreign or missing
  origins fail closed with 403. Requests authenticated with `X-API-Key` and
  NextAuth's own `/api/auth/*` endpoints are exempt.
- **Chunk-upload IDOR closed.** Upload sessions are bound to their owner on
  chunk writes, status reads and assembly; foreign or mismatched `fileId`s
  answer 404. Assembly validates the declared total size, chunk count and
  per-chunk byte accounting before processing, and chunk/status/assembly
  endpoints are rate-limited per user and trusted IP.
- **Logout and password changes revoke existing sessions.** Sign-out, password
  changes and password resets bump `moderation.sessionVersion`, which is
  checked on every session read - copied or stale session tokens stop working
  immediately.
- **Open redirect via `callbackUrl` fixed.** Redirect targets are parsed and
  compared by canonical origin (userinfo tricks, protocol-relative and
  cross-origin URLs are rejected) instead of the old `startsWith(baseUrl)`
  prefix check.
- **Auth cookie hardening.** Production always sets `Secure` and the
  `__Secure-` / `__Host-` cookie prefixes regardless of a misconfigured
  `NEXTAUTH_URL`; the `callback-url` cookie is now `HttpOnly`.
- **No internal origin in redirects.** OAuth account-link routes, proxy
  redirects and the thumbnail redirect build absolute URLs from the configured
  public origin instead of `request.url`, so `Location` never leaks
  `http://localhost:3000`.

## [7.1.0] - 2026-12-13

### Added

- **Semantic related posts.** "Related" now ranks by CLIP similarity
  (`mode: "semantic"`) and falls back to the tag score when the sidecar is
  unavailable.
- **Real pool counters.** `newItemsToday` / `newItemsThisWeek` count when posts
  were added to the pool (stamped going forward, legacy pools fall back to the
  post's creation date).
- **Follow feed.** `/posts?following=1` shows posts from followed users and
  tags, with a "since your last visit" lower bound.
- **Profile visitors.** The last eight signed-in visitors are shown on the
  profile (avatar, nickname style, premium badge). Visits are stored
  permanently, shown only if the owner allows it, and Premium users can browse
  invisibly. Settings live under Privacy on the account page.
- **Premium points.** Uploads, comments, likes and favorites slowly earn points
  (dislikes never do, daily caps apply). 250 points buy one Premium day —
  redeem 1, 7 or 30 days from the account page. Rules are documented in the
  Premium FAQ and the balance lives in the account.

### Fixed

- Comment bans now also block editing comments, banned accounts are refused at
  upload, and the restrictions endpoint is rate-limited. Every moderation action
  (nickname change, banner/avatar removal, suspensions) writes a sanitized
  previous/new state to the mod log.
- The account page shows active upload/comment restrictions with their end date
  instead of only failing at the next attempt.
- [`/llms.txt`](https://f0ck.org/llms.txt) (plus `/llm.txt` and
  `/llms-full.txt`) describes the site, its content policy and key pages for
  AI/search crawlers; robots rules now explicitly allow the major AI crawlers
  on public content.

---

## [7.0.0] - 2026-12-12

**Out of beta.** The 7.0.0 line closes the migration era: everything from the
old boards is imported, the 5.x/6.x rebuilds are done, and the beta label is
gone. This release is the first one that ships features on top of a stable
base instead of chasing parity.

### Added

- **Time-limited moderation pipelines.** Staff can suspend uploads or comment
  writing for 1/7/30 days or permanently, change a nickname, and remove a
  profile banner or avatar from the user's profile. Every action needs a reason,
  respects the moderator/admin hierarchy and is written to the mod log with its
  expiry. Uploads and comment creation enforce the bans server-side
  (`UPLOAD_SUSPENDED` / `COMMENT_BANNED` with the end date).
- **Public API reference.** `/api/docs` renders 81 endpoints in 16 groups from
  one data structure (auth, content-rating and rate-limit notes, curl examples),
  and `GET /api` returns the same inventory with the current version.
- **Shuffle mode.** A dice toggle in the `/posts` filter bar randomises the
  grid; page 1..N stay part of the same shuffled order while it is active, and
  the same button restores the normal view. The post pager (top arrows and
  lightbox) follows the same mode, so browsing can stay random end to end.
- **Comment permalinks.** Every comment has a stable link now, site-wide
  (post pages, notifications, profile activity, `/comments`).
- **Dynamic Open Graph images per post** and proper video metadata, so links
  shared on Discord/Telegram/X show the actual post (and inline video where
  the platform supports it).
- **Web Share Target.** Install f0ck.org as a PWA and share an image/video
  from the phone's share sheet straight into the upload flow.
- **Duplicate detection.** Uploads are perceptually hashed; near-duplicates
  are flagged with a link to the original before the upload is confirmed.
- **Tag wiki and landing pages.** Tags can carry a description; tag pages get
  a proper landing layout with best posts, aliases and related tags.
- **Anonymous reactions.** Posts and comments can be reacted to without an
  account, rate-limited and without creating a profile.
- **Premium subscription center.** Real plan, price, start, renewal/expiry and
  provider in the premium tab and the account profile; live cancellation for
  Stripe (until period end) with a clear Monero expiry note, plus a merged
  payment history (Stripe invoices + Monero tickets, correct units).
- **Search.** Full-text search with media-type (image/GIF/video), rating, tag,
  date and sort filters, plus a modernised filter bar. When a CLIP service is
  configured, search becomes semantic (search by what is in the image) and
  premium users get automatic tag suggestions for a post.
- **Moderation suite.** Image-hash blocklist for known spam, a spam score on
  upload, and a report queue with age/SLA numbers. Registration rejects
  disposable e-mail domains.
- **7.0.0 winter skin.** Balloons, a 7.0.0 arc around the logo, confetti on
  the logo and a `7.0.0 UPDATE` badge, running Dec 12–31; the Advent skin
  keeps priority during its weekends.

### Security

- **Crawlers no longer get the 18+ gate.** Google renders the page as an
  anonymous visitor, hit the full-screen "Age Verification Required" modal and
  classified `/user/<name>` and many `/tag/<name>` URLs as **soft 404** (status
  200, no visible content). The gate is skipped for crawler/automation user
  agents; the page content is identical for them, so this is not cloaking.
  Tag pages a visitor cannot read a single post from now return a real 404.
- **Profile endpoint no longer leaks billing data.** `GET /api/users/<name>`
  returned the raw `premium` subdocument (`customerId`, `subscriptionId`,
  invoices) for every profile; it now returns the effective boolean only.
- **Broken lockfile entry repaired (semver 7.0.0 → 6.3.2).** A version-bump
  pass rewrote the `version` field of three `package-lock.json` entries
  (`semver`, `chai`, `tinybench`) to the app version while their `resolved`
  tarball and integrity hash still pointed at the real packages. Dependabot and
  `npm audit` then reported **GHSA-c2qf-rxjj-qqgw** (high, ReDoS) for a semver
  version that was never installed. The entries now match their tarballs,
  `npm audit` reports 0 vulnerabilities, and `tests/lockfile-integrity.test.ts`
  fails if any lock entry disagrees with its tarball again.

### Changed

- **Content filters apply everywhere.** Post-page arrows and A/D only offer
  neighbours inside the visitor's rating selection, pool tiles and related posts
  follow the same hide/blur rule, and an empty feed now explains itself: the
  filter card links to the content settings (and to registration when the
  visitor is anonymous and only enabled a rating that needs an account).
- **The restricted-media cover is readable.** On the post page and in the
  lightbox it now shows the reason, a `Show post` button, a `Content settings`
  link (or `Sign in to change` when logged out) and a registration hint.
- **Premium page and API rebuilt.** Gradient benefit cards, an animated hero,
  a real feature list (auto-tags, banner incl. GIF, uploads, pools, tag
  categories, messages, API keys, no ads) and a side-by-side comparison.
  `GET /api/user/premium` reports plan, provider, start/end, `daysLeft`,
  `cancelAtPeriodEnd` and the feature set without billing identifiers.
- **Semantic search actually answers with vectors.** The hydration step
  re-applied the literal text filter to the vector hits, which dropped every
  purely semantic match, so search always fell back to `text`. Vector hits are
  now hydrated by id and ranked by `score`. The archive is fully embedded
  (1,859/1,859 posts, 768-dim CLIP, `f0ck_posts`), so "search by what is in the
  picture" works on old and new posts alike.
- **Reactions live on comments only.** The duplicate reaction row under Post
  Actions is gone (likes and favorites already cover the post itself). Comment
  rows use minimalist icons and only show a count once someone reacted.
- **Tag pages are tighter.** Moderator tools collapse behind a toggle, "Top
  posts" is three compact cards instead of full tiles, the hero actions stay on
  one line, and the tag's posts sit grouped in one card with a heading and
  count.
- **Auto-tagging is visible to everyone.** The upload page shows a prominent
  premium card: premium/staff get the switch, free users get an "Unlock" link to
  `/premium`. The upload limits note that auto-tagging fills 7-8 tags and skips
  the 3-tag minimum.
- **Profile banners everywhere a profile is shown.** The premium header now also
  renders on `/users` cards and behind the uploader box on `/post/<id>`: the
  identity text and join date sit on the banner, the stats stay on the plain
  card below the divider. Banners accept animated GIFs (still premium, 5 MB cap,
  animation preserved), and a new "Show banner on public pages" privacy toggle
  in the Profile header section hides it from those compact surfaces.

### Fixed

- **URL uploads work again.** The downloader pinned the first DNS answer, which
  is an IPv6 address on this host (no IPv6 route) and Node 20+ calls the custom
  lookup with `all: true`; both made every import fail with `502 Download
  failed`. It now prefers IPv4, answers the `all` form and disables
  `autoSelectFamily`. URL imports are Premium and say so before the upload
  starts (server: `403 PREMIUM_REQUIRED`).
- **Video uploads get a thumbnail.** ffmpeg now seeks before `-i` and retries
  1 s → 0.5 s → 0, rejecting zero-byte frames, so short clips produce a real
  thumbnail instead of a black tile; the upload list shows the first video frame
  (the old preview pointed at a placeholder image that does not exist).
- **Stale pages from the service worker.** `/sw.js` cached API responses and
  whole HTML documents and replayed them on any network error, so a profile
  could show an older build - or "User not found" - until a hard reload. Only
  static assets are cached now (`f0ck-v4`, old caches purged on activate); HTML
  and API always come from the network, with `/offline` as the only fallback.
- **A failed profile refresh no longer says "User not found".** Only a real 404
  sets that state; 5xx/429/network errors retry twice and otherwise keep the
  server-rendered profile. The server page rethrows database errors instead of
  rendering a 404, so a hiccup cannot drop a real profile from the index.
- Lightbox navigation now respects the content-rating filter and the
  `blurNsfw` setting; filtered-out neighbours are no longer rendered sharp.
- Related posts honour the same blur/hide rules as the posts grid.
- Inline post media is blurred for restricted ratings until revealed.
- Premium expiry is enforced consistently for upload tiers, avatar perks and
  ads (no more perks after `endDate`).
- Settings and profile routes that saved values without applying them now do
  what they say.
- hCaptcha's widget logo was blocked by the CSP (`connect-src`); the widget
  subdomain is allowed now, so the console is clean again.

---

## [6.3.2] - 2026-12-11

### Security

- **URL attribute hardening.** `safeUrl()` now also percent-encodes the HTML
  attribute metacharacters (`<`, `>`, `"`, `'`) in every accepted link or
  media source. That closes the remaining `js/xss-through-dom` findings on the
  comment links and the shared GIF renderer; the values were already restricted
  to `http(s)` or same-origin paths, this makes the attribute sink explicit.

### Fixed

- **CI could not start.** The repository required SHA-pinned Actions, but the
  workflow uses the standard `actions/checkout@v4` / `actions/setup-node@v4`
  tags, so every run failed at startup. The requirement is off again and CI
  runs normally.

---

## [6.3.1] - 2026-12-11

### Security

CodeQL (now enabled on the public mirror) reported 14 findings. Fixed in code:

- **Open redirect / XSS sink after login.** The `callbackUrl` is now parsed as a URL relative to the current origin and only accepted when the origin matches — absolute, protocol-relative and `javascript:` targets fall back to `/`.
- **User-supplied links and media sources** in comments, mentions and GIF/image components pass through a strict `safeUrl()` guard: only `http(s)` and same-origin absolute paths survive, everything else renders as plain text or the existing "unavailable" state.
- **Double-unescaping in profile activity excerpts.** HTML entities are decoded in a single pass, so `&amp;lt;` can no longer become a real `<`.
- **Incomplete HTML stripping in the e-mail text part.** Tags are removed until the string stops changing.
- **Biased ticket suffix.** `F0CK-…` references now use `crypto.randomInt()` (rejection sampling) instead of `randomBytes % 32`.
- **Polynomial ReDoS in registration and password reset.** Both routes use the linear, length-capped `isValidEmail()` validator instead of the local `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` regexes.
- **Giphy detection** compares the parsed hostname (`giphy.com` or `*.giphy.com`) instead of a substring match.

The two remaining alerts on `monero-wallet-rpc` digest authentication are left as documented dismissals: HTTP Digest as required by RFC 2617 and implemented by monero-wallet-rpc only offers MD5/MD5-sess, and no password is stored with it.

---

## [6.3.0] - 2026-12-11

Dependency refresh. No feature or layout changes.

### Security

- **`cross-spawn` 7.0.6 → 7.1.2** (critical + two high Dependabot alerts) via an override.
- **`ws` 8.21.3 → 8.23.2** (high alert) via an override for the `socket.io-client` tree.
- **`minimatch` 11.0.9 → 11.0.12** (low alert); the scoped override only touches the 11.x line, the eslint plugins keep their 3.x copy.
- Removed the deprecated stub packages `@types/bcryptjs` and `@types/socket.io-client`; both libraries ship their own types now.
- `npm audit` reports **0 vulnerabilities**.

### Changed (latest versions)

- Next.js 16.4.6 → 16.5.1, eslint-config-next 16.5.1, eslint 10.17.0, typescript-eslint 8.75.0, globals 17.15.0.
- Mongoose 9.7.1 → 9.13.4, MongoDB driver 7.3.0 → 7.10.0.
- Stripe SDK 23.0.0 → 23.3.0, `@stripe/stripe-js` 7.9.0 → 10.5.0, `@stripe/react-stripe-js` 3.10.0 → 8.0.0.
- `react-dropzone` 15.0.0 → 20.2.1, `web-push` 3.6.7 → 4.0.0, `vitest` 4.1.12 → 5.1.2.
- `lucide-react` 1.90.0, `isomorphic-dompurify` 4.10.0, `zustand` 5.1.0, `tailwind-merge` 3.7.3, `styled-components` 6.7.0, `sharp` 0.35.6, `@types/node` 26.6.12 and the remaining patch/minor updates.

### Fixed (breaking changes)

- **`undici` realigned with jsdom.** `isomorphic-dompurify` 4.10 pulls jsdom 31, which needs `undici` ^8.14.1 (its `interceptors.decompress`); the old lock/override pinned 6.x and the DOM-based tests crashed with `undiciInterceptors.decompress is not a function`. The override now matches jsdom.
- TypeScript stays on **6.0.3**: `typescript-eslint` 8.75 does not support TypeScript 7 yet (peer range `<6.1.0`), so 7.0.2 would break the lint/type pipeline.

---

## [6.2.5] - 2026-12-08

### Fixed

- **The sponsored tile in the `/posts` grid now replaces a post instead of adding one.** 6.2.4 spliced the ad on top of the full page, so the grid rendered 29 tiles instead of 28 and broke the layout. Page 1 now fetches one normal post less and mixes the ad into those slots, exactly like `/api/feed` already did.
- **The sponsored tile is labelled `AD` instead of a content rating.** The server-rendered grid only knew the rating badge, so the ad showed up as `SAFE`. It now renders the same `AD` badge as the client grid and links through the rotating token URL.
- **Related posts in the post sidebar show their rating badge.** The compact sidebar variant had no badge at all; every card now carries the correct `SAFE` / `SKETCHY` / `UNSAFE` label, like the full-width variant already did.

---

## [6.2.4] - 2026-12-08

### Fixed

- **The sponsored post was missing from page 1 of `/posts`.** The API mixes one ad into the first page, but the server-rendered grid explicitly excluded `isAd` posts, so the ad only appeared from page 2 on. The server list now fetches the ad for page 1 and inserts it at a random position after the first two tiles, exactly like the API does, linking through the rotating token URL (the numeric id never appears in the link).

---

## [6.2.3] - 2026-12-07

One content filter for the whole site. No database migration required.

### Changed

- **The rating filter is now a single, site-wide setting.** Posts, pools, comments, profiles, tag pages, related posts, the lightbox and the statistics thumbnails all read and write the same preference, and changing it in one place changes it everywhere - including in other open tabs. Previously three separate stores existed (`postFilterContentRating`, `poolFilterRating` and a `contentRating` string on the profile) and they could disagree; the old values are migrated automatically.
- **Pools and posts share their filter** in both directions, as requested.
- **Hidden ratings are hidden, restricted ratings are blurred.** A rating that is switched off disappears from the lists; a rating that is on but rated `sketchy`/`unsafe` is shown blurred while "blur NSFW" is enabled. Safe content is never blurred. Moderators and admins see everything unblurred so they can moderate.

### Fixed

- Comments on filtered-out ratings leaked through on every surface; they are now filtered with the same rule, with an honest empty state when everything is hidden.
- Profile, tag and lightbox views ignored the rating preference entirely.

---

## [6.2.2] - 2026-12-07

Bug-fix release for the 6.2.x features. No database migration required.

### Fixed

- **Post links used the Mongo `_id` again.** `/api/users/[username]/activity` returned `post.id = _id` (the numeric id only lived in `numericId`), so profile and "recent comments" links produced 24-character URLs and the `#comment-…` jump stopped working. Every activity branch now returns the canonical numeric id, and the `_id` fallback in the comment card is gone.
- **Lightbox navigation stopped after one hop.** Neighbour ids were stored globally and cleared after the first move. They are now kept per post and refreshed via the new `GET /api/posts/[id]/navigation`, so repeated next/previous keeps working; scrolling no longer navigates, and only arrows/keys/swipe-free controls move.
- **Prev/next could point at `unsafe` posts** because the adjacent-post filter used `["safe","sketchy","nsfw"]` (not a real rating) and was empty without a query param. It now uses the readable-rating policy, so an anonymous visitor never gets a sign-in gate as "next".
- **Ad links could be blocked by URL matching.** They were `/post/ad-<token>`; they are now `/post/<opaque-token>` with no `ad` marker anywhere in the path (alphabet excludes the letters a and d). Old `ad-…` links keep resolving.
- **Admins could not edit existing comments**, including the anonymous ad comment, so a stale ad link could only be fixed by posting a new comment. Staff can now edit any comment; normal users still only their own.

### Changed

- **Related posts and reverse image search swapped places** in the post sidebar: related posts now sit directly under the moderation box, above reverse image search.
- **The blog subscribe form is gone.** The blog pages only show a compact RSS link; the backend route stays available.
- **Profile uploads are labelled "Recent posts".**

---

## [6.2.1] - 2026-12-06

Corrections to 6.2.0 after the first live review. No database migration required.

### Fixed

- **Tag pages for names with umlauts returned 404.** Next passes non-ASCII path segments still percent-encoded (`fuchsm%C3%A4dchenfreitag`), while the lookup compared the decoded name. `decodeTagSegment()` is now applied in the tag page and its RSS feed, so `/tag/fuchsmädchenfreitag` resolves again (verified: 200).
- **Related posts were in the wrong place.** They moved from below the post into the right sidebar, after the post actions and the reverse image search, as a compact thumbnail box.
- **Recent Activity on profiles was an unlabelled pile of thumbnails.** Each entry is now a card with an action label, the linked post title, a plain-text comment excerpt, a relative timestamp, grouped by day on a timeline.
- **The help centre had oversized empty blocks.** Rebuilt with a search, a table of contents, accordion answers and deep links; every existing answer is kept.
- **The "Most followed" block dominated `/users`.** Removed (the follower counts on the cards stay, the API stays).

### Added

- **Lightbox arrows** for the previous/next post, which load the neighbour inside the open lightbox.
- **Hide-tag button** on tag pages, backed by the personal tag blacklist, and the blacklist filters the tag grid too.
- **Blog subscription UI** on the blog list and post pages: e-mail subscribe, one-click account subscribe/unsubscribe, and an RSS link.
- **Tag search at the top** of `/tags`, with the statistics collapsed below it on mobile.

---

## [6.2.0] - 2026-12-06

Feature release. No database migration required.

### Added

- **Tag aliases and implications.** A tag can list alternate spellings that resolve to it and tags it implies. `/tag/<alias>` permanently redirects to the canonical tag, the sitemap only lists canonical tags, and staff can edit the relations from the tag page (every change is written to the moderation log). `src/scripts/merge-tag-aliases.js` merges existing duplicates as a dry run by default.
- **Personal tag blacklist.** Hide posts and comments carrying tags you do not want to see. Synced to the account and mirrored to the device, so it also works without signing in; managed under Settings → Content filters.
- **Related posts.** Every post page links to up to six posts that share its tags, in the same card style as the post grid.
- **Lightbox gallery navigation.** Prev/next between posts with the arrow keys, A/D or W/S, swipe on touch devices, click-to-zoom, a counter and neighbour preloading. Documented in the help centre.
- **Source field on posts.** The origin URL is stored, editable by the author or staff, and shown on the post page.
- **RSS feeds** for `/posts`, every `/tag/<name>`, every `/user/<username>` and `/comments`, matching the blog feed, and advertised via `<link rel="alternate">`.
- **Blog subscriptions.** Users can subscribe to new blog posts (account, e-mail or push) via `/api/blog/subscribe`, and publishing a post notifies subscribers.
- **Follower statistics.** Followers/following on every user card, a "Most followed" leaderboard on `/users`, and a public `/api/stats/follows` endpoint.
- **More moderation tools.** Temporary bans with a duration and reason, a ban notice after expiry, forced logout, warnings, nickname changes, e-mail removal, password reset requests and a per-user moderation history.
- **Premium profile header.** Premium members upload a header image (JPG/PNG/WebP, max 5 MB, re-encoded and stripped of metadata) and tune overlay, opacity, blur and focus with a live preview. New avatar frames and nickname effects included.

### Changed

- **Content access.** `sketchy` is publicly readable; only `unsafe` requires an account or API key. The 18+ dialog stays as an age gate, and writing to restricted content still requires a verified session.
- **Upload limits are tier-aware and consistent.** The URL import no longer rejects files the tier allows (a 26 MB GIF previously failed at a hard 25 MB cap). Animated GIFs are no longer re-encoded, so their animation is preserved, and oversized files get a 413 that names the real limit.
- **Ad URLs rotate.** They are now encrypted per render, so ad blockers can no longer pin a single URL; every previously issued link keeps working.
- **Premium page** presents the benefits as a card grid with a comparison strip, and no longer prints the Monero receive address publicly (it appears in the payment ticket only).

### Fixed

- **Browser push notifications never worked.** Real subscriptions were rejected with 400 because the code expected an 88-character `p256dh` key while browsers send 87. Two service workers also fought over scope `/`. Both fixed, with an iOS hint when the PWA is not installed.
- **Premium entitlement bugs:** a banned account could be treated as premium, `/api/user/premium` ignored the expiry date, an `incomplete_expired` subscription kept access, and the success page claimed activation after a timer without checking anything (it now polls the real state).
- **Monero payment bugs:** a banned user could open a ticket, one transaction hash could credit two tickets, an expired ticket could never be confirmed, and a confirmed period could shorten an existing one.
- **Favourite/unfavourite, pinning and the ESLint setup** were broken (see 6.0.1) and remain covered by tests.

---

## [6.1.0] - 2026-11-30

### Changed

- **Anonymous browsing restored.** The +18 confirmation is now a server-visible cookie (`f0ck_age_ok`), so visitors without an account can see `safe` **and** `sketchy` content site-wide — posts, tags, pools, comments and profiles. `unsafe` still requires an account, the documented API contract (API key for restricted ratings) is unchanged, and sitemaps stay `safe`-only.
- **Premium page rebuilt around the benefits.** The perks are now an eight-card grid (nickname styles, avatar frames, profile header, ad-free, larger uploads, more pools, priority handling, supporter badge) with a short comparison strip, followed by the live preview and the payment blocks. Every claim is taken from the code.
- **Help page rebuilt.** Search over the existing topics, seven topic cards that link to the answers, grouped articles and a contact footer. The oversized empty blocks are gone.

### Added

- **Temporary bans.** Staff can ban for 1 day, 7 days, 30 days, permanently or until a chosen date, with a reason. A banned account cannot sign in until the ban ends and sees the reason and end date at the login prompt.
- **Ban notice.** When a ban expires or is lifted, the next sign-in shows a dismissible notice with reason and period.
- **Force logout.** A staff action invalidates every existing session (JWT version check) instead of waiting for the token to expire.
- **More moderation actions on the profile:** warn, change nickname, delete e-mail address, send a password reset, force logout, plus a per-user moderation history visible to staff.
- **Role hierarchy.** Moderators can only act on regular and premium accounts, admins also on moderators, and nobody can act on an admin or on themselves. The UI hides what the server refuses.
- **Banned-users view** in the moderation dashboard with reason, actor, remaining time and unban.
- **Premium profile header.** Premium members can upload a header image (JPG/PNG/WebP, max 5 MB, re-encoded, metadata stripped) and tune overlay, opacity, blur and focus point in a live preview. It renders only inside the profile info box.
- **New premium effects:** avatar frames `aurora`, `toxic`, `ember`, `frost`, `plasma` and the nickname effects `glow` and `softshimmer`, all backwards compatible.

### Fixed

- **The Monero receive address is no longer printed on the public premium page.** The preview keeps plans, live rate, amount and QR; the address appears only inside the payment ticket of a signed-in user.

---

## [6.0.1] - 2026-11-29

Maintenance and hardening release. No database migration required.

### Security

- **Login captcha verified server-side.** The token is now checked inside the NextAuth `authorize()` callback against hCaptcha (`fail-closed` when `HCAPTCHA_SECRET` is set, no `remoteip`). Previously only the client checked it, so a direct POST to the callback endpoint skipped the captcha entirely.
- **Session revocation works within minutes.** The JWT re-reads role and ban state from the database at most once every 10 minutes instead of only on `trigger === "update"`. A ban or demotion used to stay valid for up to 30 days.
- **Stripe subscription hardening.** A banned account can no longer become premium by paying (payment is recorded, role stays banned, checkout returns 403). Activation requires `payment_status` `paid`/`no_payment_required` and an `active`/`trialing` subscription, and the price ID plus amount must match a configured plan. Processed event IDs and `lastEventAt` make replays and late events idempotent, a delayed `customer.subscription.deleted` can only revoke the subscription it belongs to, and invoices are upserted by invoice id.
- **Upload path traversal fixed.** Client-supplied multipart filenames are no longer used in server paths: random basenames, extension from the detected content type, and `path.relative` containment on every temp, original and thumbnail write.
- **SSRF hardened.** `100.64.0.0/10` (CGNAT/Tailscale), `0.0.0.0/8`, link-local, ULA and IPv4-mapped IPv6 addresses are blocked by byte comparison. DNS is resolved once and pinned to the validated address (no rebinding), redirects are capped at three and re-validated, and URL imports are limited to 25 MB with timeouts.
- **Chunked uploads cannot bypass quotas.** 8 MB per chunk, 100 MB total, 100 chunks, cumulative byte accounting per upload session, real length verification at assembly and an atomic quota reservation with release on failure.
- **DM attachments are private.** `/uploads/messages/*` is refused by the proxy and the only read path is `/api/attachments/messages/<file>`, which requires a session and conversation membership. Pre-existing messages keep working; nothing advertises the public path any more.
- **Content gates enforced server-side.** `/api/feed` and `/api/feed/[id]` no longer serve sketchy/unsafe content anonymously, `/api/comments` forces `approved` for non-moderators and strips restricted media from embeds, `/api/public/status` samples safe posts only, and `/api/tags` applies the profile privacy rules.
- **No billing data in post responses.** Authors are serialised through a public projection: no `customerId`, `subscriptionId`, invoices, email or `lastSeen`, and `isPremium` is a real boolean instead of a truthy subdocument.
- **Moderation logs redacted.** `previousState`/`newState` no longer store password hashes or reset tokens, and the public moderation feed can only narrow its allowlist instead of replacing it (internal actions such as `role_change` were exposed).
- **Avatar and Discord-linking containment.** Stored avatar URLs are resolved inside `public/` only (arbitrary file delete via `..` was possible), and linking validates the Discord ID/username and accepts only https avatars from the Discord/GitHub CDNs.
- **Monero confirmation is admin-only.** Moderators keep read-only listing and rejection. Confirmation requires a matching transaction hash and amount.
- **Rate limiting is no longer spoofable.** Keys use `cf-connecting-ip` or the last `x-forwarded-for` hop instead of client-controlled values, with an LRU cap so the in-memory map cannot be exhausted.
- **Migration scripts contain no credentials.** They read `MONGODB_URI` from the environment or `.env.local` and refuse to run without it.

### Added

- **Image sitemap entries.** `sitemap_uploads.xml` now emits `image:image` with title and caption for safe posts, so Google Images can index post media.
- **Statistics that actually work.** Profile statistics were zeroed for signed-out visitors (`/api/user/stats` answered 401) and the 12-week upload chart was always empty because of an invalid week key. Both are fixed, and the profile now shows a dashboard with upload activity, likes/comments trends, top tags, best day and the most-liked uploads. Tag statistics were rebuilt as well: real tag size distribution, real top tags, no more `unknown` contributors, and live today/week counters on tag pages.
- **The tag overview page** is now a proper dashboard (overview, activity, top tags leaderboard with search and sorting, recently added tags) and ships its tag links in the HTML.
- **The Monero price preview is public again.** The orange block on `/premium` shows the four plans with USD and XMR, the live rate, the QR code and the receive address to everyone - signed out included. Only the payment ticket needs an account.
- **Server-rendered discovery.** The homepage renders a `Latest posts` grid, and `/posts`, `/tag/[name]`, `/users`, `/user/[username]` render real content with headings, images and `/post/` links in the initial HTML. Previously these pages shipped an empty shell.
- **Post pages render their content server-side.** Title, media, tags and uploader are in the HTML. Restricted ratings show a "Sign in to view" gate with `noindex` instead of leaking media.
- **Accessibility.** Dialog semantics, focus trap and focus return for the report and follower modals, labelled icon buttons in the navbar, contrast fixes in the emoji picker and push prompt, and a tab trap in the age gate.

### Changed

- **Dependencies updated.** Next.js 16.4.2 → 16.4.6 (fixes 7 moderate advisories), eslint 10.16, eslint-config-next 16.4.6, typescript-eslint 8.74, mongoose 9.13, mongodb 7.9, sharp 0.35.6, stripe 23.2, nodemailer 10.6, isomorphic-dompurify 4.9, lucide-react 1.83, zustand 5.1, tailwindcss 4.3.5, postcss 8.5.34, next-auth 4.24.15. `npm audit` reports 0 vulnerabilities.
- **Uploaded media is cacheable.** `/uploads/original/*` is immutable for a year; thumbnails and avatars are cached for a day with stale-while-revalidate. The previous `no-store` forced a full round-trip for every image on every view.
- **Sitemaps only list indexable pages.** Only safe posts and tags that actually have posts; sketchy/unsafe posts need a session and are therefore not advertised to crawlers.
- **Page titles no longer repeat the site name.** `Posts | f0ck.org | f0ck.org` became `Posts | f0ck.org` on 15 pages.
- **Premium expires.** Premium access requires `isActive` and a `endDate` that is absent or in the future, so a missed cancellation webhook no longer grants permanent perks.

### Fixed

- **Removing a favourite always failed** because `unfavorite` was missing from the ModLog enum, aborting the transaction.
- **Pin status cleared the wrong post** — an invalid post ID unpinned the current post before the ID was validated.
- **ESLint could not run at all** (missing `@eslint/js` and `globals`, and local worktree copies were linted with foreign configs). Nested worktree directories are now ignored.
- **`/help` had no `<h1>`.**
- **Old DM attachments with absolute URLs** resolve again instead of returning 403 for their owner.

---

## [6.0.0] - 2026-10-31

### Added

- **Migration of the old szurubooru database.** All 1,454 posts, 45 users, 4,100 tags, 498 comments, 114 ratings and 6 favorites from the old PostgreSQL database have been migrated into the new MongoDB system. Old posts start at ID 381, new posts from 1835.
- **User accounts recreated.** 39 new accounts created, 6 existing linked. Passwords: random (with email) or default "ABCD" (without email).
- **Tags deduplicated.** 3,736 new tags created, 364 merged with existing ones.

### Changed

- **Post IDs reassigned.** Old posts received new IDs (381-1834) to avoid conflicts with existing posts.
- **Content ratings migrated.** safe/sketchy/unsafe 1:1 from the old database.

### Fixed

- **Hydration error (React #418).** ThemeContext now initializes consistently with "dark" and syncs from localStorage after hydration.
- **Premium toggle role fallback.** SettingsPremium now uses useSession() as a fallback for role checking.
- **Post ordering.** Posts are now sorted by ID (newest first) instead of createdAt.
- **Comment references.** Migrated comments now correctly reference posts via ObjectId.
- **isPinned null fix.** 1,455 migrated posts had isPinned: null which broke sorting. Now all set to false.
- **GIF loading timeout.** GIFs in comments that fail to load now show an error state instead of a permanent spinner.
- **Upload anonymous.** Logged-in users can now upload anonymously when selecting the anonymous option.
- **Tag counts.** 4,108 tags updated with correct post counts.
- **Footer.** Removed ZNC bouncer link, moved API Docs and Mod View to external services.
- **Homepage.** Version linked to changelog, "Backup migrated" text, removed emoji.
- **Monero price preview.** Restored price preview with QR code in premium tab.
- **Tag categories.** Removed "general" tag category from the type system.
- **Stats expanded.** Tag stats dashboard and user profile stats significantly expanded.

### Changed

- **Post IDs reassigned.** Old posts received new IDs (381-1834) to avoid conflicts with existing posts.
- **Content ratings migrated.** safe/sketchy/unsafe 1:1 from the old database.
- **Dependencies updated.** next, mongoose, stripe, and other packages updated to latest versions.
- **Tag stats expanded.** New KPIs, top tags this week, top contributors, recently added tags.
- **User profile stats expanded.** Dislikes tile, top tags, 12-week activity chart.

---

### Security

- Security hardening across the API, auth and data layer.
- Debug routes now return 404 in production.
- Auth/user route has server-side captcha verification.
- Download-image domain allowlist uses exact label match.

### Added

- Tag categories auto-detected from prefix (Danbooru-style: char:, artist:, etc.).
- Upload limit hints shown upfront.
- User stats include pools and font.
- Mod/admin displayed as premium.

### Changed

- Video metadata extraction fixed (moved to video branch).
- URL upload error reporting improved.
- Premium settings enforced site-wide.
- User profile stats complete.

### Fixed

- Animated GIFs stay animated.
- Login redirect stays on-site.
- Canonical URLs correct per page.
- OG tags use tags + uploader instead of filenames.

---

## [5.9.2] - 2026-10-22

### Security

- Security hardening across the API, auth and data layer.
- Node.js runtime upgraded to the latest security release. npm dependencies updated to their newest versions.

### Changed

- Repository hygiene.

---

## [5.9.0] - 2026-10-12

### Added

- **Contact ticket system instead of a public e-mail address.** `/contact` replaces every published mailbox: a form (category, optional e-mail, subject, message) creates a ticket with a short public reference such as `F0CK-7F3K9Q`. Reporters keep the number to check the status and a one-time reply token to add information; a moderator answers by e-mail only when an address was given. Limits: 3 new tickets per hour per IP, honeypot + minimum fill time + the site's existing hCaptcha.
- **Encrypted at rest.** Subject, message, e-mail address and all replies are AES-256-GCM ciphertext (`v1:<iv>:<tag>:<ciphertext>`, new IV per record). Writing is fail-closed: with a missing or malformed `CONTACT_ENCRYPTION_KEY` no ticket is created and the reason is logged. IPs are never stored - only `sha256(CONTACT_IP_SALT + ip)`. See `wiki/guides/Contact-Tickets.md`.
- **Moderation → "Contact" tab.** Queue with status/priority filters ("only mine", "unclaimed"), priority badges, detail panel with the decrypted conversation, claim / reply / close / release / delete and a full audit trail. Claiming is atomic (`status: "open"` is part of the update filter), so two moderators clicking at once produce exactly one winner and the loser gets a 409 naming the current owner. A claimed ticket is read-only for everybody else; admins can *release* it back to the queue (logged).
- **Staff notification.** A new ticket mails every admin/moderator with an e-mail address - individually, no shared `To` header - with subject `[f0ck Contact] <Category> — <ticket number>`, a ~200 character message preview and a deep link to `https://f0ck.org/moderation?tab=contact&ticket=<id>`. Mail failures never block ticket creation.
- **Monero (XMR) as a second way to pay for Premium.** The Premium page now has a "Pay with Monero" section next to Stripe with the same four plans, each showing its USD price *and* the XMR amount, plus a scannable QR code for a `monero:<address>?tx_amount=<amount>` URI (no payment ID needed). Users can attach an optional transaction hash and press "I have sent the payment", which opens a pending ticket that freezes the XMR amount. An admin confirms or rejects it in the Moderation Dashboard → Monero tab, and confirming sets the same premium fields the Stripe webhook writes (`isActive`, `plan`, `startDate`, `endDate` for the plan's duration).
- The XMR rate is never hardcoded: it comes from a public price API by default and falls back to operator-maintained environment values when that call fails, so the operator can pin the amounts exactly. The receive address, the price endpoint and the ticket lifetime are all configurable - see `.env.example` for the full list.
- **Monero receive address is now checksum-verified.** `MONERO_WALLET_ADDRESS` is validated offline with the full Base58 block codec, the network prefix and the Keccak checksum - everything `validate_address` on the wallet RPC checks. A typo that used to look fine is now a loud error naming the reason (`bad_checksum`, `not_mainnet`, `integrated address`) instead of money routed to a stranger. Integrated addresses are refused as the receive address because their embedded payment id collides with per-ticket tracking; subaddresses are accepted. Keccak-256 is implemented in-module (~60 lines of Keccak-f[1600]) rather than pulling in a dependency for one 69-byte digest.
- **Optional wallet-RPC auto-check: `GET /api/monero/check`.** Admin/mod only. With `MONERO_WALLET_RPC_URL` set, the route asks a view-only `monero-wallet-rpc` (via `incoming_transfers`, matched on the frozen piconero amount, with a tx-hash match winning over an amount match) which open tickets have money waiting, and writes that into the ticket (`lastCheckedAt`, `rpcMatched*`) so staff do not have to open a block explorer. A hit never grants premium and never changes a ticket's status - it is a hint, because several tickets can share one amount. Without the RPC URL the route answers `501` and says exactly that, and staff approval stays the complete path. `MONERO_MIN_CONFIRMATIONS` (default 10) and `MONERO_RPC_TIMEOUT_MS` (default 15000) tune the lookup.
- **Receive-only, enforced by a test.** The XMR rail cannot move funds: there is no spend method, payout or withdrawal code anywhere in `src/`. `tests/monero-wallet-rpc.test.ts` sweeps the tree for the wallet-RPC spend verbs and the payout vocabulary, and asserts the operator's secret view key (read from the gitignored deployment env files, never hardcoded) appears in no code file, no doc and no tracked env template. Operator keys live in `.env.local` / `.env.production` (both gitignored); `.env.example` documents them and deliberately ships `MONERO_SECRET_VIEW_KEY=` empty.
- **Monero auto-check is live.** A view-only `monero-wallet-rpc` (official Monero binaries v0.18.5.3, sha256-verified) runs next to the app as a systemd service on the deploy host, bound to `127.0.0.1:18083` with digest auth and no published port. The wallet is created from the operator's address and secret view key - no spend key on the server - and restores from a height ~4 weeks back (the age of the address), so the initial scan takes minutes and a few hundred megabytes instead of the whole chain; the wallet file stays in the kilobyte range and no node runs on the box. `GET /api/monero/check` now asks the wallet which open tickets have money waiting (amount match, tx-hash match wins, 10 confirmations) and marks the ticket as a hint - a human still confirms it. The manual approval path stays the fallback and answers exactly that when the RPC is unreachable.
- **The wallet-RPC client speaks epee's digest properly.** `fetch` cannot talk to `monero-wallet-rpc`: undici refuses URLs that carry credentials, and epee scopes the digest challenge nonce to the TCP connection that received it, so a correctly signed retry on a fresh connection is still rejected with 401. The client parses the credentials out of the URL, signs the challenge (RFC 2617, pinned against the published example vector in the tests) and pins both requests to one keep-alive socket through a single-socket `node:http` agent. Found against the real binary during deployment - the mocked unit tests alone could not see it.

- **GitHub login** -- Sign in or register with GitHub next to Discord, and link or unlink it from the account page.
- **Private messaging** -- Encrypted direct messages with attachments and server-enforced tier limits.
- **Follows** -- Follow users and tags, with follower and following counts on profiles and tag follow buttons showing real numbers everywhere a tag appears.
- **Statistics-driven tags page** -- Rebuilt around actual statistics: KPI tiles, a tag-type donut, top 10 bars and 7-day activity, computed from one API call with server-side aggregations.
- **Structured data everywhere** -- Organization and website graph in the served HTML, ImageObject and VideoObject on posts, ItemLists on tag, pool and list pages, ProfilePage on user profiles and full article schema for the blog. No fake ratings or metrics were invented.
- **Accessibility pass** -- Focus trap and focus return in the lightbox, toasts that render, labels on every form control, ARIA states on toggles, pagination and charts, contrast fixes and reduced-motion coverage.
- **Content-rating gate on the public API** -- Safe content works anonymously; sketchy and unsafe require a login, session or API key on read, upload and edit, with a documented 401 contract.
- **Browser push notifications** -- Opt in once under settings, works across multiple devices, the existing notification toggles decide what gets pushed, dead subscriptions clean themselves up and quiet hours are respected. Requires VAPID keys (`NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`); without them push is skipped with a warning while in-app notifications keep working. Use the keys from `.env.example` rather than ones from another project.
- **Moderator management** -- Admins can add and remove moderators, with last-admin protection.
- **Post content-rating changes** -- Moderators can change a post's content rating.
- **Message deletion** -- Delete whole conversations or single messages.
- **Message readability pass** -- Day separators, delivery and read ticks, a composer that sticks to the bottom while the thread scrolls, and real loading, error and retry states. Failed sends stay visible with a retry button instead of vanishing.

### Changed

- **Settings have one source of truth** -- Backend first, so autoplay and mute choices apply everywhere instead of wherever the client felt like it.
- **Mod and admin badges** -- Now outrank premium badges everywhere.
- **Ad-free experience for premium and staff** -- Staff and ad-free users no longer see the sponsored footer or premium upsells.
- **Profile, pool and tags page redesigns** -- Quieter layout, breadcrumbs and small pills removed, stats cards in one calm style, privacy settings moved directly under the profile editor.
- **Deployment pipeline** -- Rebuilds deterministically, checks disk usage, prunes dangling images before building and health-checks the pm2 process afterwards.
- **Contact ticket system linked prominently** -- Linked in navbar and footer, so there is exactly one official channel instead of a mailto link nobody answers. The ticket system itself is described in the Added section above.
- **Premium perks are enforced, not just listed** -- 50MB GIFs, original video quality (free stays at 720p), no ads for premium, real pool and tag-favorite limits with honest upgrade prompts, and every notification toggle fires.
- **API documentation and help pages** -- Document the content-rating gate on the API docs, help, register and premium pages. The website itself stays fully usable for anonymous visitors.
- **Account page rearranged** -- The profile is one horizontal card (avatar and actions on the left, the nickname/email/bio fields on the right) instead of two columns of unequal height that burned vertical space, and the password section now sits above Login and Connections instead of buried inside it.
- **Avatar controls are buttons, not floating icons** -- Upload and remove are pill buttons below the tier hint, in the same style family as Edit Profile. They used to be round icons pinned to the avatar's corner, where they collided with the hint text underneath.
- **Buy Premium button** -- Gradient pill with the sparkle icon, matching the premium page instead of the old flat strip.
- **Premium live preview** -- Rebuilt in the account page's field language: avatar with frame on the left, labeled nickname input, boxed preview of how others see it.
- **User profile stats complete** -- Tags Created and Pools join Uploads, Comments, Likes and Favorites on public profiles, same tile palette as /account.
- **Premium purchase happens after registering, never anonymously** -- Both pay buttons send anonymous visitors to /register (a ticket is bound to an account, so there is nothing to buy without one), and register carries its destination through login, so the user lands back on the purchase. The dead-end "Failed to start checkout process" toast is gone: provider problems name themselves, an expired session says so. Monero moved to its own page (/premium/monero) and gates anonymous visitors the same way.
- **Monero symbol** -- The real Monero mark from the official press kit replaces the "XMR" text glyph on the premium page, the pay button and the checkout.
- **Telegram group in the footer** -- A "Telegram" link to `https://t.me/f0ckorg` opens the external-services row, ahead of the ShareX/Flameshot host, ZNC bouncer and TeamSpeak entries.

### Fixed

- **Monero integrated-address checksum verified against the wrong bytes** -- The 106-character form was checked against bytes 65..69 of the decoded 77-byte blob, which is the first half of the payment id, not the checksum. Every real integrated address was rejected as `bad_checksum` because the payment id was never covered. The test suite stayed green only because the 106-character test vector had been invented to fit the broken rule.
- The checksum is now verified against the published example addresses from the official Monero documentation, and changing a single character inside the payment id breaks the checksum as expected.
- **Upload tags no longer silently dropped** -- Tags that are typed, pasted or picked from the dropdown all persist. One clear error message replaces the guessing, and a single tag that cannot be stored no longer kills the whole upload.
- **Animated GIFs stay animated** -- Sharp used to flatten them into static images without telling anyone.
- **Login broken by CSP** -- The widget's Content Security Policy blocked hCaptcha's `newassets` domain, so verification failed. Allowed in both the main CSP and the proxy; the rotated cocks secret is picked up again. An invalid secret is now called out loudly in the server log instead of hiding behind a generic error.
- **Canonical URLs pointed at the homepage** -- The metadata helper and root layout defaulted every page to `/`, which pushed `/tags` and friends out of Google's index. Every public page now declares its own canonical.
- **Legacy premium accounts repaired on startup** -- Accounts that still carried the old `hideAds: false` default are fixed on server start, no manual step.
- **Ad posts stay visible with closed comments** -- The rotating ad URLs used to break the comment APIs.
- **Nickname gradients render as gradient text** -- The CSS `background` shorthand was resetting the text clip, producing colored blocks. All saved formats still work.
- **Mention autocomplete** -- Stopped showing stale results.
- **Message threads no longer jump while reading.**
- **Avatar/username collision on profiles** -- Avatars no longer collide with usernames.
- **Tag follower counts heal on read** instead of drifting.
- **Login redirect stays on-site** -- A `callbackUrl` on /login is now validated to be a relative path before the post-login jump, the same guard the register page already had. A crafted link could land a freshly authenticated user on an external phishing clone; that path is closed now.

### Security

- **Private messages encrypted at rest** -- Every message body is stored as AES-256-GCM ciphertext. The key comes from the new `MESSAGE_ENCRYPTION_KEY` environment variable and never leaves the server, so a database leak hands you blobs instead of conversations. Old unencrypted messages are re-encrypted silently the first time they are read. Transport stays HTTPS/TLS on both hops, and DM notifications never carry message text anymore. Set `MESSAGE_ENCRYPTION_REQUIRED=true` to make sending fail loudly instead of falling back when the key is missing. Full writeup in `wiki/guides/Message-Encryption.md`.
- **Register redirect stays on-site** -- A callbackUrl on /register must be a relative path; an absolute URL is dropped instead of forwarded, so the post-login jump cannot be pointed at another origin. The login page consumes the same parameter and now applies the identical guard.

## [5.8.0] - 2026-10-11

### Added

- **Public API documentation** -- With a live tester on the docs page.
- **Saner API key manager** -- One-time key display and safe revoke.

### Changed

- **Tags page redesign** -- Clean, readable cards in both light and dark mode.
- **Light theme readability** -- Stronger text contrast and proper glass panels everywhere.
- **Avatar frames** -- Calm variants next to the glow; the settings preview shows what you actually get.
- **Homepage** -- Quieter, with one shared button style.
- **Footer** -- The ZNC link points to cocks.io now, with an API docs entry between help and mod view.

### Fixed

- **Comment notification links** -- Open the right picture and scroll to the comment they are about instead of dropping you somewhere random.
- **Post links, sitemap and Google previews** -- All agree on one address now, so search results stopped sending people to the wrong upload.
- **Upload tags** -- Tags survive the upload again whether typed, pasted or picked, and the rules are the same everywhere: 3 to 30 characters, max 30 per post.
- **Oversized uploads** -- Tell you before you wait instead of failing in silence.
- **Video previews** -- Show an honest error instead of spinning forever when a preview cannot load.
- **Theme flash** -- The site stops flashing white on first open; that one hit mobile browsers hardest.
- **Login persistence** -- Staying logged in was dead on Tailscale and local network addresses.
- **Public moderation log** -- Actually public now and listed for search engines.
- **Comment behavior** -- GIFs load, emojis insert where your cursor is, Enter gives a newline while Ctrl+Enter sends, and blank lines survive.
- **Premium nicknames** -- Render as gradient text instead of colored blocks.
- **Deployment pipeline** -- Rebuilds the server deterministically and checks itself afterwards.

### Security

- **Dependency updates** -- Next.js, the mailer, image processing and the HTML sanitizer were updated, plus the Giphy access fix that gets comment GIFs loading again. The few dev-tool warnings that remain have no upstream fix and never reach production.

---

## [5.7.0] - 2026-09-21

### Added

- **Premium pricing** -- $2.99 monthly, $7.99 quarterly, $14.99 half-yearly, $24.99 yearly, with the live Stripe prices created and a webhook endpoint covering all events.
- **Migration plan** -- For the old szurubooru data.
- **Self-hosted CI** -- Our own GitHub Actions runner came online.

### Changed

- **Premium effects everywhere** -- Navbar, post grid, post details, comments, user lists and the notification bell; admins and moderators get them automatically.
- **Premium settings persisted** -- Max GIF size and original video quality are saved to the backend instead of being forgotten on reload.
- **Premium page avatar frames** -- Now use the same component as everywhere else.
- **Homepage stats** -- Compact tiles instead of bulky cards.
- **Ad banner** -- Admins can edit it from settings.
- **Pool filters** -- Survive a refresh through URL params.
- **Content rating filter** -- Lives in local storage instead of the URL.
- **Page title** -- "f0ck.org" again.
- **Manifest** -- Shortcuts and an Apple touch icon.
- **Registration text** -- Bigger on mobile.
- **Pool lightbox** -- Detects video from the URL.
- **Comment GIFs** -- Stopped lazy loading.
- **Blog** -- Renders images and links lazily.
- **Fonts** -- JetBrains Mono removed from Google Fonts back to a system monospace fallback, because the import cost us builds.
- **hCaptcha wrapper** -- The safe wrapper was removed again in favor of the original library.
- **User model** -- New font field; the posts API populates the author's role; the users API counts admins and mods as premium.
- **Footer** -- ShareX link back, a working ZNC link and the new `/f0ck` pages listed.
- **API keys** -- Show only the first 8 and last 4 characters, do proper ObjectId validation on delete, and admins and mods get the enterprise tier.

### Fixed

- **Service worker broke login** -- It cached every script on the internet, hCaptcha's and Cloudflare's included. Same-origin assets only now, and the version bump to v2 forces everyone's cache to refresh.
- **hCaptcha loading** -- Loaded earlier with a readiness check and a spinner instead of a gamble on first paint, and it remounts on navigation.
- **Nickname previews** -- Use inline CSS instead of dynamic Tailwind classes, so the JIT can't eat them.
- **Theme flash** -- The theme stops flashing because an inline script sets the dark class before first paint.
- **Tag edits** -- Save to the backend the moment you make them.
- **Tags API role check** -- Fixed.

### Security

- **Hardcoded Stripe API key removed** -- A script with a hardcoded key is deleted from the repo. Rotate that key if you ever ran it.
- **CSP** -- `cloudflareinsights.com` added to the script and connect sources.

---

## [5.6.0] - 2026-09-19

### Added

- **Nickname fonts for premium** -- Space Grotesk, JetBrains Mono, system sans or serif.
- **Nickname colors** -- Amber, rose and violet joined the palette, violet being a gradient.
- **Pool lightbox** -- Keyboard and touch navigation.

### Changed

- **Premium billing** -- Quarterly at $7.99, half-yearly at $14.99 and yearly at $24.99 next to monthly at $2.99, with discounts that get bigger the longer you commit. The one-time payment option is gone; monthly went from $1.99 to $2.99 and yearly from $15.00 to $24.99.
- **Premium page** -- Explains features, provider and refunds, and the preview got an editable nickname input with real-time style switching.
- **Changelog badge** -- Moved to 5.6.0.

### Fixed

- **Tag creation while uploading** -- Enter, comma and space did nothing unless you picked from the dropdown. TagAutocomplete now actually creates tags, in single and in batch uploads.
- **Login from Tailscale and the local network** -- The cookie domain was hardcoded to `.f0ck.org`. It reads `NEXTAUTH_COOKIE_DOMAIN` now and those hostnames are allowed origins.
- **hCaptcha preloaded** -- In the root layout, so the first login doesn't fail.
- **Stripe webhook import path** -- Had a double slash.
- **Demo mode checkout URL** -- Was missing a question mark.
- **FileList** -- A few dead functions removed.

## [5.5.1] - 2026-09-13

### Added

- **hCaptcha** -- On login, registration and password reset, verified server side, because someone kept farming accounts.
- **Blog** -- The site finally has one.
- **API docs page** -- For anyone building on the public API.
- **Premium tiers** -- Basic, pro and enterprise through Stripe, monthly or yearly, with custom nickname colors, avatar frames and an ad-free experience. The premium page previews all of it: six solid colors, six gradients, six frame animations, before you pay.

### Changed

- **Ad posts fight back** -- Obfuscated URLs that rotate every five minutes so adblockers can't freeze one id, and random positions in the grid instead of always being first.
- **Full design pass** -- One card and button system across every page, consistent rounded corners, glass panels and purple accents on headings and interactive things.
- **SEO infrastructure** -- Skip link, SEO metadata with JSON-LD, canonical URLs, Twitter cards and an OG image.
- **Footer links** -- ShareX host, TeamSpeak and mod view; Discord and Mastodon are gone.
- **Mobile post view** -- Swipes.

### Fixed

- **Comments keep their line breaks.**
- **Admins can comment on ad posts.**
- **Comments on disabled posts** -- Still show read-only instead of vanishing.
- **Tags finally stick to their uploads.**
- **Post navigation** -- Stops skipping unsafe and sketchy posts, so you always land on the actually adjacent one.
- **Posts page crash** -- Stopped crashing from a circular URL sync.
- **Tag filter** -- Stopped reacting to a stale closure.
- **Emoji picker and report modal** -- Stopped hiding behind comments.
- **Theme provider** -- Stopped blowing up the settings page, and defaults to dark on first paint.
- **Banned users** -- Really can't log in anymore, not even with a live session, because the refresh callback kills the token.
- **Profile stats** -- Stopped counting pools twice while reporting zero uploads.
- **Tag validation** -- Same on client and server now, umlauts and uppercase included, 30 characters max.
- **Bio** -- Got its 250-character limit.
- **Privacy toggles** -- Save themselves with a debounce instead of pretending.
- **Page titles** -- Stopped doubling themselves as "f0ck.org | f0ck.org".
- **robots.txt** -- Is a Next.js file now, so the moderation log is crawlable instead of blocked.
- **Sitemap** -- Refreshes when posts, tags, comments or bans change.
- **Comment links** -- Stopped producing NaN branches.
- **ESLint warnings** -- Down from 56 to 26.

### Security

- **Content Security Policy** -- New.
- **Permissions Policy** -- Kills camera, mic and geolocation site-wide and restricts payments to the Stripe frame.
- **Rate limits on every mutation route** -- Auth 5/min, API 30, reads 60, uploads 10, with proper 429s and retry hints.
- **EXIF stripped from uploads** -- Your GPS coordinates stay home.
- **SVG stays disabled** -- Because it's an XSS door.
- **CORS** -- Only talks to trusted domains.
- **Hardcoded Stripe keys** -- Out of the source, env vars only from here.
- **Pre-commit hooks** -- With detect-secrets, gitleaks and friends that scan before anything lands.
- **Admin mass delete** -- For spam accounts.
- **Type errors** -- Now fail the build in production instead of being ignored.

---

## [5.5.0] - 2026-08-31

### Security

- **Hardcoded Stripe test keys removed** -- Everything goes through env vars and the code throws if they're missing. The old keys are still sitting in git history, which is written down in `SECURITY_ROTATION.md` — rotate them if you run a fork.
- **Pre-commit hooks** -- detect-secrets and gitleaks scan before anything lands, plus a local secret scan script wired up as an npm task.
- **Content Security Policy** -- In `next.config.mjs`, covering Stripe, Discord, Giphy and websocket connections.
- **Permissions Policy** -- Kills camera, mic and geolocation site-wide.
- **Security headers** -- Consistent through a shared util, plus CORS rules for the API.
- **Uploads** -- Strip EXIF so your GPS coordinates stay home; SVG stays disabled because it's an XSS door.
- **Rate limits** -- On every mutation route: auth 5/min, API 30, reads 60, uploads 10, answered with a 429 and a retry header.

### Changed

- **SEO groundwork** -- JSON-LD with a website schema, canonical URLs, keywords, Twitter cards, an OG image and a skip link.
- **Contributor docs** -- Conduct, contributing, dependency, audit, rotation and SEO docs.
- **Dependabot** -- Watches GitHub Actions now too.
- **Build** -- Type errors fail the build in production instead of being ignored.

---

## [5.4.0] - 2026-08-12

### Added

- **Tag types** -- General, character, series, artist and meta, with colors and badges on cards and lists, a filter on the tags page, and a `tagtype` parameter on the API to match.
- **Public status endpoint** -- `/api/public/status` with active users, posts, comments and tags for anyone who wants to build something on the API.
- **Premium page preview** -- Six solid colors, six gradients, six frame animations, so the page finally previews what you buy.

### Changed

- **Footer** -- Loses its Mastodon link.

### Fixed

- **Video uploads when ffmpeg is missing** -- They used to fail the whole upload. They upload without transcoding now, and when metadata extraction fails the upload uses sensible defaults instead of erroring out.
- **Dark mode by default from first paint** -- The context used to wait for a mounted check, which flashed white and ate system preferences on the way.
- **Tag validation** -- Same on client and server now, umlauts and uppercase included.

### Security

- **Twelve npm vulnerabilities fixed.**

---

## [5.3.3] - 2026-06-26

### Added

- **Comment formatting** -- Bold, italic, underline and strikethrough, with buttons in both comment toolbars and a preview that shows formatted text instead of raw markdown.

### Changed

- **Sitemap** -- Refreshes when posts, tags, comments or bans change; the cache dropped from an hour to five minutes. The moderation log stopped being submitted as a sitemap, because it's a page, not a sitemap.
- **Page titles** -- Stopped doubling themselves as "f0ck.org | f0ck.org".
- **robots.txt** -- Is a Next.js file now, so the public moderation log is crawlable instead of blocked.
- **Footer, help and terms** -- Ko-fi links are gone, replaced by ShareX and TeamSpeak links.

### Fixed

- **Post lookup by URL** -- The two-step post lookup was removed, so posts stopped being found when you opened them by URL while the database had them just fine. A patch for the breakage the 5.3.3 commit itself caused.
- **Theme provider crash** -- Crashed the settings page: a mounted guard rendered children outside the provider.
- **Tags missing from post cards** -- The listing API didn't select them and the grid didn't render them.

---

## [5.3.2] - 2026-06-25

### Fixed

- **Comments linking to wrong posts** -- The canonical id fallback quietly overwrote the real post id with the numeric one whenever the two drifted apart, so links landed somewhere else entirely. The API now only fills in the numeric field when it's missing and leaves the original id alone, and every place that builds a post link — comments, notifications, profiles, recent activity — prefers id over numericId, matching the URLs people actually see.
- **Tagless posts returned 500** -- A ReferenceError from an undefined variable in the post detail route turned every tagless post into a 500 wearing a "post not found" costume.

---

## [5.3.1] - 2026-06-25

### Fixed

- **Comment links rendered as "[object Object]"** -- Object ids weren't converted to strings in the API and in the components, so fragment links pointed nowhere helpful. The comments API also returns a real string id on create instead of whatever Mongoose felt like.
- **Upload tag bug** -- Touching one item's input polluted the others. The inputs are locked during upload and each item keeps its own state now.
- **Video temp file leak** -- A temp file could leak on failure.
- **video/x-mov whitelist** -- Finally made it.

### Security

- **nodemailer 8.0.11 arbitrary file read** (GHSA-p6gq-j5cr-w38f) -- Via the `raw` option. Upgraded to 9.0.1, and with it all 23 dependabot alerts are closed.

---

## [5.3.0] - 2026-06-19

### Added

- **Admin user management endpoint** -- List, search, change roles and grant or revoke premium.
- **Footer link** -- To the ZNC bouncer.

### Changed

- **Packages** -- Regular dependency update.
- **Typo fix** -- Someone finally fixed the "keep a keep a changelog" typo.

### Fixed

- **ObjectId queries** -- Produced NaN branches when resolving URLs.
- **Comment fragment previews** -- Fed unapproved comments to search engines.
- **Adjacent post navigation** -- Didn't understand legacy numeric routes.
- **Sitemap** -- Keeps unsafe posts out of comment URLs now.

---

## [5.2.1] - 2026-06-14

### Fixed

- **Comment post linking** -- Fixed critical bug where comments linked to wrong post IDs (e.g. comment on post/300 linked to post/25). Root cause was `id` vs `numericId` field divergence in Post model. All comment API routes now consistently resolve and return `numericId` as canonical post identifier.
- **Comment API post lookup** -- GET and POST `/api/comments` now search by `{ $or: [{ numericId }, { id }] }` instead of only `{ id }`, ensuring correct post resolution regardless of which field matches.
- **Comment POST response** -- Fixed `postObjectId?.id` (which returned ObjectId hex string) to use the actual numeric post ID.
- **CommentList data mapping** -- Post ID mapping now prioritizes `numericId` over `_id` for consistent URL generation.
- **Tag upload limit** -- Increased max tags from 15 to 30 across all upload paths (`normalizeInputTags`, `validateUploadParams`, client-side validation in `FileList`, `BatchTagging`, upload page).
- **Sitemap comment URLs** -- Comments sitemap now resolves numeric post IDs via batch lookup instead of using raw ObjectId strings in URLs.
- **Sitemap post filtering** -- Unsafe-rated posts excluded from sitemap for better SEO quality.
- **User profile Recent Activity overflow** -- Added `min-w-0`, `break-words`, `truncate` classes to prevent long titles/content from breaking layout.
- **Post page adjacent post navigation** -- Fixed to use `numericId` for navigation and `_id` for fallback lookup.
- **Post page metadata** -- Removed `noindex` for unsafe content -- all posts are now indexable.
- **Root layout title** -- Changed from "Free ShareX Host" to "f0ck.org - Anonymous Imageboard".
- **Site metadata name** -- Changed from "Free ShareX Host" to "f0ck.org" across all pages.

### Changed

- **Moderation public page** -- Redesigned from card-based list to structured table layout with consistent columns (Action, Time, Details, Reason).
- **Filter hover effects** -- Removed `hover:-translate-y` lift animations from filter containers and buttons on `/posts/`, `/tags/`, and `/users/` pages for a cleaner, more static appearance.
- **Tags page** -- Added missing `<Footer />` component to `/tags/` page.

---

## [5.2.0] - 2026-06-06

### Added

- Dynamic version display on homepage pulled from package.json environment variable.
- Public moderation log page at `/moderation/public` with read-only activity wall.
- Footer "Mod View" link to the public moderation log, so every visitor can reach it.
- API endpoint `/api/moderation/public-activity` for anonymous access to moderation actions.
- `video/x-mov` MIME type support for .mov video uploads.

### Changed

- Footer: Removed sx.f0ck.org link, Teamspeak entry moved to Ko-fi Support link (already in place).
- Changelog page error message: Now names the searched file paths when `CHANGELOG.md` cannot be read from the filesystem.
- Rules page: Removed Discord integration section, added "Reporting Content" guidelines.
- Navigation: Desktop "Home" link now uses gradient styling matching footer.
- Tag validation: Now allows underscores in tag names for better compatibility.
- Validation error messages: Improved specificity for unsupported file types.

### Fixed

- Upload rejects fewer-than-3 tags and normalizes/dedupes/lowercases tag input before persistence.
- Post tag editor now creates tags via `/api/tags` and persists additions with `PUT /api/posts/[id]/tags`; spacebar no longer triggers tag creation.
- Post page tag enrichment uses one `$in` query instead of N+1 `findOne` calls and matches case-insensitively.
- Moderation delete path decrements author uploads for posts and invokes comment stats cleanup for comment deletions.
- Sitemap revalidation added for `/api/user` profile updates and pool membership changes.
- Comment timestamps now link to the matching comments view for the post instead of fragment-only anchors.
- Post page exposes a Mod Log shortcut for moderators/admins.
- Account statistics tiles for likes, favorites and tags are now clickable filters.

### Security

- Updated dependency versions to address Dependabot advisories.

---

## [5.1.1] - 2026-06-02

### Fixed

- **PNG upload error** -- Resolved `a.pipeThrough is not a function` crash by aligning `processUpload` to the existing `Readable.toWeb(Readable.from(...))` pattern already used in `/api/upload` and assemble-chunks routes, restoring PNG/Web Stream compatibility with `file-type` v22.
- **Chunked image upload rejection** -- The assemble-chunks route no longer rejects all non-video uploads; PNG, JPEG, and other image formats are now accepted after chunk reassembly.
- **Chunk metadata safety** -- Malformed or undefined chunk `meta.json` values (`tags`, `contentRating`) no longer crash chunk assembly; tags are validated as arrays and content ratings are coerced to the supported set before being persisted.
- **Legacy PNG MIME support** -- `image/x-png` is now whitelisted across upload entry points, preventing false rejections on older browser-reported PNG types.
- **Client paste path validation** -- Clipboard-paste uploads in the dropzone now apply the same type/size filter as drag-and-drop, removing a bypass for oversized or unsupported pasted PNGs.

---

## [5.1.0] - 2026-06-02

### Added

- **Comment formatting toolbar** -- Bold, Italic, Link, and Preview buttons in comment creation/reply/edit forms.
- **Comment anonymous hint** -- Shows "No account needed" text for unauthenticated users in comment form.
- **Comment post thumbnails** -- Comment listings now show post thumbnails next to "Comment on:" links.
- **Blog system** -- `/f0ck/blog/` listing and detail pages with RSS feed at `/api/blog/rss`.
- **Dynamic sitemap** -- Sitemap now includes public user profiles and individual comment pages alongside posts, tags, and pools.

### Changed

- **Changelog page redesign** -- Collapsible version sections, search/filter, collapsible subsections with item counts, back-to-top button, compact summary badges per version.
- **Settings page redesign** -- Polished animated Switch component with checkmark/X icons, improved setting row layout with descriptions, better section grouping.
- **Comment mobile responsiveness** -- Action buttons wrap on mobile, responsive mention dropdown, scrollable formatting toolbar.
- **EmojiPicker portal rendering** -- Now renders via React Portal to `document.body` to prevent z-index stacking issues.
- **Privacy settings placement** -- Moved to bottom of account page, after security integrations section.

### Fixed

- **Post navigation skipping unsafe/sketchy posts** -- `getAdjacentPosts` no longer filters by content rating -- navigation always finds the truly adjacent post regardless of rating.
- **Posts page pagination crash** -- Fixed circular dependency between URL sync and page state that caused infinite offset loop when infinite scroll was disabled.
- **Tag filter double-click** -- Changed from value-based to index-based tag removal using ref to avoid stale closure.
- **Comment z-index layering** -- Emoji picker and report modal now properly layer above comments via portal rendering and z-index fixes.
- **PostFilter "More" button overflow** -- Added `flex-shrink-0` to prevent button compression on smaller screens.
- **Comment report modal z-index** -- Bumped to `z-[10000]` to render above emoji picker.
- **Account bio character limit** -- Enforced 250 character limit with visual feedback (yellow at 200+, red at 250).
- **Privacy settings not saving** -- Privacy toggles now auto-save to backend via `PUT /api/user` with 500ms debounce and status feedback.

---

## [5.1.0-beta] - 2026-05-23

### Fixed

#### API -- /api/user

- **MongoDB password projection error corrected** -- `GET /api/user` now returns `500` because the aggregation pipeline mixed inclusion (`password: 1`) with exclusion (`password: 0`) in the same `$project` stage. Fixed by removing the inclusion; only `password: 0` is used, preventing `MongoServerError: Invalid $project`. Ref: `src/app/api/user/route.ts`.

#### EmojiPicker & GifSelector -- runtime crash

- **`onClose is not a function` crash** fixed in both `EmojiPicker` (`src/components/EmojiPicker.tsx`) and `GifSelector` (`src/components/GifSelector.tsx`): `onClose` is now an optional prop with a default no-op, so components render safely even when the prop is omitted.
- **CommentList comment creation form** (`src/app/comments/components/CommentList.tsx`): `EmojiPicker` and `GifSelector` instances in the comment creation box now receive the correct `onClose` callback and no longer depend on a non-existent wrapper `onClick` handler.
- **PostDetails comment composition box** (`src/app/posts/components/PostDetails.tsx`): `EmojiPicker` and `GifSelector` both receive `onClose` callbacks, matching the implementation already present in the inline `Comment` reply box.

#### Navigation labels swapped

- **Posts list pagination** (`src/app/posts/components/PostsPage.tsx`): Left arrow button was labelled "Next" but navigated to the previous page; right arrow button was labelled "Previous" but navigated forward. Both labels swapped to read `Previous` / `Next`, matching the `Math.max(1, p-1)` and `Math.min(totalPages, p+1)` action handlers.

#### Post-level navigation labels swapped

- **Single-post post navigator** (`src/app/posts/components/PostNavigation.tsx`): `Previous` button was wired to `nextPostId` (higher-ID / newer post, not the older one) and `Next` button was wired to `previousPostId`. JSX conditionals swapped so that `Previous` is shown only when `previousPostId` exists and navigates to the older post, while `Next` is shown only when `nextPostId` exists and navigates to the newer post.

### Changed

#### Footer

- Discord server link removed from footer (`src/components/Footer.tsx`); TeamSpeak 3 `ts3server://ts.f0ck.org` link retained as the sole external chat link.

#### Next.js Image config

- `images.qualities: [75, 95]` added to `next.config.mjs` so that `quality={95}` used in `PostDetails.tsx` is an allowed value and the Next.js build/DevTools warning disappears.

#### Account page -- session fallback for avatar

- `AccountCard` initial `avatarUrl` state (`src/app/account/components/AccountCard.tsx`) falls back to `session?.user?.avatar` (the value already known to NextAuth at login), preventing a flash of the default avatar before the `/api/user` profile API completes.

#### Google indexing / SEO

- Added `src/app/sitemap.ts` so that Google and other search-engines can discover `/posts`, `/comments`, `/account`, `/moderation`, `/f0ck/changelog`, `/rules`, `/terms`, and `/help` -- previously only the homepage was listed in any indexable source.
- Changelog page file-access path candidates expanded (`src/app/f0ck/changelog/page.tsx`) to include an absolute project-root fallback, so CHANGELOG.md reliably loads even in standalone Docker/prod contexts where `process.cwd()` points to the server working directory rather than the source tree root.

---

## [5.0.2-beta] - 2026-05-15 -- Phase-Based Rebuild

### Added

- Phase 0-1-1: Critical SSRF hardened with `env` var fallback + DNS resolution checks; production data-leak (`console.log`) removed from `PostDetails.tsx`; `ModActionsPanel` action whitelist via TypeScript `as const`.
- Phase 0-1-2: ESLint reduced 56 to 26 warnings (0 errors); `let` to `const` x8; 4 HTML-entity escapes; 4 `require()` to ESM imports; 11 `react-hooks/exhaustive-deps` fixes.
- Phase 0-1-3: `ErrorBoundary` class component with `getDerivedStateFromError` + Try-Again reset; `ThemeContext` SSR hydration fixed; module-level side-effects removed from `layout.tsx`.
- Phase 0-1-4: Tag validation fixed (max 15 tags, per-tag length/regex check inside loop); `normalizeInputTags` helper added; tag persistence fallback (`new Tag().save()` when `findOrCreate` fails); chunk upload tags forwarded via `meta.json` side-channel; N+1 tag query batched to `$in`; Tag model regex accepts hyphens.
- Phase 0-1-5: `LiveWall` component with `AbortController` polling; `QuickActions` `onTabChange` wired; `PostModerator` 8 dead `typeof toast !== 'undefined'` guards removed; `ModLog` action types fixed (`feature/unfeature` to `MARK_AS_AD/REMOVE_AD`).
- Phase 0-1-6: Comment creation form UI added to unified `CommentList`; stale closure fixed in `handleLoadMore`; 3 `replace()` to `replaceAll()` fixes in GIF/content rendering; `/post/[id]` page renders inline `CommentList`; 1,798 lines of dead code removed across 6 old comment files.
- Phase 0-1-7: PostNavigation label direction corrected; content-rating filter reads `?rating=` from URL; keyboard navigation fixed (`A` = older, `D` = newer); `PostNavigation` wrapped in `Suspense` boundary; `getImageUrlWithCacheBuster` regex fixed with `g` flag.
- Phase 0-1-8: `CommentsPage` ingestion path quarantined (no longer imported into posts detail routes); `CommentModeration` uses unified component; `CommentFilter` and `CommentList` refactored to shared component shape.
- Phase 0-1-9: Manifest page with layout/content/PDF route; Values page (8 hacker values); Community page with guidelines; History page with milestones; API documentation page; Blog system with data/listing/detail pages/API/RSS.
- Phase 0-1-10: Vitest config with setupFiles; test env vars/hooks; 18 navigation filter tests; 30 tag E2E tests; 48 new tests all passing.
- Phase 0-1-11: `AddToPoolModal` enhanced (search, loading, error); Pool API permission checks with moderator override; contributor tracking on pool actions; Pools field added to User model; Pool stats on user profiles.
- Phase 0-1-12: Full build, lint, test pass; CHANGELOG and README updated; 66 tests (65 passing, 1 pre-existing TS check unrelated).

### Changed

- Tag model `type` enum now includes `'meta'` alongside `general/character/copyright/artist`.
- `User` model `privacySettings` now has `showPools` field with `isProfilePrivate` defaulting to `false`.
- Account page: `_maxAge: '0'` added to profile-fetch requests to ensure uncached data.
- Tag edit/count facade backed by service abstractions; view-layer tags delegate to orchestrator.
- Upload edge validated; pool-edit guarded; narrative system refactored with unambiguous results.
- Help system migrated to dynamic sub-page layout.

### Fixed

- Session-update token-hardening prevents privileged-field overwrite from client-triggered updates; identity-field refresh avoids stale session during auth transitions.
- Changelog blank-line rendering preserves intentional empty lines from Markdown; list-typo and indentation preserved.
- Tag edit endpoint infinite-loop corrected; stale user-state after anonymous upload countered.
- `comments/filter-users` route pruning; error-format contract explicitly checked.
- Post count updated via `ModLog` pipeline; creative writing filter response corrected.
- User-list deduplication.
- Pool bug categorisation: in-place tag/pool editor page loading.
- Watermark placement corrected on CMD+Shift+2; embed page layout removed; test-administration contract hardened.

---

## [5.0.1-beta] - 2026-05-09 -- Dependency Upgrade & Security Hardening

### Added

- `file-type` upgraded from v21 to **v22** with migration to new stream-based API (`fileTypeFromStream`).
- `eslint` upgraded from v9 to **v10** with full Flat Config migration (`languageOptions`, `globals`, `js.configs.recommended`).
- `typescript` upgraded from 5.9 to **6.0.3**.
- `@types/react` upgraded to **19.2.18**, `@types/react-dom` to **19.2.6**, `@types/node` to **25.7.0**.

### Changed

- **Dependency Stack Refresh** -- All production dependencies updated to latest stable versions:
  - `eslint`: 9.39.2 to **10.3.0**
  - `file-type`: 21.3.0 to **22.0.1** (breaking: stream-based API)
  - `typescript`: 5.9.3 to **6.0.3**
  - `next`: 16.2.6 (unchanged, latest stable)
  - `react`/`react-dom`: 19.2.6 (unchanged, latest stable)
  - `tailwindcss`/`@tailwindcss/postcss`/`@tailwindcss/forms`: 4.3.0 (unchanged, latest stable)
  - `@types/react`: 19.2.14 to **19.2.18**
  - `@types/react-dom`: 19.2.3 to **19.2.6**
  - `@types/node`: 25.6.2 to **25.7.0**
  - `eslint-config-next`: 16.2.6 (unchanged)
- **ESLint 10 Flat Config Migration** (`eslint.config.mjs`):
  - Added `js.configs.recommended` as base config.
  - Consolidated `env`, `globals`, `parserOptions` into unified `languageOptions` block.
  - Imported `globals` from `globals` npm package (`globals.browser`, `globals.node`, `globals.es2021`).
  - Removed deprecated `@eslint/eslintrc` import pattern.
  - All react-hooks rules retained at `warn` level for backward compatibility.
- **`file-type` v22 Migration**:
  - `fileTypeFromBuffer()` replaced with `fileTypeFromStream(Readable.from(buffer))` in:
    - `src/lib/upload.ts`
    - `src/app/api/upload/route.ts`
    - `src/app/api/upload/assemble-chunks/route.ts`
    - `src/app/api/user/avatar/route.ts`
  - Added `import { Readable } from 'stream'` where needed.
- **Security Overrides Expanded** in `package.override`:
  - Added transitive dependency pins: `glob-parent`, `send`, `mime`, `qs`, `path-parse`, `debug`, `ms`, `lodash.merge`.
  - Ensures all transitive dependencies locked to known-safe versions.

### Security

- **7 Dependabot advisories addressed** via transitive dependency overrides:
  - `glob-parent` >= 6.0.2 (path traversal)
  - `send` >= 1.2.0 (DoS)
  - `mime` >= 4.0.0 (content-type sniffing)
  - `qs` >= 6.14.0 (prototype pollution)
  - `path-parse` >= 1.0.7 (ReDoS)
  - `debug` >= 4.4.3 (ReDoS)
  - `ms` >= 2.1.3 (ReDoS)
  - `lodash.merge` >= 4.6.2 (prototype pollution)
- `npm audit` passes with **0 vulnerabilities**.

### Fixed

- Broken `fileTypeFromBuffer` calls now use v22-compatible `fileTypeFromStream` with `Readable` wrapper.
- ESLint build passes cleanly on v10 with updated Flat Config.
- TypeScript compilation compatible with v6 strict mode.

### Notes

- Next.js 16.2.6, React 19.2.6, and TailwindCSS 4.3.0 remain the stable foundation -- no breaking changes in these packages since last release.
- This release is fully backward-compatible for end users; all changes are internal dependency upgrades and security hardening.

---

## [5.0.0-beta] - 2026-04-09 -- Milestone 5.0

### Added

- Secure FFmpeg-based media processing pipeline for uploaded videos with H.264/AAC normalization.
- Image optimization pipeline with automatic WebP output for storage and bandwidth efficiency.
- Extended pools domain capabilities:
  - create/edit/delete pool lifecycle
  - visibility and content rating controls
  - moderation-safe pool management operations
- Universal report flow for posts and comments with actionable moderation reasons.
- Expanded moderation action center:
  - bulk target support
  - reason preset support
  - report-clearing operations
- Dedicated in-app project namespace:
  - `/f0ck` as a new project-native landing route
  - `/f0ck/changelog` as in-app release notes
- `/changelog` redirect route for consistent external entry points.
- Dedicated metadata coverage for:
  - `/changelog`
  - `/f0ck/changelog`
  - `/f0ck`
- Runtime logo-discovery API at `/api/logos` for dynamic `.png` logo selection.
- Privacy persistence and enforcement flow across account, profile, and feed entry points.
- Tag activity live-stat aggregation for `newPostsToday` and `newPostsThisWeek`.

### Changed

- Changelog rendering is now sourced directly from Markdown and displayed in structured release cards.
- Changelog page visual system has been reworked:
  - wider content canvas
  - more readable vertical rhythm
  - mono-styled release title treatment
  - section badges for release categories
- Release version headers are anchor-linkable from both sidebar and in-card title.
- Changelog renderer normalizes display text by stripping emoji glyphs.
- Changelog markdown typography now applies explicit spacing and list indentation rules for long-form readability.
- Random logo selection no longer uses hardcoded paths and now discovers available logos from `public/logos`.
- Moderation dashboard width and density were tuned for large-screen operational workflows.
- Post and tag filter behavior is aligned for consistent intersection logic.
- Notifications and tags pagination contracts are aligned between backend response and frontend consumption.
- Legacy password route now delegates to a central password policy flow with compatibility headers.

### Fixed

- Changelog blank-line rendering now preserves intentional empty lines from Markdown.
- Changelog list rendering now keeps correct list indentation and spacing.
- Mention autocomplete reliability and dropdown lifecycle handling in post comments.
- GIF handling in post comments now supports independent selection/removal without clearing typed text.
- Favorite API compatibility by returning both `favoriteCount` and `favoritesCount`.
- Tag filter deduplication and duplicate key issues in active tag rendering flow.
- User stats navigation query consistency for:
  - `liked_by`
  - `favorited_by`
  - `disliked_by`
- Compile regression in `users/[username]/activity` caused by duplicate imports.
- Notifications pagination behavior (`page`, `limit`, `hasMore`) and load-more UI state drift.
- Comments and tag-detail page restoration to full component rendering paths.

### Security

- Dependabot alert #74 resolved by upgrading `nodemailer` to `8.0.5` (`GHSA-vvjj-xcjg-gr5g`).
- Session update hardening prevents privileged token field overwrite from client-triggered updates.
- Identity field refresh during token/session update avoids stale user identity state.
- Upload route hardening:
  - strict chunk metadata validation
  - safer chunk assembly filename handling
- URL import temporary file ownership model enforced per user scope.
- Expanded SSRF defenses:
  - protocol restrictions
  - redirect-hop validation
  - private/internal target blocking
  - payload size limits
- Additional rate limits on sensitive upload and user-search paths.
- Atomic report-write safeguards against duplicate report race conditions.
- Unified path sanitization and base containment checks in image/thumbnail/file routes.
- Regex escaping for username-query APIs to prevent pattern abuse and false-positive matches.
- Moderator/admin authorization enforcement for tag mutation endpoints.
- **Post-release security patches (2026-04-10)**:
  - Fixed path traversal vulnerability in moderation thumbnail regeneration.
  - Fixed password hash exposure in user API aggregation.
  - (Reverted: anonymous uploads remain allowed with ownership validation)
  - Fixed tempFilePath ownership bypass -- now validates for both authenticated and anonymous users.
  - Added pagination to reported posts endpoint to prevent memory exhaustion.
  - Added input validation (length limits, whitelists) to moderation actions.
  - Added pagination bounds to posts API (max 100, min 1).
  - Fixed unhandled promise in user API `lastSeen` update.
  - Added `ObjectId` validation in reports API.

### Data and Privacy

- Live tag activity counters are computed from current DB state on request.
- Privacy settings are persisted in user documents and enforced in profile, activity, and feed APIs.
- User list responses are privacy-aware and redact hidden profile fields where required.

### Notes

- This is still part of the larger 5.0.0-beta rollout and remains under active stabilization.
- This entry intentionally serves as the main comprehensive reference for the current beta milestone.

---

## [4.7.1-beta] - 2026-03-26 -- Bugfix Release

### Added

- More deterministic account-registration error semantics for duplicate username/email handling.
- Improved fallback handling paths for media previews and selector overlays.

### Fixed

- Discord OAuth username handling now preserves actual provider identity instead of synthetic fallback naming.
- Discord OAuth email ingestion now maps cleanly to account profile fields.
- Registration race condition around duplicate username/email writes.
- GIF/emoji selector layering and z-index issues in comment composition UI.
- Video thumbnail fallback behavior for comments containing video posts.
- Pool navigation assumptions around non-numeric IDs (ObjectId-safe behavior).
- Error-message quality for registration collisions (clear username/email conflict reporting).

### Changed

- Platform-facing UI copy moved to consistent English output.
- HTML language attribute switched to `en` for semantic correctness and crawler/accessibility consistency.
- Authentication and registration messaging normalized for cleaner frontend handling.

### Notes

- 4.7.1-beta focused on high-impact correctness fixes ahead of the larger 5.0.0-beta stabilization cycle.

---

## [4.7.0-beta] - 2026-03-19 -- Bugfix Release

### Added

- Upload progress UI improvements for multi-file flows with retry-friendly feedback.
- Timezone utility layer for consistent day/week windows in statistics.
- Scheduled tag-stat maintenance endpoint for periodic counter resets.
- Additional database indexes for high-frequency query paths.

### Fixed

- XSS vulnerability in the comment edit endpoint.
- Video thumbnail behavior in comment-list rendering.
- Mobile GIF picker positioning and viewport overlap handling.
- Tag stats daily/weekly counter logic with timezone-aware boundaries.
- Pool sorting behavior for `most_items` and related query edge cases.
- Stats update drift in tag-removal flows.

### Changed

- Avatar caching behavior improved to reduce unnecessary reloads.
- Discord and tag query performance improved through targeted index coverage.
- Upload and media pipelines aligned for better operational stability during heavy usage.

### Notes

- 4.7.0-beta was the foundation release that stabilized media, stats, and moderation-adjacent workflows before 4.7.1-beta and 5.0.0-beta.
