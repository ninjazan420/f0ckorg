"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  Code2,
  Crown,
  Flag,
  LifeBuoy,
  Lock,
  MessageSquare,
  Rocket,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";

interface Topic {
  id: string;
  title: string;
  text: string;
  keywords?: string[];
  body: ReactNode;
}

/**
 * Canonical answer data. Every answer lives exactly once here; the UI groups
 * these topics into the display sections defined in `helpSections` below.
 */
interface Category {
  id: string;
  label: string;
  summary: string;
  icon: typeof Rocket;
  topics: Topic[];
}

/** A display section of the help centre (what visitors actually see). */
interface HelpSection {
  id: string;
  label: string;
  intro: string;
  icon: typeof Rocket;
  accent: "purple" | "orange";
  /** Topic ids from `helpCategories` - the copy itself is never duplicated. */
  topicIds: string[];
}

const levels = [
  {
    label: "SAFE",
    chip: "bg-emerald-500/25 border-emerald-500/50 text-emerald-800 dark:text-emerald-200",
    desc: "Appropriate for all audiences.",
    access: "Public - no login",
    locked: false,
  },
  {
    label: "SKETCHY",
    chip: "bg-amber-500/25 border-amber-500/50 text-amber-800 dark:text-amber-200",
    desc: "Suggestive content, age verification recommended.",
    access: "Login required",
    locked: true,
  },
  {
    label: "UNSAFE",
    chip: "bg-rose-500/25 border-rose-500/50 text-rose-800 dark:text-rose-200",
    desc: "Explicit content, 18+ only, age-gated.",
    access: "Login required - 18+",
    locked: true,
  },
];

const premiumPerks = [
  { title: "Custom styling", desc: "Colored names, fonts and avatar frames" },
  { title: "Bigger uploads", desc: "10MB images, 50MB GIFs, original video quality" },
  { title: "Ad-free", desc: "No ads anywhere on the site" },
  { title: "Unlimited pools", desc: "Unlimited pools and tag favorites" },
];

const anonymousPerks = [
  "Browse & search safe posts",
  "Upload safe content",
  "Comment (as anonymous)",
];

const accountPerks = [
  "View, upload & edit sketchy + unsafe content",
  "Manage your own uploads",
  "Favorites, votes, pools",
  "Profile banner (JPG/PNG/WebP/GIF) & GIF avatar - free",
  "API keys (Premium tier)",
  "Private messages (encrypted at rest)",
];

/** Small keyboard key chip for shortcut documentation. */
function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded border border-zinc-300 bg-zinc-100 px-1.5 py-0.5 font-mono text-[11px] leading-none text-zinc-700 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200">
      {children}
    </kbd>
  );
}

export const helpCategories: Category[] = [
  {
    id: "start",
    label: "Getting started",
    summary: "Accounts, content levels, uploads and tags.",
    icon: Rocket,
    topics: [
      {
        id: "account-needed",
        title: "Do I need an account?",
        text: "Not for safe content. Browsing, uploading safe posts and commenting all work without an account. An account is required for sketchy and unsafe content (view, upload, edit), for favorites and for pools.",
        keywords: ["register", "login", "anonymous", "account", "sign up"],
        body: (
          <p>
            Not for <strong>safe</strong> content. Browsing, uploading safe posts
            and commenting all work completely without an account. An account is
            required for <strong>sketchy and unsafe content</strong> (view,
            upload, edit), for favorites and for pools.
          </p>
        ),
      },
      {
        id: "content-levels",
        title: "Account & content level",
        text: "Safe is public and always available without login. Sketchy and unsafe are age-gated and require a login. The content-level system is simple: safe anonymous, sketchy and unsafe with a free account. Registration is free and unlocks every content level - the content level never depends on Premium.",
        keywords: ["rating", "safe", "sketchy", "unsafe", "nsfw", "age", "18+", "filter", "content-level"],
        body: (
          <div className="space-y-3">
            <div className="space-y-2">
              {levels.map((level) => (
                <div
                  key={level.label}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 bg-white/60 p-3 dark:border-zinc-700/40 dark:bg-zinc-900/40"
                >
                  <span
                    className={`whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-bold ${level.chip}`}
                  >
                    {level.label}
                  </span>
                  <span className="min-w-[10rem] flex-1 text-sm text-zinc-600 dark:text-zinc-400">
                    {level.desc}
                  </span>
                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-zinc-200 bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400">
                    {level.locked && <Lock className="h-3 w-3" aria-hidden />}
                    {level.access}
                  </span>
                </div>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-zinc-200 bg-white/60 p-3 dark:border-zinc-700/40 dark:bg-zinc-900/40">
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Anonymous - no login
                </h4>
                <ul className="space-y-1.5">
                  {anonymousPerks.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                      <span className="mt-0.5 text-emerald-500" aria-hidden>
                        ✓
                      </span>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-purple-100 bg-purple-50/60 p-3 dark:border-purple-800/30 dark:bg-purple-900/20">
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-purple-600 dark:text-purple-300">
                  Account - logged in
                </h4>
                <ul className="space-y-1.5">
                  {accountPerks.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                      <span className="mt-0.5 text-purple-500" aria-hidden>
                        ✓
                      </span>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Registration is free and instantly unlocks all content levels -
              Premium is never required for ratings.
            </p>
          </div>
        ),
      },
      {
        id: "upload-limits",
        title: "What are the upload limits?",
        text: "Free: 5MB images, 10MB GIFs, 720p video. Premium: 10MB images, 50MB GIFs, video in original quality. At most 5 uploads per minute; the MIME type is server-checked against a whitelist.",
        keywords: ["upload", "size", "limit", "5mb", "10mb", "50mb", "gif", "video", "720p"],
        body: (
          <div className="space-y-2">
            <p>
              <strong>Free:</strong> 5MB images, 10MB GIFs, 720p video.
            </p>
            <p>
              <strong className="text-purple-600 dark:text-purple-300">Premium:</strong>{" "}
              10MB images, 50MB GIFs, video in original quality.
            </p>
            <p>
              At most <strong>5 uploads per minute</strong> are allowed; the MIME
              type is checked server-side against a whitelist.
            </p>
          </div>
        ),
      },
      {
        id: "tags",
        title: "Which tags do I need?",
        text: "At least 3 describing tags per upload. Meaningless or spam tags are rejected - good tagging is what keeps search and pools useful.",
        keywords: ["tags", "tagging", "upload", "search", "pools"],
        body: (
          <p>
            At least <strong>3 describing tags</strong> per upload. Meaningless
            or troll tags are rejected - good tagging is what keeps search and
            pools alive.
          </p>
        ),
      },
      {
        id: "keyboard-shortcuts",
        title: "Keyboard shortcuts & controls",
        text: "Lightbox and post navigation: ArrowLeft / A / W previous post, ArrowRight / D / S next post, Escape closes the lightbox. Comments: Ctrl/Cmd+Enter posts. @mentions: ArrowUp/ArrowDown choose, Enter or Tab inserts, Escape dismisses. Direct messages: Enter sends, Shift+Enter adds a line. Upload tags: ArrowUp/ArrowDown navigate, Enter/comma/space adds a tag, Escape closes suggestions. Tab cycles focus inside dialogs; swipe left/right on touch.",
        keywords: ["keyboard", "shortcuts", "controls", "wasd", "arrow", "keys", "escape", "swipe", "lightbox", "gallery", "navigation", "zoom", "mention", "autofill", "autocomplete", "tastatur", "ctrl", "enter", "shift", "tab"],
        body: (
          <div className="space-y-4">
            <div>
              <p className="mb-1.5 font-semibold text-zinc-800 dark:text-zinc-100">
                Gallery, lightbox &amp; post navigation
              </p>
              <ul className="space-y-1.5">
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>←</Kbd>
                  <Kbd>A</Kbd>
                  <Kbd>W</Kbd>
                  <span>previous post</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>→</Kbd>
                  <Kbd>D</Kbd>
                  <Kbd>S</Kbd>
                  <span>next post</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Esc</Kbd>
                  <span>close the lightbox or any dialog</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Tab</Kbd>
                  <span>cycles focus inside the open lightbox</span>
                </li>
              </ul>
              <p className="mt-2">
                On touch devices, <strong>swipe left or right</strong> to move
                between posts. Click or tap the image once to{" "}
                <strong>zoom in</strong> and again to zoom back out; clicking the
                dark backdrop also closes the gallery. The arrow/WASD shortcuts
                work in every lightbox, including pool galleries, and on the
                post page while you are not typing in a field.
              </p>
            </div>
            <div>
              <p className="mb-1.5 font-semibold text-zinc-800 dark:text-zinc-100">
                Comments &amp; @mentions
              </p>
              <ul className="space-y-1.5">
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Ctrl</Kbd>/<Kbd>⌘</Kbd> + <Kbd>Enter</Kbd>
                  <span>post the comment</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>@</Kbd> + username
                  <span>opens the mention autofill list</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd>
                  <span>move through mention suggestions</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Enter</Kbd>/<Kbd>Tab</Kbd>
                  <span>insert the highlighted mention</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Esc</Kbd>
                  <span>dismiss the mention suggestions</span>
                </li>
              </ul>
              <p className="mt-2">
                Mention suggestions come from the same public user search and
                can also be picked with a click. Posted mentions become{" "}
                <strong>highlighted @username links</strong> to the profile, so
                the mentioned user is notified.
              </p>
            </div>
            <div>
              <p className="mb-1.5 font-semibold text-zinc-800 dark:text-zinc-100">
                Messages &amp; uploads
              </p>
              <ul className="space-y-1.5">
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Enter</Kbd>
                  <span>send a direct message</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Shift</Kbd> + <Kbd>Enter</Kbd>
                  <span>add a new line in a direct message</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd>
                  <span>pick a user in the new-conversation box</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Enter</Kbd>
                  <span>submit the new conversation</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Enter</Kbd> / <Kbd>,</Kbd> / <Kbd>Space</Kbd>
                  <span>add a tag in the upload tag field</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd>
                  <span>navigate tag autocomplete</span>
                </li>
                <li className="flex flex-wrap items-center gap-1.5">
                  <Kbd>Esc</Kbd>
                  <span>close tag suggestions or dismiss a dialog</span>
                </li>
              </ul>
              <p className="mt-2">
                Pasting comma- or space-separated text into the tag field adds
                all tags at once. The same Escape/Tab behaviour applies to
                report dialogs, emoji/GIF pickers and account confirmation
                dialogs.
              </p>
            </div>
          </div>
        ),
      },
      {
        id: "comments-mentions",
        title: "Comment @mentions, autofill & formatting",
        text: "Type @ in a comment to search users with autofill: ArrowUp/ArrowDown navigate, Enter/Tab or click inserts @username, Escape closes. Mentions render as highlighted profile links and notify the user. Formatting: **bold**, *italic*, __underline__, ~~strikethrough~~; Ctrl/Cmd+Enter posts the comment.",
        keywords: ["comment", "mentions", "mention", "autofill", "autocomplete", "highlight", "username", "formatting", "bold", "italic", "underline", "strikethrough", "notify", "kommentar", "markieren"],
        body: (
          <div className="space-y-3">
            <p>
              Comment composers (top-level comments and replies) feature{" "}
              <strong>@mention autofill</strong>. Start typing{" "}
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                @
              </code>{" "}
              followed by part of a username or display name and a suggestion
              list appears from the public user search. Use{" "}
              <Kbd>↑</Kbd>/<Kbd>↓</Kbd> to move, then{" "}
              <Kbd>Enter</Kbd>, <Kbd>Tab</Kbd> or a click to insert the full
              @username; <Kbd>Esc</Kbd> dismisses the list so you can keep
              typing a literal @.
            </p>
            <p>
              Posted mentions are rendered as{" "}
              <strong>highlighted @username links</strong> pointing to the
              user&apos;s profile, and the mentioned account receives an in-app
              notification (plus push if enabled). Mentions only work for
              existing usernames and are capped to keep spam out of comments.
            </p>
            <p>
              Comments support light formatting:{" "}
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                **bold**
              </code>
              ,{" "}
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                *italic*
              </code>
              ,{" "}
              <code className="rounded bg-zinc-100 py-0.5 font-mono text-xs dark:bg-zinc-800 px-1.5">
                __underline__
              </code>{" "}
              and{" "}
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                ~~strikethrough~~
              </code>
              , with line breaks preserved. Press{" "}
              <Kbd>Ctrl</Kbd>/<Kbd>⌘</Kbd> + <Kbd>Enter</Kbd> to post.
            </p>
          </div>
        ),
      },
      {
        id: "report",
        title: "How do I report content?",
        text: "Use the report button below any post or comment. Moderators review within 24-48h. CSAM, doxing and other illegal material goes straight to the contact ticket with category Abuse - that one is handled with priority.",
        keywords: ["report", "melden", "abuse", "csam", "moderation", "contact", "ticket"],
        body: (
          <p>
            Use the <strong>report button</strong> below any post or comment.
            Moderators review within 24-48h. CSAM, doxing and other illegal
            material goes straight to the{" "}
            <Link href="/contact" className="text-purple-600 hover:underline dark:text-purple-300">
              contact ticket
            </Link>{" "}
            with category <strong>Abuse</strong> - that one is handled with
            priority.
          </p>
        ),
      },
    ],
  },
  {
    id: "account-security",
    label: "Account & security",
    summary: "Login, password and 2FA.",
    icon: ShieldCheck,
    topics: [
      {
        id: "password",
        title: "I forgot my password",
        text: "Reset it via email on the login page. Without a stored email address the account cannot be recovered - keep your email up to date in settings.",
        keywords: ["password", "passwort", "forgot", "reset", "recover", "email"],
        body: (
          <p>
            Reset it via email on the{" "}
            <Link href="/login" className="text-purple-600 hover:underline dark:text-purple-300">
              login page
            </Link>
            . Without a stored email address the account cannot be recovered -
            keep your email up to date in your profile settings.
          </p>
        ),
      },
      {
        id: "why-login",
        title: "Why do sketchy/unsafe need a login?",
        text: "Age verification. Suggestive and explicit content is gated behind a free account, which is also what keeps ratings meaningful. The public API applies the same rule.",
        keywords: ["login", "sketchy", "unsafe", "age", "18+", "account", "verification"],
        body: (
          <p>
            Age verification. Suggestive and explicit content is gated behind a
            free account - that is what keeps ratings meaningful, and the public
            API applies exactly the same rule.
          </p>
        ),
      },
      {
        id: "moderation-appeal",
        title: "How do I appeal a moderation decision?",
        text: "Open a contact ticket with category Appeal and the post or comment ID. A different moderator reviews the case. Ban appeals are decided by admins only.",
        keywords: ["appeal", "moderation", "ban", "widerspruch", "contact", "ticket"],
        body: (
          <p>
            Open a{" "}
            <Link href="/contact" className="text-purple-600 hover:underline dark:text-purple-300">
              contact ticket
            </Link>{" "}
            with category <strong>Appeal</strong> and the post or comment ID. A
            different moderator reviews the case. Ban appeals are decided by
            admins only.
          </p>
        ),
      },
      {
        id: "notifications",
        title: "Notifications & email updates",
        text: "In-app notifications and browser push for comments, replies, mentions, likes, favorites, followers, direct messages, tag updates and Premium gifts. Per-type opt-outs live in Settings and /notifications. Premium gift events also send emails when an address is on file — to both giver and recipient.",
        keywords: ["notifications", "push", "email", "settings", "premium", "gift", "mentions", "followers", "tag updates", "benachrichtigungen"],
        body: (
          <div className="space-y-2">
            <p>
              The bell in the header collects in-app notifications, and browser
              push can be enabled per device from Settings or the bell prompt.
              Notification types cover comments, replies, mentions, likes,
              favorites, new followers, direct messages, tag updates and{" "}
              <strong>Premium gifts</strong>.
            </p>
            <p>
              Every type has a toggle in{" "}
              <Link href="/settings" className="text-purple-600 hover:underline dark:text-purple-300">
                Settings
              </Link>{" "}
              and on the{" "}
              <Link href="/notifications" className="text-purple-600 hover:underline dark:text-purple-300">
                notifications page
              </Link>
              ; the server enforces the opt-out before creating notifications or
              sending push. Premium gift confirmations are also sent by email to
              the recipient and sender whenever the account has an email
              address on file.
            </p>
          </div>
        ),
      },
      {
        id: "rules-terms",
        title: "Rules & terms",
        text: "Short version: nothing illegal, no CSAM, no doxing, no spam. The full rules are on the rules page, legal details in the terms.",
        keywords: ["rules", "terms", "regeln", "illegal", "spam", "csam"],
        body: (
          <p>
            Short version: nothing illegal, no CSAM, no doxing, no spam. Full
            rules on the{" "}
            <Link href="/rules" className="text-purple-600 hover:underline dark:text-purple-300">
              rules page
            </Link>
            , legal details in the{" "}
            <Link href="/terms" className="text-purple-600 hover:underline dark:text-purple-300">
              terms
            </Link>
            .
          </p>
        ),
      },
    ],
  },
  {
    id: "premium",
    label: "Premium",
    summary: "What premium unlocks, and what it doesn't.",
    icon: Crown,
    topics: [
      {
        id: "premium-features",
        title: "What does Premium offer?",
        text: "Premium is optional and never required for content levels. It unlocks bigger uploads, nickname colours and fonts, avatar frames, an ad-free experience and unlimited pools - payable by card or Monero and can be gifted: spend points on 1, 7 or 30 days by username or one-time link, or buy a plan for another user from their profile. Profile banners and animated GIF avatars are free for every account.",
        keywords: ["premium", "abo", "styling", "ads", "pools", "monero", "stripe", "upload"],
        body: (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {premiumPerks.map((perk) => (
                <div
                  key={perk.title}
                  className="rounded-xl border border-purple-100 bg-purple-50/60 p-3 dark:border-purple-800/30 dark:bg-purple-900/20"
                >
                  <p className="text-sm font-semibold text-purple-700 dark:text-purple-200">
                    {perk.title}
                  </p>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">{perk.desc}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Payment by card or Monero on the{" "}
              <Link href="/premium" className="text-purple-600 hover:underline dark:text-purple-300">
                premium page
              </Link>
              . Premium is optional and never required for content levels.
              Prefer to share it? Gift Premium with points (by username or
              one-time link) or buy a plan for another user from their profile
              — see{" "}
              <Link href="/help#premium-points-gifting" className="text-purple-600 hover:underline dark:text-purple-300">
                points &amp; gifting
              </Link>
              .
            </p>
          </div>
        ),
      },
      {
        id: "profile-customization",
        title: "Profile banner, GIF avatar & customization",
        text: "Free for every account: upload a profile banner (JPG, PNG, WebP or animated GIF up to 5 MB) with overlay, opacity, blur, focus position and a public visibility toggle, plus an animated GIF avatar up to 5 MB (static images up to 2 MB). Banners respect the show profile header privacy setting and private profiles. Premium adds nickname colours and effects, fonts and avatar frames.",
        keywords: ["profile", "banner", "header", "avatar", "gif", "animated", "customization", "free", "premium", "overlay", "blur", "profil", "profilbild"],
        body: (
          <div className="space-y-3">
            <p>
              <strong>Free for every account:</strong> a profile banner
              (JPG, PNG, WebP or animated GIF up to 5 MB) behind your profile
              card, with overlay, opacity, blur, focus controls and a toggle
              for public pages. Banners follow your profile privacy settings
              and disappear from public cards when you hide them or keep your
              profile private.
            </p>
            <p>
              <strong>Animated GIF avatars</strong> are free too (up to 5 MB);
              static JPG, PNG or WebP avatars are limited to 2 MB on free
              accounts. Premium raises static avatars to 5 MB and unlocks
              nickname colours and effects, fonts and the twelve avatar frames.
            </p>
            <p>
              Manage both from your{" "}
              <Link href="/account" className="text-purple-600 hover:underline dark:text-purple-300">
                account page
              </Link>
              . Staff can remove any banner or avatar through profile
              moderation.
            </p>
          </div>
        ),
      },
      {
        id: "message-limits",
        title: "Message limits",
        text: "Free: 10 conversations, 50 messages per day. Premium: unlimited conversations and attachments up to 50MB - 10MB for free accounts.",
        keywords: ["messages", "nachrichten", "dm", "limit", "premium", "conversations"],
        body: (
          <p>
            Free: <strong>10 conversations</strong>, 50 messages per day.{" "}
            <strong className="text-purple-600 dark:text-purple-300">Premium:</strong>{" "}
            unlimited conversations and attachments up to 50MB - 10MB for free
            accounts.
          </p>
        ),
      },
      {
        id: "premium-points-gifting",
        title: "Premium points, calculator & gifting",
        text: "Earn points from uploads (+15), comments (+2), likes/favorites given or received (+1, favorites received +2); dislikes never earn, max 100 points/day. 250 points = 1 Premium day; redeem or gift 1, 7 or 30 days. Points calculator shows remaining points after redeeming or gifting and how many days your balance affords. Gift by username (with autofill) or create a one-time gift link: points are deducted immediately at creation, valid until redeemed once, unredeemed links are not refunded. Logged-out visitors are invited to create a free account and return to the link. You can also buy a plan for another user on their profile via card or Monero. Both sides get in-app notifications and emails when an address is on file.",
        keywords: ["points", "premium points", "calculator", "gift", "gift premium", "gifting", "gift link", "redeem", "redeem points", "username", "recipient", "verschenken", "punkte", "rechner", "monero", "stripe", "paid gift", "notifications"],
        body: (
          <div className="space-y-3">
            <p>
              Premium points grow with real activity: uploads give{" "}
              <strong>+15</strong>, comments <strong>+2</strong>, likes and
              favorites you give or receive give <strong>+1</strong> each
              (favorites you receive give <strong>+2</strong>). Dislikes never
              earn points, self-likes pay nothing, and at most{" "}
              <strong>100 points per day</strong> are credited.{" "}
              <strong>250 points = 1 Premium day</strong>.
            </p>
            <p>
              On your{" "}
              <Link
                href="/account#section-premium-points"
                className="text-purple-600 hover:underline dark:text-purple-300"
              >
                account page
              </Link>{" "}
              the points card has a live{" "}
              <strong>points calculator</strong>: choose 1, 7 or 30 days and
              Redeem or Gift to see the cost, the remaining points after the
              action (or how many points you are short) and the maximum number
              of Premium days your balance can afford.
            </p>
            <p>
              <strong>Gift Premium with points:</strong> press{" "}
              <em>Gift Premium</em> in the points card, or open another
              user&apos;s profile while signed in. Choose{" "}
              <em>Send to username</em> (with autofill search) or{" "}
              <em>Create gift link</em>. For username gifts the recipient gets
              the Premium days immediately and both sides receive a
              confirmation (in-app, plus email if an address is set). For gift
              links the points are deducted right away; the single-use link
              stays valid until one signed-in account redeems it, and is{" "}
              <strong>not refunded</strong> if it is never redeemed. Logged-out
              visitors opening a link are invited to create a free account and
              sent straight back to redeem it. Your own link cannot be redeemed
              by you — use normal redemption for that.
            </p>
            <p>
              <strong>Buy Premium as a gift:</strong> on another user&apos;s
              profile, choose <em>Gift Premium → Buy for them</em> to pay by
              card (Stripe) or Monero (XMR) for a full plan. The term is
              credited to the recipient&apos;s account (extending any active
              period, never shortening it), not to the payer&apos;s account.
              Monero gift tickets are confirmed by an admin like regular Monero
              payments. Gifts to banned accounts or to yourself are rejected.
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              See the{" "}
              <Link
                href="/premium#gift"
                className="text-purple-600 hover:underline dark:text-purple-300"
              >
                Premium page
              </Link>{" "}
              and the Premium FAQ for a quick overview of all gifting options.
            </p>
          </div>
        ),
      },
    ],
  },
  {
    id: "api",
    label: "API",
    summary: "Build on the public API.",
    icon: Code2,
    topics: [
      {
        id: "api-overview",
        title: "API & documentation",
        text: "The public API needs a free API key. Safe content is readable anonymously, sketchy and unsafe require a key or session. Full docs with a live tester are on /f0ck/api.",
        keywords: ["api", "key", "docs", "dokumentation", "rest", "public"],
        body: (
          <p>
            The public API works with a free API key. Safe content is readable
            anonymously, sketchy and unsafe content requires an API key or a
            session. Full documentation with a live tester:{" "}
            <Link href="/f0ck/api" className="text-purple-600 hover:underline dark:text-purple-300">
              API documentation
            </Link>
            .
          </p>
        ),
      },
    ],
  },
  {
    id: "contact",
    label: "Contact & support",
    summary: "The ticket system, not a mailbox.",
    icon: LifeBuoy,
    topics: [
      {
        id: "contact-ticket",
        title: "How do I reach the team?",
        text: "Through the contact ticket system on the /contact page. Every ticket gets a number like F0CK-7F3K9Q. Messages are encrypted (AES-256-GCM), your IP is only stored as a salted hash, and staff is notified by email. Optional email address for replies, 3 tickets per hour.",
        keywords: ["contact", "ticket", "support", "email", "erreichen", "team"],
        body: (
          <div className="space-y-3">
            <p>
              Through the{" "}
              <Link href="/contact" className="text-purple-600 hover:underline dark:text-purple-300">
                contact ticket
              </Link>{" "}
              system - no public email address. Every ticket gets a number like{" "}
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                F0CK-7F3K9Q
              </code>{" "}
              that you can check the status with.
            </p>
            <ul className="space-y-1.5">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                Messages are <strong>encrypted (AES-256-GCM)</strong> at rest
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                Your IP is only stored as a <strong>salted hash</strong>
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                Staff is notified by email the moment a ticket arrives
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                Optional email address if you want a reply, 3 tickets per hour
              </li>
            </ul>
          </div>
        ),
      },
    ],
  },
  {
    id: "privacy",
    label: "Privacy",
    summary: "What we store, what we encrypt.",
    icon: Lock,
    topics: [
      {
        id: "messages-encryption",
        title: "Messages & encryption",
        text: "Private messages are encrypted at rest with AES-256-GCM, the key never leaves the server. Transport is HTTPS/TLS on both hops. This is server-side encryption, not end-to-end: it protects against database leaks, not against a compromised server.",
        keywords: ["messages", "encryption", "aes-256-gcm", "https", "tls", "transport", "end-to-end", "verschlüsselung"],
        body: (
          <div className="space-y-2">
            <p>
              Private messages are encrypted at rest with{" "}
              <strong>AES-256-GCM</strong>; the key comes from the{" "}
              <code className="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-xs dark:bg-zinc-800">
                MESSAGE_ENCRYPTION_KEY
              </code>{" "}
              environment variable and never leaves the server. A database leak
              hands you blobs instead of conversations.
            </p>
            <p>
              Transport is <strong>HTTPS/TLS</strong> on both hops, browser to
              server and server to database. This is server-side encryption,{" "}
              <strong>not end-to-end</strong>: it protects against database
              leaks, not against a compromised server.
            </p>
          </div>
        ),
      },
      {
        id: "what-we-store",
        title: "What do we store?",
        text: "Account data you entered yourself, your uploads and comments. Contact tickets are encrypted, your IP only as a salted hash. No third-party analytics, no tracking pixels, no advertising network.",
        keywords: ["privacy", "datenschutz", "store", "speichern", "data", "analytics", "ip"],
        body: (
          <p>
            Account data you entered yourself, your uploads and comments.
            Contact tickets are encrypted, your IP only as a salted hash. No
            third-party analytics, no tracking pixels, no advertising network.
          </p>
        ),
      },
      {
        id: "terms-privacy",
        title: "Privacy & legal",
        text: "Legal details are in the terms of service. Privacy questions go through the contact ticket.",
        keywords: ["privacy", "legal", "terms", "recht", "contact"],
        body: (
          <p>
            Legal details are in the{" "}
            <Link href="/terms" className="text-purple-600 hover:underline dark:text-purple-300">
              terms of service
            </Link>
            . Privacy questions go through the{" "}
            <Link href="/contact" className="text-purple-600 hover:underline dark:text-purple-300">
              contact ticket
            </Link>
            .
          </p>
        ),
      },
    ],
  },
];

/**
 * Display grouping for the help centre. Sections only point at topic ids from
 * `helpCategories`, so there is exactly one copy of every answer in the file.
 */
const helpSections: HelpSection[] = [
  {
    id: "getting-started",
    label: "Getting started",
    intro: "Accounts, what works without signing in, shortcuts and the ground rules.",
    icon: Rocket,
    accent: "purple",
    topicIds: ["account-needed", "keyboard-shortcuts", "comments-mentions", "rules-terms"],
  },
  {
    id: "uploading",
    label: "Uploading",
    intro: "Size limits for images, GIFs and video - plus the tags every post needs.",
    icon: Upload,
    accent: "purple",
    topicIds: ["upload-limits", "tags"],
  },
  {
    id: "ratings",
    label: "Ratings & 18+",
    intro: "Safe, sketchy, unsafe - and why a login is the age gate.",
    icon: ShieldAlert,
    accent: "orange",
    topicIds: ["content-levels", "why-login"],
  },
  {
    id: "premium-payments",
    label: "Premium & payments",
    intro: "What Premium unlocks, what is free (profile banners and GIF avatars), and the message limits.",
    icon: Crown,
    accent: "orange",
    topicIds: ["premium-features", "profile-customization", "premium-points-gifting", "message-limits"],
  },
  {
    id: "account-privacy",
    label: "Account & privacy",
    intro: "Password reset, what we store and how messages are encrypted.",
    icon: Lock,
    accent: "purple",
    topicIds: ["password", "notifications", "messages-encryption", "what-we-store", "terms-privacy"],
  },
  {
    id: "moderation",
    label: "Moderation",
    intro: "Reporting a post and appealing a decision the right way.",
    icon: Flag,
    accent: "purple",
    topicIds: ["report", "moderation-appeal"],
  },
  {
    id: "api",
    label: "API",
    intro: "Keys, documentation and the same rating rules as the site.",
    icon: Code2,
    accent: "purple",
    topicIds: ["api-overview"],
  },
  {
    id: "contact-support",
    label: "Contact & support",
    intro: "The ticket system that reaches the team.",
    icon: LifeBuoy,
    accent: "orange",
    topicIds: ["contact-ticket"],
  },
];

/** Flat lookup so sections can point at topics without re-declaring any copy. */
const topicIndex = new Map<string, Topic>(
  helpCategories.flatMap((category) => category.topics.map((topic) => [topic.id, topic])),
);

const totalTopics = helpCategories.reduce((n, category) => n + category.topics.length, 0);

/* Normalize German umlauts and case so "passwort" finds "password". */
function normalizeQuery(value: string): string {
  return value
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");
}

const sectionAccent: Record<HelpSection["accent"], string> = {
  purple:
    "border-purple-200 bg-purple-50 text-purple-600 dark:border-purple-800/50 dark:bg-purple-500/10 dark:text-purple-300",
  orange:
    "border-orange-200 bg-orange-50 text-orange-600 dark:border-orange-800/50 dark:bg-orange-500/10 dark:text-orange-300",
};

/** One answer as a collapsible card, anchored by its topic id. */
function AnswerCard({
  topic,
  isOpen,
  onToggle,
}: {
  topic: Topic;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const buttonId = `help-toggle-${topic.id}`;
  const panelId = `help-panel-${topic.id}`;

  return (
    <article
      id={topic.id}
      className={`scroll-mt-24 rounded-2xl border backdrop-blur-sm transition-colors ${
        isOpen
          ? "border-purple-300 bg-white/70 shadow-sm dark:border-purple-700/60 dark:bg-zinc-900/60"
          : "border-zinc-200 bg-white/50 hover:border-purple-300 dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-purple-800/60"
      }`}
    >
      <h3>
        <button
          type="button"
          id={buttonId}
          aria-expanded={isOpen}
          aria-controls={panelId}
          onClick={onToggle}
          className="group flex w-full items-center gap-3 rounded-2xl px-4 py-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500"
        >
          <MessageSquare
            className="h-4 w-4 shrink-0 text-purple-500 dark:text-purple-400"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 text-sm font-semibold text-zinc-900 dark:text-zinc-50">
            {topic.title}
          </span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
              isOpen
                ? "rotate-180 text-purple-500 dark:text-purple-400"
                : "text-zinc-400 group-hover:text-purple-500"
            }`}
            aria-hidden="true"
          />
        </button>
      </h3>
      <div
        id={panelId}
        role="region"
        aria-labelledby={buttonId}
        hidden={!isOpen}
        className="px-4 pb-4"
      >
        <div className="max-w-[70ch] border-t border-zinc-200 pt-3 text-sm leading-relaxed text-zinc-600 dark:border-zinc-800 dark:text-zinc-300 [&_a]:font-medium [&_a:hover]:underline [&_strong]:text-zinc-900 dark:[&_strong]:text-zinc-100">
          {topic.body}
        </div>
      </div>
    </article>
  );
}

function SupportCard() {
  const links = [
    { href: "/contact", label: "Contact ticket" },
    { href: "/rules", label: "Rules" },
    { href: "/terms", label: "Terms" },
    { href: "/premium", label: "Premium" },
    { href: "/f0ck/api", label: "API docs" },
  ];

  return (
    <section
      aria-labelledby="help-support-title"
      className="rounded-2xl border border-purple-200/70 bg-gradient-to-br from-purple-50/70 via-white to-orange-50/50 p-5 backdrop-blur-sm dark:border-purple-800/40 dark:from-purple-900/15 dark:via-zinc-900/50 dark:to-zinc-900/50 sm:p-6"
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2
            id="help-support-title"
            className="text-base font-bold text-purple-900 dark:text-purple-100"
          >
            Still not answered?
          </h2>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-purple-800/80 dark:text-purple-300/80">
            The contact ticket reaches the team directly - encrypted, with a
            ticket number you can check. Reports, appeals and privacy questions
            all go through it.
          </p>
          <nav aria-label="Related pages" className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
            {links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="rounded text-xs font-medium text-purple-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 dark:text-purple-300"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>

        <Link
          href="/contact"
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-purple-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-purple-500/20 transition-colors hover:bg-purple-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 focus-visible:ring-offset-2 dark:ring-offset-zinc-900"
        >
          <LifeBuoy className="h-4 w-4" aria-hidden="true" />
          Open a ticket
        </Link>
      </div>
    </section>
  );
}

export function HelpContent() {
  const [query, setQuery] = useState("");
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set<string>());
  const [tocOpen, setTocOpen] = useState(false);
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);

  const filteredSections = useMemo(() => {
    const terms = normalizeQuery(query)
      .split(/\s+/)
      .filter(Boolean);

    return helpSections
      .map((section) => {
        const topics = section.topicIds
          .map((id) => topicIndex.get(id))
          .filter((topic): topic is Topic => Boolean(topic))
          .filter((topic) => {
            if (terms.length === 0) return true;
            const haystack = normalizeQuery(
              [
                topic.title,
                topic.text,
                ...(topic.keywords ?? []),
                section.label,
                section.intro,
              ].join(" "),
            );
            return terms.every((term) => haystack.includes(term));
          });
        return { ...section, topics };
      })
      .filter((section) => section.topics.length > 0);
  }, [query]);

  const hitCount = filteredSections.reduce((n, section) => n + section.topics.length, 0);
  const isFiltered = query.trim().length > 0;

  // Deep links: /help#some-topic opens that answer (and clears any search).
  useEffect(() => {
    const openFromHash = () => {
      const raw = window.location.hash.replace(/^#/, "");
      if (!raw) return;
      let id = raw;
      try {
        id = decodeURIComponent(raw);
      } catch {
        // Keep the raw fragment if it is not valid percent-encoding.
      }
      if (!topicIndex.has(id)) return;
      setQuery("");
      setOpenIds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
      setPendingScrollId(id);
    };

    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, []);

  // Scroll only after the opened card is actually in the DOM.
  useEffect(() => {
    if (!pendingScrollId) return;
    document.getElementById(pendingScrollId)?.scrollIntoView({ block: "start" });
    setPendingScrollId(null);
  }, [pendingScrollId]);

  const toggleTopic = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      {/* Hero: title, one sentence, live search and the result count */}
      <header
        id="help-top"
        className="relative overflow-hidden rounded-2xl border border-zinc-200 bg-white/50 p-5 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50 sm:p-6"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-gradient-to-br from-purple-500/15 to-orange-400/10 blur-2xl"
        />
        <div className="relative">
          <h1 className="font-[family-name:var(--font-space-grotesk)] text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Help
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-600 dark:text-zinc-300">
            Short answers on accounts, uploads, ratings, Premium, privacy,
            moderation and the API.
          </p>

          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:max-w-md">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search help topics..."
                aria-label="Search help topics"
                className="w-full rounded-xl border border-zinc-200 bg-white/80 py-2.5 pl-9 pr-9 text-sm text-zinc-900 shadow-sm transition-colors placeholder:text-zinc-400 focus:border-purple-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-500/40 dark:border-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-purple-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-purple-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 dark:hover:bg-zinc-800 dark:hover:text-purple-300"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <p
              className="text-xs font-medium text-zinc-500 dark:text-zinc-400"
              aria-live="polite"
            >
              {isFiltered
                ? `${hitCount} of ${totalTopics} answers`
                : `${totalTopics} answers in ${helpSections.length} sections`}
            </p>
          </div>
        </div>
      </header>

      {hitCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white/40 p-8 text-center backdrop-blur-sm dark:border-zinc-700 dark:bg-zinc-900/40">
          <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
            Nothing matches “{query}”.
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-zinc-500 dark:text-zinc-400">
            Try a shorter word, or open a{" "}
            <Link
              href="/contact"
              className="font-medium text-purple-600 hover:underline dark:text-purple-300"
            >
              contact ticket
            </Link>{" "}
            if the answer is not here.
          </p>
          <button
            type="button"
            onClick={() => setQuery("")}
            className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-purple-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-purple-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 focus-visible:ring-offset-2 dark:ring-offset-zinc-900"
          >
            Reset search
          </button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start">
          {/* Table of contents: sticky on desktop, collapsible on mobile */}
          <aside className="lg:sticky lg:top-6 lg:self-start">
            <div className="rounded-2xl border border-zinc-200 bg-white/50 p-3 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/50 lg:p-4">
              <button
                type="button"
                onClick={() => setTocOpen((open) => !open)}
                aria-expanded={tocOpen}
                aria-controls="help-toc-list"
                className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500 transition-colors hover:text-purple-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 dark:text-zinc-400 dark:hover:text-purple-300 lg:hidden"
              >
                Categories
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${tocOpen ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>
              <p className="hidden px-1 text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500 dark:text-zinc-400 lg:block">
                Categories
              </p>
              <nav
                id="help-toc-list"
                aria-label="Help categories"
                className={`${tocOpen ? "mt-2 block" : "hidden"} lg:mt-2 lg:block`}
              >
                <ul className="space-y-0.5">
                  {filteredSections.map((section) => {
                    const Icon = section.icon;
                    return (
                      <li key={section.id}>
                        <a
                          href={`#help-${section.id}`}
                          onClick={() => setTocOpen(false)}
                          className="group flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-purple-50 hover:text-purple-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 dark:text-zinc-400 dark:hover:bg-purple-500/10 dark:hover:text-purple-300"
                        >
                          <Icon
                            className="h-3.5 w-3.5 shrink-0 text-purple-500 dark:text-purple-400"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate">{section.label}</span>
                          <span className="rounded-full bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                            {section.topics.length}
                          </span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </nav>
            </div>
          </aside>

          <div className="min-w-0 space-y-8">
            {filteredSections.map((section) => {
              const Icon = section.icon;
              return (
                <section
                  key={section.id}
                  id={`help-${section.id}`}
                  aria-labelledby={`help-${section.id}-title`}
                  className="scroll-mt-24"
                >
                  <div className="mb-3 flex items-start gap-3">
                    <span
                      className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${sectionAccent[section.accent]}`}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h2
                        id={`help-${section.id}-title`}
                        className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-50"
                      >
                        {section.label}
                      </h2>
                      <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">
                        {section.intro}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {section.topics.map((topic) => (
                      <AnswerCard
                        key={topic.id}
                        topic={topic}
                        isOpen={openIds.has(topic.id)}
                        onToggle={() => toggleTopic(topic.id)}
                      />
                    ))}
                  </div>
                </section>
              );
            })}

            <SupportCard />
          </div>
        </div>
      )}
    </div>
  );
}
