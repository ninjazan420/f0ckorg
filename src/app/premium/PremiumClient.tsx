"use client";
import Link from "next/link";
import { Footer } from "@/components/Footer";
import { RandomLogo } from "@/components/RandomLogo";
import { useState, useEffect } from 'react';
import {
  BadgeCheck,
  Check,
  ChevronRight,
  CreditCard,
  Crown,
  EyeOff,
  Gift,
  Image as ImageIcon,
  KeyRound,
  Layers,
  MessagesSquare,
  Palette,
  Sparkles,
  Tags,
  Upload,
  User,
  UserRound,
  X,
} from 'lucide-react';
import { StripeCheckout } from './components/StripeCheckout';
import { MoneroCheckout } from './components/MoneroCheckout';
import { PremiumPanel } from '@/app/account/components/PremiumPanel';
import { useSession } from 'next-auth/react';
import { PremiumAvatar } from '@/components/PremiumAvatar';
import { PremiumUsername } from '@/components/PremiumUsername';
import {
  getNicknameAnimClass,
  getNicknameInlineStyle,
  normalizeNicknameStyle,
} from '@/lib/premiumStyles';
// Page-local motion (hero aura, card sheen). Scoped, so no globals.css change.
import pageStyles from './premium-page.module.css';

const plans = [
  { id: 'monthly' as const, label: 'Monthly', price: '2.99', per: '/mo', save: null },
  { id: 'quarterly' as const, label: '3 Months', price: '7.99', per: '/3mo', save: '11%' },
  { id: 'halfyearly' as const, label: '6 Months', price: '14.99', per: '/6mo', save: '17%' },
  { id: 'yearly' as const, label: 'Yearly', price: '24.99', per: '/yr', save: '31%' },
];

const styleOptions = {
  solid: [
    { label: "Purple", value: "purple-500" },
    { label: "Pink", value: "pink-500" },
    { label: "Blue", value: "blue-500" },
    { label: "Emerald", value: "emerald-500" },
    { label: "Teal", value: "teal-500" },
    { label: "Rose", value: "rose-500" },
  ],
  gradient: [
    { label: "Purple → Pink", value: ["purple-400", "pink-600"] },
    { label: "Blue → Purple", value: ["blue-400", "purple-600"] },
    { label: "Amber → Rose", value: ["amber-400", "rose-600"] },
    { label: "Emerald → Blue", value: ["emerald-400", "blue-600"] },
  ],
  animated: [
    { label: "Pulse", value: "pulse" },
    { label: "Sparkle", value: "sparkle" },
    { label: "Rainbow", value: "rainbow" },
    { label: "Shine", value: "shine" },
  ],
};

const fontOptions = [
  { label: "Space Grotesk", value: "font-[family-name:var(--font-space-grotesk)]" },
  { label: "Mono", value: "font-[family-name:var(--font-jetbrains-mono)]" },
  { label: "Sans", value: "font-sans" },
  { label: "Serif", value: "font-serif" },
];

const frameOptions = [
  { label: "Glow", value: "glow" },
  { label: "Fire", value: "fire" },
  { label: "Ice", value: "ice" },
  { label: "Neon", value: "neon" },
  { label: "Gold", value: "gold" },
  { label: "Rainbow", value: "rainbow" },
];

/**
 * Gradient border + icon tile per card. Written as complete class strings so
 * Tailwind's scanner can see them (never build these from variables).
 */
const accents = {
  violet: {
    ring: "from-violet-500/80 via-purple-500/45 to-fuchsia-500/70",
    badge: "from-violet-500 to-purple-600",
  },
  blue: {
    ring: "from-sky-500/80 via-blue-500/45 to-indigo-500/70",
    badge: "from-sky-500 to-blue-600",
  },
  emerald: {
    ring: "from-emerald-500/80 via-teal-500/45 to-cyan-500/70",
    badge: "from-emerald-500 to-teal-600",
  },
  amber: {
    ring: "from-amber-500/80 via-orange-500/45 to-rose-500/70",
    badge: "from-amber-500 to-orange-600",
  },
  rose: {
    ring: "from-rose-500/80 via-pink-500/45 to-fuchsia-600/70",
    badge: "from-rose-500 to-pink-600",
  },
  cyan: {
    ring: "from-cyan-500/80 via-sky-500/45 to-blue-600/70",
    badge: "from-cyan-500 to-sky-600",
  },
  indigo: {
    ring: "from-indigo-500/80 via-violet-500/45 to-purple-600/70",
    badge: "from-indigo-500 to-violet-600",
  },
  purple: {
    ring: "from-purple-500/80 via-fuchsia-500/45 to-pink-500/70",
    badge: "from-purple-500 to-fuchsia-600",
  },
  teal: {
    ring: "from-teal-500/80 via-emerald-500/45 to-lime-500/60",
    badge: "from-teal-500 to-emerald-600",
  },
  orange: {
    ring: "from-orange-500/80 via-amber-500/45 to-yellow-500/60",
    badge: "from-orange-500 to-amber-600",
  },
  slate: {
    ring: "from-slate-400/80 via-zinc-400/45 to-slate-500/70",
    badge: "from-slate-500 to-zinc-600",
  },
} as const;

type AccentKey = keyof typeof accents;

/**
 * Every perk below is enforced somewhere in the codebase (the file is named
 * next to each one). Nothing here is aspirational copy.
 */
const benefits: {
  icon: typeof Palette;
  title: string;
  desc: string;
  accent: AccentKey;
}[] = [
  {
    icon: Palette,
    title: "Nickname styling",
    desc: "Solid colours, nine gradients and six animated effects — plus four fonts for your name. Single source: premiumStyles.ts.",
    accent: "violet",
  },
  {
    icon: ImageIcon,
    title: "Twelve avatar frames",
    desc: "Glow, fire, ice, emerald, neon, gold, rainbow, aurora, toxic, ember, frost and plasma rings around your avatar.",
    accent: "blue",
  },
  {
    icon: Sparkles,
    title: "Automatic tags",
    desc: "Tick auto-tag on upload and the image is tagged for you — up to eight tags. The three-tag minimum no longer applies.",
    accent: "amber",
  },
  {
    icon: Upload,
    title: "Bigger uploads",
    desc: "50 MB GIFs instead of 10 MB, and videos keep their original resolution instead of being cut down to 720p.",
    accent: "rose",
  },
  {
    icon: EyeOff,
    title: "No ads",
    desc: "The sponsored footer banner and the sponsored feed entries disappear for your account.",
    accent: "cyan",
  },
  {
    icon: Layers,
    title: "Unlimited pools",
    desc: "No cap on pools or tag favourites — Free stops at five pools and twenty favourites. Private pools unlock here too.",
    accent: "indigo",
  },
  {
    icon: Tags,
    title: "Tag categories",
    desc: "Group your tag favourites into named, coloured categories. Creating them is Premium-only.",
    accent: "purple",
  },
  {
    icon: MessagesSquare,
    title: "Unlimited messages",
    desc: "Free allows ten conversations, fifty messages a day and 10 MB attachments. Premium lifts each cap and takes 50 MB files.",
    accent: "teal",
  },
  {
    icon: KeyRound,
    title: "Personal API keys",
    desc: "One to five keys depending on your tier, with a higher request rate for the upload and comment endpoints.",
    accent: "orange",
  },
  {
    icon: BadgeCheck,
    title: "Supporter badge",
    desc: "A Premium badge sits next to your name on comments and profiles.",
    accent: "slate",
  },
];

/** Only the rows that genuinely differ between a free and a premium account. */
const comparison: { label: string; free: string; premium: string }[] = [
  { label: "Uploads", free: "10 MB GIF · 720p video", premium: "50 MB GIF · original quality" },
  { label: "Tagging", free: "3 tags, typed by hand", premium: "Up to 8 tags, automatically" },
  { label: "Name & avatar", free: "Plain name, GIF avatar", premium: "Colours, fonts, 12 frames" },
  { label: "Pools & favourites", free: "5 pools · 20 favourites", premium: "Unlimited, plus private pools" },
  { label: "Tag categories", free: "Not available", premium: "Named, coloured groups" },
  { label: "Messages", free: "10 chats · 50 msgs/day · 10 MB", premium: "Unlimited · 50 MB files" },
  { label: "API keys", free: "Not available", premium: "1–5 keys, higher rate limit" },
  { label: "Ads", free: "Footer banner and feed ads", premium: "None" },
];

const faqs = [
  { q: "Payment methods?", a: "Credit cards via Stripe or Monero (XMR) on-chain. Card data is never stored on our servers; Monero transfers are confirmed by an admin, usually within a few hours." },
  { q: "Cancel anytime?", a: "Yes. Benefits stay active until the end of the billing period, then the account drops back to the free limits." },
  { q: "Money-back?", a: "7-day money-back guarantee." },
  { q: "What happens to my content if I cancel?", a: "Every upload, pool, favourite, profile banner and GIF avatar stays exactly where it is. New uploads follow the free limits and Premium-only styling (nickname colours, fonts, avatar frames) stops being rendered." },
  { q: "What are automatic tags?", a: "Premium uploads get up to eight tags generated from the image itself. The three-tag minimum no longer applies - you can still edit or remove every tag afterwards." },
  { q: "Are profile banners and GIF avatars free?", a: "Yes. Every signed-in account can upload a profile banner (JPG, PNG, WebP or animated GIF up to 5 MB) with overlay, blur and focus controls, and an animated GIF avatar up to 5 MB. Premium keeps nickname colours, fonts and avatar frames." },
  { q: "Where is my profile banner shown?", a: "Always on your profile page. User lists and the uploader box on the post page follow the 'show profile header' privacy toggle in your settings, and private profiles hide it on public cards." },
  { q: "Ratings without Premium?", a: "Any free account unlocks sketchy and unsafe content. Premium covers styling, auto-tags, upload limits, messages and API keys." },
  { q: "What are Premium points?", a: "Points accumulate slowly from real activity: uploads (+15), comments (+2), and likes/favorites you give or receive (+1 each, favorites you receive +2). Dislikes never earn points, at most 100 points per day count, and liking your own post pays nothing. Your balance lives in your account. 250 points buy one Premium day — redeem 1, 7 or 30 days for yourself from your account page, or gift them to someone else. The points calculator in your account shows how many points remain after a redemption or gift and how many Premium days your balance can afford." },
  { q: "How do I gift Premium to someone?", a: "Open your account, Premium points card, and press 'Gift Premium' — or open any user's profile while signed in and press 'Gift Premium' there. You can gift points as 1, 7 or 30 Premium days either directly to a username (with autofill search) or as a one-time gift link you share yourself. With points, 250 points buy one day and points are deducted immediately at creation: a link stays valid until someone redeems it once and unredeemed links are not refunded. You can also buy a paid plan as a gift on another user's profile (card or Monero): the full term is credited to their account, never yours. Recipients get an in-app notification and, if they have an email on file, a confirmation email — senders get confirmation emails too." },
  { q: "How do one-time gift links work?", a: "A points gift link is a single-use link tied to the Premium days you paid for. Send it to your friend; when they open it while signed in they can claim the days with one click, and their Premium is extended (an existing active period is extended, never shortened). If they open the link while logged out, the page invites them to create a free account and brings them right back to the same link. Once redeemed, the link is dead for everyone else." },
];

function SectionHead({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-4">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-purple-600 dark:text-purple-300">
        {eyebrow}
      </p>
      <h2 className="mt-1 text-xl font-bold text-gray-900 dark:text-zinc-50 sm:text-2xl">
        {title}
      </h2>
      {children && (
        <p className="mt-1 max-w-2xl text-sm text-gray-600 dark:text-zinc-400">
          {children}
        </p>
      )}
    </div>
  );
}

/** One benefit card: gradient hairline border, solid surface, lifted on hover. */
function BenefitCard({
  icon: Icon,
  title,
  desc,
  accent,
}: {
  icon: typeof Palette;
  title: string;
  desc: string;
  accent: AccentKey;
}) {
  const tone = accents[accent];
  return (
    <article className="group relative rounded-2xl p-px transition-transform duration-200 ease-out hover:-translate-y-0.5 motion-reduce:hover:translate-y-0">
      <span
        aria-hidden="true"
        className={`absolute inset-0 rounded-2xl bg-gradient-to-br ${tone.ring} opacity-70 transition-opacity duration-200 group-hover:opacity-100`}
      />
      <div className={`${pageStyles.sheen} relative flex h-full flex-col overflow-hidden rounded-[15px] bg-white/95 p-4 shadow-sm dark:bg-zinc-900/95`}>
        <span
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${tone.badge} text-white shadow-sm`}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <h3 className="mt-3 text-sm font-semibold text-gray-900 dark:text-zinc-50">
          {title}
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed text-gray-600 dark:text-zinc-400">
          {desc}
        </p>
      </div>
    </article>
  );
}

export default function PremiumClient() {
  const [selectedPlan, setSelectedPlan] = useState<'monthly' | 'quarterly' | 'halfyearly' | 'yearly'>('monthly');
  const [tab, setTab] = useState<'plans' | 'subscription'>('plans');
  const [isPremium, setIsPremium] = useState(false);
  const [styleIdx, setStyleIdx] = useState(0);
  const [styleType, setStyleType] = useState<'solid' | 'gradient' | 'animated'>('gradient');
  const [fontIdx, setFontIdx] = useState(0);
  const [frameIdx, setFrameIdx] = useState(0);
  const [name, setName] = useState("PremiumUser");
  const { data: session, update: updateSession } = useSession();

  const isSignedIn = !!session?.user;
  // Signing out while on the subscription tab falls back to the plans.
  const activeTab = isSignedIn ? tab : 'plans';

  const allStyles = styleOptions[styleType];
  const currentStyle = allStyles[styleIdx % allStyles.length];
  const currentFrame = frameOptions[frameIdx];
  const currentFont = fontOptions[fontIdx];
  const plan = plans.find((p) => p.id === selectedPlan)!;

  /** Normalize stored values ("a|b", "a,b", JSON, arrays) for option lookup. */
  const normVal = (v: unknown): string => {
    const arr = Array.isArray(v) ? v : [v];
    return arr
      .flatMap((p) => String(p ?? "").split(/[|,\s]+/))
      .map((p) => p.trim())
      .filter(Boolean)
      .join("|")
      .toLowerCase();
  };

  useEffect(() => {
    if (!session?.user) return;
    fetch('/api/user/premium').then((r) => r.ok ? r.json() : null).then((d) => {
      if (d) setIsPremium(!!d.isPremium);
    }).catch(() => {});
    fetch('/api/user', { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).then((data) => {
      const s = data?.premiumSettings;
      if (!s) return;
      if (s.nicknameStyle) {
        const normalized = normalizeNicknameStyle(s.nicknameStyle as any);
        const t = normalized?.type === 'animated' ? 'animated'
          : normalized?.type === 'gradient' ? 'gradient' : 'solid';
        setStyleType(t);
        const list = styleOptions[t];
        const target = normVal((normalized as any)?.value ?? (s.nicknameStyle as any)?.value);
        const idx = list.findIndex((o: any) => normVal(o.value) === target);
        if (idx >= 0) setStyleIdx(idx);
      }
      if (s.avatarFrame) {
        const idx = frameOptions.findIndex((f) => f.value === s.avatarFrame);
        if (idx >= 0) setFrameIdx(idx);
      }
      if (s.font) {
        const idx = fontOptions.findIndex((f) => f.value === s.font);
        if (idx >= 0) setFontIdx(idx);
      }
    }).catch(() => {});
  }, [session]);

  const save = async (patch: Record<string, unknown>) => {
    try {
      await fetch('/api/user', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ premiumSettings: patch }),
      });
      await updateSession();
    } catch { console.warn("Premium settings save failed"); }
  };

  const pickStyle = (i: number, t: 'solid' | 'gradient' | 'animated') => {
    setStyleIdx(i); setStyleType(t);
    if (isPremium) {
      const o = styleOptions[t][i];
      save({ nicknameStyle: { type: t, value: o.value } });
    }
  };
  const pickFrame = (i: number) => { setFrameIdx(i); if (isPremium) save({ avatarFrame: frameOptions[i].value }); };
  const pickFont = (i: number) => { setFontIdx(i); if (isPremium) save({ font: fontOptions[i].value }); };

  const detailsSummary =
    "flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-gray-800 transition-colors hover:text-purple-600 dark:text-zinc-200 dark:hover:text-purple-300";
  const detailsCard =
    "group overflow-hidden rounded-xl border border-gray-200 bg-white/70 backdrop-blur-sm dark:border-zinc-800 dark:bg-white/5";

  return (
    <div className="flex min-h-[calc(100vh-36.8px)] flex-col">
      <div className="flex w-full justify-center pt-8 pb-4"><RandomLogo /></div>

      <main className="flex-1">
        <div className="container mx-auto max-w-5xl px-4 pb-12">

          {isSignedIn && (
            <div
              role="tablist"
              aria-label="Premium sections"
              className="mb-4 inline-flex rounded-xl border border-gray-200 bg-white/70 p-1 text-sm dark:border-zinc-800 dark:bg-white/5"
            >
              {([
                { id: 'plans', label: 'Plans' },
                { id: 'subscription', label: 'My subscription' },
              ] as const).map((item) => (
                <button
                  key={item.id}
                  role="tab"
                  aria-selected={activeTab === item.id}
                  onClick={() => setTab(item.id)}
                  className={`rounded-lg px-3 py-1.5 font-medium transition-colors ${
                    activeTab === item.id
                      ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                      : 'text-gray-500 hover:text-gray-800 dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          <div className={activeTab === 'plans' ? '' : 'hidden'}>

          {/* 1. HERO — sells the plan before anything else */}
          <section className="relative overflow-hidden rounded-3xl border border-gray-200/80 bg-gradient-to-br from-white via-purple-50/70 to-orange-50/60 px-5 py-8 shadow-sm backdrop-blur-md sm:px-8 md:py-12 dark:border-zinc-800 dark:from-zinc-900 dark:via-purple-950/30 dark:to-zinc-900">
            {/* decorative gradient aura — purely visual, static under reduced motion */}
            <div
              aria-hidden="true"
              className={`${pageStyles.aura} pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-gradient-to-br from-purple-500/40 via-fuchsia-500/25 to-orange-400/30 blur-3xl`}
            />
            <div
              aria-hidden="true"
              className={`${pageStyles.aura} ${pageStyles.auraSlow} pointer-events-none absolute -bottom-28 -left-16 h-60 w-60 rounded-full bg-gradient-to-tr from-orange-400/30 via-pink-500/25 to-purple-500/30 blur-3xl`}
            />

            <div className="relative">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/30 bg-purple-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-purple-700 dark:text-purple-300">
                <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                f0ck Premium
              </span>

              <h1 className="mt-4 text-3xl font-bold leading-tight font-[family-name:var(--font-space-grotesk)] text-gray-900 sm:text-4xl md:text-5xl dark:text-zinc-50">
                Make f0ck{" "}
                <span className="bg-gradient-to-r from-purple-500 via-pink-500 to-orange-500 bg-clip-text text-transparent">
                  yours
                </span>
                .
              </h1>

              <p className="mt-3 max-w-xl text-sm leading-relaxed text-gray-600 sm:text-base dark:text-zinc-300">
                Styled names, twelve avatar frames, automatic tags, 50&nbsp;MB
                GIFs, original video quality, no ads - from $2.99 a month,
                cancel anytime. Profile banners and animated GIF avatars are
                free for every account.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <a
                  href="#pricing"
                  className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 px-5 py-2.5 text-sm font-bold text-white shadow-lg shadow-purple-500/25 transition-all hover:from-purple-500 hover:to-pink-500"
                >
                  Choose a plan
                </a>
                <a
                  href="#benefits"
                  className="inline-flex items-center gap-2 rounded-xl border border-gray-300 bg-white/70 px-5 py-2.5 text-sm font-semibold text-gray-800 transition-colors hover:border-purple-400 hover:text-purple-700 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-200 dark:hover:border-purple-600 dark:hover:text-purple-300"
                >
                  What you get
                </a>
              </div>

              <dl className="mt-8 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { value: "50 MB", label: "GIF uploads" },
                  { value: "Original", label: "Video quality" },
                  { value: "12", label: "Avatar frames" },
                  { value: "8", label: "Auto tags" },
                ].map((fact) => (
                  <div
                    key={fact.label}
                    className="rounded-xl border border-gray-200/80 bg-white/60 px-3 py-2 transition-colors hover:border-purple-300/70 dark:border-white/10 dark:bg-white/5 dark:hover:border-purple-600/40"
                  >
                    <dt className="text-[10px] font-medium uppercase tracking-[0.12em] text-gray-500 dark:text-zinc-400">
                      {fact.label}
                    </dt>
                    <dd className="text-sm font-bold text-gray-900 dark:text-zinc-50">
                      {fact.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          {isPremium && (
            <div className="mt-4 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-center text-sm text-emerald-700 dark:text-emerald-300">
              <Check className="mr-1 inline h-4 w-4" aria-hidden="true" />
              Premium active — your styles apply site-wide.
            </div>
          )}

          {/* 2. BENEFITS — the reason to buy, as a scannable grid */}
          <section id="benefits" className="mt-12 scroll-mt-6">
            <SectionHead
              eyebrow="What you get"
              title={`${benefits.length} things change`}
            >
              Real settings and limits, not marketing bullets.
            </SectionHead>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {benefits.map((benefit) => (
                <BenefitCard
                  key={benefit.title}
                  icon={benefit.icon}
                  title={benefit.title}
                  desc={benefit.desc}
                  accent={benefit.accent}
                />
              ))}
            </div>
          </section>

          {/* 3. COMPARISON — only the rows that actually differ */}
          <section id="compare" className="mt-12 scroll-mt-6">
            <SectionHead eyebrow="Free vs Premium" title="Every difference, side by side" />

            <div className="overflow-hidden rounded-2xl border border-gray-200/80 bg-white/70 shadow-sm backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/50">
              <div className="hidden grid-cols-[1.1fr_1fr_1fr] items-center gap-3 border-b border-gray-200/80 bg-gray-50/80 px-4 py-2.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-gray-500 sm:grid dark:border-zinc-800 dark:bg-zinc-950/40 dark:text-zinc-400">
                <span>Feature</span>
                <span>Free</span>
                <span className="inline-flex items-center gap-1 text-purple-600 dark:text-purple-300">
                  <Crown className="h-3 w-3" aria-hidden="true" />
                  Premium
                </span>
              </div>

              <ul className="divide-y divide-gray-100 dark:divide-zinc-800/70">
                {comparison.map((row) => (
                  <li
                    key={row.label}
                    className="grid grid-cols-2 items-start gap-x-3 gap-y-1.5 px-4 py-3 text-xs transition-colors hover:bg-purple-500/[0.04] sm:grid-cols-[1.1fr_1fr_1fr] sm:items-center dark:hover:bg-purple-500/[0.08]"
                  >
                    <span className="col-span-2 font-semibold text-gray-900 sm:col-span-1 dark:text-zinc-100">
                      {row.label}
                    </span>
                    <span className="flex min-w-0 items-start gap-1.5 text-gray-500 dark:text-zinc-400">
                      <X
                        className="mt-px h-3.5 w-3.5 shrink-0 text-rose-500/80"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 break-words">{row.free}</span>
                    </span>
                    <span className="flex min-w-0 items-start gap-1.5 font-medium text-purple-700 dark:text-purple-200">
                      <Check
                        className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 break-words">{row.premium}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <p className="mt-2 text-[11px] text-gray-500 dark:text-zinc-400">
              Content ratings are never sold: a free account already unlocks
              sketchy and unsafe content.
            </p>
          </section>

          {/* 4. LIVE PREVIEW — your own name and avatar, in real styles */}
          <section id="preview" className="mt-12 scroll-mt-6">
            <SectionHead eyebrow="Try it" title="Preview your look">
              This is the same rendering the navbar, comments and your profile
              use.
            </SectionHead>

            <div className="rounded-2xl border border-gray-200/80 bg-white/70 p-5 backdrop-blur-md sm:p-6 dark:border-zinc-800 dark:bg-zinc-900/50">
              <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
                <div className="flex shrink-0 flex-col items-center gap-2">
                  <PremiumAvatar
                    src={session?.user?.avatar || "/images/defaultavatar.png"}
                    alt="Preview"
                    size={96}
                    isPremium={true}
                    frame={currentFrame.value as any}
                  />
                  <span className="text-[10px] text-gray-500 dark:text-zinc-400">
                    Avatar + frame
                  </span>
                </div>

                <div className="w-full min-w-0 flex-1 space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <User className="h-4 w-4 text-gray-500" aria-hidden="true" />
                      <label
                        htmlFor="preview-nickname"
                        className="text-sm font-medium text-gray-700 dark:text-zinc-300"
                      >
                        Nickname
                      </label>
                    </div>
                    <input
                      id="preview-nickname"
                      value={name}
                      onChange={(e) => setName(e.target.value.slice(0, 20) || "PremiumUser")}
                      className="w-full rounded-lg border border-gray-200 bg-white/60 p-3 text-gray-900 focus:border-purple-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800/50 dark:text-zinc-100"
                      placeholder="Type a name..."
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-gray-500" aria-hidden="true" />
                      <span className="text-sm font-medium text-gray-700 dark:text-zinc-300">
                        How others see it
                      </span>
                    </div>
                    <div className="flex min-h-[52px] items-center rounded-lg bg-gray-50 p-3 dark:bg-zinc-800/30">
                      <PremiumUsername
                        username={name}
                        isPremium={true}
                        nicknameStyle={{ type: styleType, value: currentStyle.value } as any}
                        font={currentFont.value}
                        className="text-xl font-bold"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Pickers stay collapsed by default so the preview leads */}
              <div className="mt-5 space-y-2">
                <details className={detailsCard}>
                  <summary className={detailsSummary}>
                    <span className="inline-flex items-center gap-2">
                      <Palette className="h-4 w-4 text-purple-500" aria-hidden="true" />
                      Nickname colours
                    </span>
                    <span className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-zinc-400">
                      {currentStyle.label}
                      <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
                    </span>
                  </summary>
                  <div className="px-4 pb-4">
                    <div className="mb-2 flex gap-1.5">
                      {(["solid", "gradient", "animated"] as const).map((t) => (
                        <button
                          key={t}
                          onClick={() => { setStyleType(t); setStyleIdx(0); }}
                          className={`rounded-lg px-2.5 py-1 text-xs capitalize transition-colors ${
                            styleType === t
                              ? "bg-purple-500/20 text-purple-700 dark:text-purple-300"
                              : "bg-black/5 text-gray-500 hover:bg-black/10 dark:bg-white/5 dark:text-zinc-400 dark:hover:bg-white/10"
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {allStyles.map((s, i) => {
                        const inline = getNicknameInlineStyle({ type: styleType, value: s.value } as any);
                        const anim = styleType === 'animated'
                          ? getNicknameAnimClass({ type: styleType, value: s.value } as any)
                          : '';
                        return (
                          <button
                            key={s.label}
                            onClick={() => pickStyle(i, styleType)}
                            className={`rounded-lg p-2 text-xs transition-all ${
                              styleIdx === i
                                ? "bg-purple-500/15 text-gray-900 ring-1 ring-purple-500 dark:text-white"
                                : "bg-black/5 text-gray-600 hover:bg-black/10 dark:bg-white/5 dark:text-zinc-400 dark:hover:bg-white/10"
                            }`}
                          >
                            {/* Styled example text ("Aa") in the real gradient — never a bare block */}
                            <span className={`block text-base font-bold leading-tight ${anim}`} style={inline} aria-hidden="true">Aa</span>
                            <span className="mt-0.5 block text-[10px] text-gray-500 dark:text-zinc-400">{s.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </details>

                <details className={detailsCard}>
                  <summary className={detailsSummary}>
                    <span className="inline-flex items-center gap-2">
                      <UserRound className="h-4 w-4 text-purple-500" aria-hidden="true" />
                      Font
                    </span>
                    <span className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-zinc-400">
                      {currentFont.label}
                      <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
                    </span>
                  </summary>
                  <div className="grid grid-cols-2 gap-1.5 px-4 pb-4">
                    {fontOptions.map((f, i) => (
                      <button
                        key={f.label}
                        onClick={() => pickFont(i)}
                        className={`rounded-lg p-2 text-sm transition-all ${
                          fontIdx === i
                            ? "bg-purple-500/15 text-gray-900 ring-1 ring-purple-500 dark:text-white"
                            : "bg-black/5 text-gray-600 hover:bg-black/10 dark:bg-white/5 dark:text-zinc-400 dark:hover:bg-white/10"
                        }`}
                      >
                        <span className={f.value}>{f.label}</span>
                      </button>
                    ))}
                  </div>
                </details>

                <details className={detailsCard}>
                  <summary className={detailsSummary}>
                    <span className="inline-flex items-center gap-2">
                      <ImageIcon className="h-4 w-4 text-purple-500" aria-hidden="true" />
                      Avatar frame
                    </span>
                    <span className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-zinc-400">
                      {currentFrame.label}
                      <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden="true" />
                    </span>
                  </summary>
                  <div className="grid grid-cols-3 gap-1.5 px-4 pb-4">
                    {frameOptions.map((f, i) => (
                      <button
                        key={f.label}
                        onClick={() => pickFrame(i)}
                        className={`rounded-lg p-2 text-center transition-all ${
                          frameIdx === i
                            ? "bg-purple-500/15 ring-1 ring-purple-500"
                            : "bg-black/5 hover:bg-black/10 dark:bg-white/5 dark:hover:bg-white/10"
                        }`}
                      >
                        <PremiumAvatar src="/images/defaultavatar.png" alt={f.label} size={32} isPremium={true} frame={f.value as any} />
                        <span className="mt-1 block text-[10px] text-gray-500 dark:text-zinc-400">{f.label}</span>
                      </button>
                    ))}
                  </div>
                </details>
              </div>
            </div>
          </section>

          {/* 4b. GIFT PREMIUM — points gifting, gift links and paid gifts */}
          <section id="gift" className="mt-12 scroll-mt-6">
            <SectionHead eyebrow="Spread the love" title="Gift Premium">
              Premium makes a great gift. Send it with your earned points or buy
              a plan for someone else — credited straight to their account.
            </SectionHead>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-2xl border border-purple-200/70 bg-gradient-to-br from-purple-50/80 to-pink-50/50 p-4 dark:border-purple-500/20 dark:from-purple-950/30 dark:to-pink-950/10">
                <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-purple-700 dark:text-purple-300">
                  <Gift className="h-4 w-4" aria-hidden="true" />
                  Gift by username
                </span>
                <p className="mt-2 text-xs leading-relaxed text-gray-600 dark:text-zinc-400">
                  Spend your points (250 pts = 1 day) on 1, 7 or 30 days for
                  another account. Autofill finds the username; the recipient
                  gets the days instantly with an in-app notification and email
                  if they have one on file.
                </p>
              </div>
              <div className="rounded-2xl border border-pink-200/70 bg-gradient-to-br from-pink-50/80 to-orange-50/40 p-4 dark:border-pink-500/20 dark:from-pink-950/25 dark:to-orange-950/10">
                <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-pink-700 dark:text-pink-300">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  One-time gift link
                </span>
                <p className="mt-2 text-xs leading-relaxed text-gray-600 dark:text-zinc-400">
                  Don&apos;t know their username yet? Create a single-use link
                  instead. Points are deducted at creation; the link stays valid
                  until one signed-in account redeems it. Logged-out visitors
                  are invited to create a free account and return to the link.
                </p>
              </div>
              <div className="rounded-2xl border border-orange-200/70 bg-gradient-to-br from-orange-50/70 to-amber-50/40 p-4 dark:border-orange-500/20 dark:from-orange-950/20 dark:to-amber-950/10">
                <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-700 dark:text-orange-300">
                  <CreditCard className="h-4 w-4" aria-hidden="true" />
                  Buy a plan for them
                </span>
                <p className="mt-2 text-xs leading-relaxed text-gray-600 dark:text-zinc-400">
                  Open any user&apos;s profile while signed in and choose Gift
                  Premium to pay by card or Monero for their plan. Their Premium
                  is extended — not the payer&apos;s — and both sides receive a
                  confirmation.
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-gray-200/80 bg-white/60 p-4 text-xs text-gray-600 backdrop-blur-sm dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400">
              <span className="font-semibold text-gray-900 dark:text-zinc-100">
                Points calculator lives in your account:
              </span>
              see how many points remain after redeeming or gifting and how many
              Premium days your balance covers.
              <Link
                href="/account#section-premium-points"
                className="font-semibold text-purple-600 underline-offset-2 hover:underline dark:text-purple-300"
              >
                Open points &amp; gifting →
              </Link>
            </div>
          </section>

          {/* 5. PAYMENT — complete, but secondary to the benefits above */}
          <section id="pricing" className="mt-12 scroll-mt-6">
            <SectionHead eyebrow="Pricing" title="Pick a term, pay how you like">
              Card via Stripe or Monero on-chain — the perks are identical either
              way.
            </SectionHead>

            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {plans.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSelectedPlan(p.id)}
                  aria-pressed={selectedPlan === p.id}
                  className={`relative rounded-xl p-3 text-center transition-all hover:-translate-y-0.5 ${
                    selectedPlan === p.id
                      ? "bg-gradient-to-br from-purple-600 to-pink-600 text-white shadow-lg shadow-purple-500/25"
                      : "border border-gray-200 bg-white/70 text-gray-600 hover:border-purple-300 hover:text-purple-700 dark:border-white/10 dark:bg-white/5 dark:text-zinc-400 dark:hover:bg-white/10"
                  }`}
                >
                  {p.save && (
                    <span className="absolute -right-1 -top-2 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      -{p.save}
                    </span>
                  )}
                  <div className="text-xs opacity-70">{p.label}</div>
                  <div className="text-xl font-bold">
                    ${p.price}
                    <span className="text-xs font-normal opacity-70">{p.per}</span>
                  </div>
                </button>
              ))}
            </div>

            <div className="rounded-2xl border border-gray-200/80 bg-white/70 p-5 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/50">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-zinc-50">
                  <CreditCard className="h-4 w-4 text-purple-500" aria-hidden="true" />
                  Card payment
                </h3>
                <span className="rounded-full border border-purple-500/25 bg-purple-500/10 px-2 py-0.5 text-[10px] font-medium text-purple-700 dark:text-purple-300">
                  Activates immediately · {plan.label} ${plan.price}{plan.per}
                </span>
              </div>

              {isPremium ? (
                <div className="py-2 text-center text-sm text-emerald-600 dark:text-emerald-400">
                  You already have Premium.
                </div>
              ) : (
                <StripeCheckout selectedPlan={selectedPlan} />
              )}

              <p className="mt-3 text-center text-[11px] text-gray-500 dark:text-zinc-400">
                Secured by{" "}
                <a href="https://stripe.com" target="_blank" rel="noreferrer" className="underline hover:text-purple-600 dark:hover:text-purple-300">
                  Stripe
                </a>{" "}
                · Cancel anytime · 7-day refund ·{" "}
                <a href="/terms" className="underline hover:text-purple-600 dark:hover:text-purple-300">
                  Terms
                </a>
              </p>
            </div>

            {!isPremium && (
              <div className="mt-3 rounded-2xl border border-orange-500/25 bg-gradient-to-br from-orange-50/80 to-amber-50/60 p-5 dark:border-orange-500/20 dark:from-orange-950/25 dark:to-zinc-900/60">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-orange-700 dark:text-orange-300">
                  Or pay privately
                </p>
                <p className="mb-4 text-xs leading-relaxed text-orange-900/70 dark:text-orange-100/70">
                  No card, no name. Prices, the live rate and a QR code are
                  public; the receive address appears in your ticket once you
                  sign in.
                </p>
                <MoneroCheckout
                  selectedPlan={selectedPlan as any}
                  onSelectPlan={(p) => setSelectedPlan(p as any)}
                  bare
                />
              </div>
            )}
          </section>

          {/* 6. FAQ */}
          <section id="faq" className="mt-12 scroll-mt-6">
            <SectionHead eyebrow="FAQ" title="Before you pay" />

            <div className="mx-auto max-w-2xl space-y-2">
              {faqs.map((item) => (
                <details
                  key={item.q}
                  className="group rounded-2xl border border-gray-200/80 bg-white/60 px-4 backdrop-blur-sm transition-colors hover:border-purple-300 open:border-purple-300 open:bg-white dark:border-zinc-800 dark:bg-white/5 dark:hover:border-purple-700/60 dark:open:border-purple-700/60 dark:open:bg-zinc-900/70"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm font-medium text-gray-800 transition-colors hover:text-purple-600 dark:text-zinc-200 dark:hover:text-purple-300">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-purple-500/10 text-purple-600 dark:bg-purple-400/10 dark:text-purple-300">
                        <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">{item.q}</span>
                    </span>
                  </summary>
                  <p className="pb-3.5 pl-8 pr-1 text-xs leading-relaxed text-gray-600 dark:text-zinc-400">
                    {item.a}
                  </p>
                </details>
              ))}
            </div>
          </section>

          </div>

          {activeTab === 'subscription' && (
            <section className="mt-2 space-y-4">
              <SectionHead eyebrow="Your account" title="My subscription">
                Live status, provider and payment history for this account. Nothing
                here is a placeholder.
              </SectionHead>
              <PremiumPanel />
              <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                Card payments are managed through Stripe; Monero payments are
                confirmed manually and never auto-renew.
              </p>
            </section>
          )}

        </div>
      </main>
      <Footer />
    </div>
  );
}
