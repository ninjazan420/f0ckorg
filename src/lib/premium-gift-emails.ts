/**
 * Premium gift e-mail builders (server-safe, no DB access).
 *
 * Every builder returns `{ subject, html, text }` and uses the shared modern
 * layout from `@/lib/email-template`. Delivery is wrapped in `sendEmail` by
 * `premium-gift-server.ts` and is strictly fail-soft: an SMTP outage must
 * never roll back a gift or burn points.
 */
import { escapeEmailHtml, renderEmailLayout } from "@/lib/email-template";

export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

function formatDate(value: Date | string | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function dayLabel(days: number): string {
  return `${days} Premium day${days === 1 ? "" : "s"}`;
}

function linkBlock(url: string): string {
  return `<div style="margin:16px 0 0 0;padding:12px 14px;border-radius:12px;background-color:#0a0a0c;border:1px solid #27272a;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12px;line-height:1.5;color:#a78bfa;word-break:break-all;">${escapeEmailHtml(url)}</div>`;
}

export function buildGiftReceivedEmail(input: {
  recipientUsername: string;
  giverName: string;
  days: number;
  endDate: Date | string | null;
  viaLink?: boolean;
}): EmailContent {
  const subject = `You received ${dayLabel(input.days)} of Premium on f0ck.org`;
  const html = renderEmailLayout({
    title: "You've been gifted Premium",
    preheader: `${input.giverName} sent you ${dayLabel(input.days)} of f0ck.org Premium.`,
    eyebrow: "Premium gift",
    intro: `Hi ${input.recipientUsername}, ${input.giverName} gifted you ${dayLabel(input.days)} of Premium${input.viaLink ? " by redeeming a gift link" : ""}.`,
    highlight: {
      label: "Gift included",
      value: dayLabel(input.days),
      note: `Your Premium is now active until ${formatDate(input.endDate)}.`,
    },
    details: [
      { label: "From", value: input.giverName },
      { label: "Premium until", value: formatDate(input.endDate) },
    ],
    cta: { label: "View your account", url: "https://f0ck.org/account#section-premium-points" },
    footnote:
      "Premium perks unlock immediately — larger uploads, custom styling, unlimited pools, unlimited messages and API keys. Any existing Premium time was extended, never shortened.",
  });
  const text = [
    `Hi ${input.recipientUsername},`,
    "",
    `${input.giverName} gifted you ${dayLabel(input.days)} of Premium on f0ck.org.`,
    `Your Premium is active until ${formatDate(input.endDate)}.`,
    "",
    "View your account: https://f0ck.org/account#section-premium-points",
  ].join("\n");
  return { subject, html, text };
}

export function buildGiftSentEmail(input: {
  giverUsername: string;
  recipientUsername: string;
  days: number;
  pointsCost: number;
  endDate: Date | string | null;
}): EmailContent {
  const subject = `Your Premium gift to @${input.recipientUsername} is active`;
  const html = renderEmailLayout({
    title: "Premium gift sent",
    preheader: `${input.recipientUsername} received ${dayLabel(input.days)} of Premium.`,
    eyebrow: "Gift confirmation",
    intro: `Hi ${input.giverUsername}, your Premium gift to @${input.recipientUsername} was delivered instantly.`,
    highlight: {
      label: "Gift delivered",
      value: `${input.recipientUsername} · ${dayLabel(input.days)}`,
      note: `Their Premium is active until ${formatDate(input.endDate)}.`,
    },
    details: [
      { label: "Recipient", value: `@${input.recipientUsername}` },
      { label: "Premium days", value: String(input.days) },
      { label: "Points spent", value: `${input.pointsCost.toLocaleString("en-US")} pts` },
      { label: "Recipient Premium until", value: formatDate(input.endDate) },
    ],
    cta: { label: "Open your points account", url: "https://f0ck.org/account#section-premium-points" },
    footnote: "Points were deducted when the gift was sent. Recipient gifts cannot be reversed.",
  });
  const text = [
    `Hi ${input.giverUsername},`,
    "",
    `Your gift of ${dayLabel(input.days)} to @${input.recipientUsername} was delivered.`,
    `Their Premium is active until ${formatDate(input.endDate)}.`,
    `Points spent: ${input.pointsCost}`,
    "",
    "Account: https://f0ck.org/account#section-premium-points",
  ].join("\n");
  return { subject, html, text };
}

export function buildGiftLinkCreatedEmail(input: {
  giverUsername: string;
  days: number;
  pointsCost: number;
  giftUrl: string;
}): EmailContent {
  const subject = `Your ${dayLabel(input.days)} Premium gift link is ready`;
  const html = renderEmailLayout({
    title: "Your gift link is ready",
    preheader: `Share your link to give ${dayLabel(input.days)} of Premium. Valid until redeemed.`,
    eyebrow: "Gift link",
    intro: `Hi ${input.giverUsername}, your one-time Premium gift link for ${dayLabel(input.days)} has been created. Send it to the person you want to spoil.`,
    highlight: { label: "Gift", value: dayLabel(input.days) },
    bodyHtml: linkBlock(input.giftUrl),
    details: [
      { label: "Points spent", value: `${input.pointsCost.toLocaleString("en-US")} pts` },
      { label: "Valid until", value: "Redeemed by one account" },
    ],
    cta: { label: "Open the gift link", url: input.giftUrl },
    footnote:
      "Points were deducted immediately, whether or not the link is redeemed. The link is single-use and can only be redeemed once by a signed-in account.",
  });
  const text = [
    `Hi ${input.giverUsername},`,
    "",
    `Your one-time Premium gift link for ${dayLabel(input.days)} is ready:`,
    input.giftUrl,
    "",
    `Points spent: ${input.pointsCost}. Valid until redeemed.`,
  ].join("\n");
  return { subject, html, text };
}

export function buildGiftRedeemedGiverEmail(input: {
  giverUsername: string;
  recipientUsername: string;
  days: number;
  endDate: Date | string | null;
}): EmailContent {
  const subject = `@${input.recipientUsername} redeemed your Premium gift`;
  const html = renderEmailLayout({
    title: "Your gift link was redeemed",
    preheader: `${input.recipientUsername} claimed ${dayLabel(input.days)} of Premium.`,
    eyebrow: "Gift redeemed",
    intro: `Hi ${input.giverUsername}, good news — @${input.recipientUsername} redeemed your Premium gift link.`,
    highlight: {
      label: "Activated",
      value: `${input.recipientUsername} · ${dayLabel(input.days)}`,
      note: `Their Premium is active until ${formatDate(input.endDate)}.`,
    },
    details: [
      { label: "Recipient", value: `@${input.recipientUsername}` },
      { label: "Premium days", value: String(input.days) },
      { label: "Recipient Premium until", value: formatDate(input.endDate) },
    ],
    footnote: "The link is now used up and cannot be redeemed again.",
  });
  const text = [
    `Hi ${input.giverUsername},`,
    "",
    `@${input.recipientUsername} redeemed your Premium gift link for ${dayLabel(input.days)}.`,
    `Their Premium is active until ${formatDate(input.endDate)}.`,
  ].join("\n");
  return { subject, html, text };
}

export function buildGiftLinkRedeemedRecipientEmail(input: {
  recipientUsername: string;
  giverName: string;
  days: number;
  endDate: Date | string | null;
}): EmailContent {
  return buildGiftReceivedEmail({
    recipientUsername: input.recipientUsername,
    giverName: input.giverName,
    days: input.days,
    endDate: input.endDate,
    viaLink: true,
  });
}

export function buildPaidGiftReceiptEmail(input: {
  giverUsername: string;
  recipientUsername: string;
  planLabel: string;
  amountLabel: string;
  providerLabel: string;
  endDate: Date | string | null;
}): EmailContent {
  const subject = `Your Premium gift for @${input.recipientUsername} is active`;
  const html = renderEmailLayout({
    title: "Payment received — gift activated",
    preheader: `${input.recipientUsername} received ${input.planLabel} of Premium.`,
    eyebrow: "Gift receipt",
    intro: `Hi ${input.giverUsername}, thanks for your purchase. Your Premium gift for @${input.recipientUsername} is now active.`,
    highlight: {
      label: "Gift delivered",
      value: `${input.recipientUsername} · ${input.planLabel}`,
      note: `Their Premium is active until ${formatDate(input.endDate)}.`,
    },
    details: [
      { label: "Recipient", value: `@${input.recipientUsername}` },
      { label: "Plan", value: input.planLabel },
      { label: "Paid", value: input.amountLabel },
      { label: "Method", value: input.providerLabel },
      { label: "Recipient Premium until", value: formatDate(input.endDate) },
    ],
    footnote: "Keep this e-mail as your gift receipt.",
  });
  const text = [
    `Hi ${input.giverUsername},`,
    "",
    `Your Premium gift for @${input.recipientUsername} (${input.planLabel}) is active.`,
    `Paid: ${input.amountLabel} via ${input.providerLabel}.`,
    `Recipient Premium until: ${formatDate(input.endDate)}.`,
  ].join("\n");
  return { subject, html, text };
}

export function buildPaidGiftReceivedEmail(input: {
  recipientUsername: string;
  giverName: string;
  planLabel: string;
  endDate: Date | string | null;
}): EmailContent {
  const subject = `You received ${input.planLabel} of Premium on f0ck.org`;
  const html = renderEmailLayout({
    title: "You've been gifted Premium",
    preheader: `${input.giverName} gifted you ${input.planLabel} of f0ck.org Premium.`,
    eyebrow: "Premium gift",
    intro: `Hi ${input.recipientUsername}, ${input.giverName} bought you ${input.planLabel} of Premium.`,
    highlight: {
      label: "Gift included",
      value: input.planLabel,
      note: `Your Premium is now active until ${formatDate(input.endDate)}.`,
    },
    details: [
      { label: "From", value: input.giverName },
      { label: "Plan", value: input.planLabel },
      { label: "Premium until", value: formatDate(input.endDate) },
    ],
    cta: { label: "View your account", url: "https://f0ck.org/account#section-premium-points" },
    footnote: "Premium perks unlock immediately. Any existing Premium time was extended, never shortened.",
  });
  const text = [
    `Hi ${input.recipientUsername},`,
    "",
    `${input.giverName} gifted you ${input.planLabel} of Premium on f0ck.org.`,
    `Your Premium is active until ${formatDate(input.endDate)}.`,
    "",
    "View your account: https://f0ck.org/account#section-premium-points",
  ].join("\n");
  return { subject, html, text };
}
