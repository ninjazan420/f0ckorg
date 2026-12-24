"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import HCaptcha from "@hcaptcha/react-hcaptcha";
import {
  CheckCircle2,
  Copy,
  Loader2,
  LifeBuoy,
  Lock,
  MessageSquare,
  Search,
  Send,
  Ticket,
} from "lucide-react";

type Category =
  | "general"
  | "bug"
  | "abuse"
  | "dmca"
  | "appeal"
  | "other";

const CATEGORIES: Array<{ value: Category; label: string; hint: string }> = [
  { value: "general", label: "General question", hint: "Features, account, site behaviour" },
  { value: "bug", label: "Bug report", hint: "Something is broken or looks wrong" },
  { value: "abuse", label: "Abuse / rule violation", hint: "CSAM, doxxing, harassment, illegal content" },
  { value: "dmca", label: "DMCA / legal takedown", hint: "Copyright or trademark removal request" },
  { value: "appeal", label: "Moderation appeal", hint: "Appeal a ban, removal or decision" },
  { value: "other", label: "Other", hint: "Anything else" },
];

const SUBJECT_MIN = 5;
const SUBJECT_MAX = 120;
const MESSAGE_MIN = 20;
const MESSAGE_MAX = 5000;

const CAPTCHA_SITE_KEY = process.env.NEXT_PUBLIC_HCAPTCHA_SITE_KEY || "";
const CAPTCHA_REQUIRED = CAPTCHA_SITE_KEY.length > 0;

const inputClass =
  "w-full p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/40 text-sm text-gray-900 dark:text-gray-100 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-purple-500/40 focus:border-purple-500/40 transition";

const labelClass =
  "block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1.5";

interface CreatedTicket {
  ticketNumber: string;
  replyToken: string;
  category: Category;
  createdAt: string;
}

interface ThreadReply {
  id: string;
  author: "reporter" | "staff";
  body: string | null;
  staffName: string | null;
  createdAt: string;
  unavailable: boolean;
}

interface TicketThread {
  subject: string | null;
  message: string | null;
  messageUnavailable: boolean;
  replies: ThreadReply[];
}

interface StatusResult {
  ticketNumber: string;
  status: "open" | "claimed" | "closed";
  statusLabel: string;
  categoryLabel: string;
  replyCount: number;
  createdAt: string | null;
  closedAt: string | null;
  canAddReply: boolean;
  thread?: TicketThread;
}

function StatusPill({ status }: { status: StatusResult["status"] }) {
  const map: Record<StatusResult["status"], string> = {
    open: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 border-yellow-500/30",
    claimed: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
    closed: "bg-gray-500/15 text-gray-600 dark:text-gray-400 border-gray-500/30",
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${map[status]}`}
    >
      {status}
    </span>
  );
}

export default function ContactTicketClient() {
  const [category, setCategory] = useState<Category>("general");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaReady, setCaptchaReady] = useState(false);
  const captchaRef = useRef<HCaptcha>(null);
  const startedAt = useRef<number>(Date.now());

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedTicket | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const [statusInput, setStatusInput] = useState("");
  const [replyTokenInput, setReplyTokenInput] = useState("");
  const [statusResult, setStatusResult] = useState<StatusResult | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusLoading, setStatusLoading] = useState(false);

  const [replyMessage, setReplyMessage] = useState("");
  const [replySubmitting, setReplySubmitting] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replySuccess, setReplySuccess] = useState<string | null>(null);

  // Same SDK-ready dance as the login form (the script is loaded in layout.tsx).
  useEffect(() => {
    if (!CAPTCHA_REQUIRED) return;
    const interval = setInterval(() => {
      if ((window as unknown as { hcaptcha?: unknown }).hcaptcha) {
        setCaptchaReady(true);
        clearInterval(interval);
      }
    }, 100);
    const timeout = setTimeout(() => {
      clearInterval(interval);
      setCaptchaReady(true);
    }, 5000);
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, []);

  const handleCaptchaVerify = useCallback((token: string) => {
    setCaptchaToken(token);
  }, []);

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };

  const lookupTicket = useCallback(async (ticketNumber: string, replyToken: string) => {
    const number = ticketNumber.trim().toUpperCase();
    const token = replyToken.trim();
    setStatusError(null);
    setStatusResult(null);
    setReplyError(null);
    setReplySuccess(null);
    setStatusLoading(true);
    try {
      const response = await fetch(
        `/api/contact/${encodeURIComponent(number)}`,
        {
          cache: "no-store",
          headers: token ? { "X-Contact-Token": token } : undefined,
        },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "No ticket with that number.");
      }
      setStatusResult(data as StatusResult);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Lookup failed.");
    } finally {
      setStatusLoading(false);
    }
  }, []);

  // Private access links use the URL fragment (#ticket=…&token=…) so the token
  // is never sent to the server in the page request or in Referer headers.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const queryParams = new URLSearchParams(window.location.search);
    const ticket =
      hashParams.get("ticket") || queryParams.get("ticket") || "";
    const token =
      hashParams.get("token") || queryParams.get("token") || "";
    if (!ticket) return;
    const normalized = ticket.trim().toUpperCase();
    setStatusInput(normalized);
    setReplyTokenInput(token);
    void lookupTicket(normalized, token);
  }, [lookupTicket]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;

    setError(null);

    if (subject.trim().length < SUBJECT_MIN) {
      setError(`The subject needs at least ${SUBJECT_MIN} characters.`);
      return;
    }
    if (message.trim().length < MESSAGE_MIN) {
      setError(
        `Please describe the issue in at least ${MESSAGE_MIN} characters so a moderator can act on it.`,
      );
      return;
    }
    if (CAPTCHA_REQUIRED && !captchaToken) {
      setError("Please complete the captcha.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          email: email.trim() || undefined,
          subject: subject.trim(),
          message: message.trim(),
          website: honeypot, // honeypot — bots fill this
          startedAt: startedAt.current,
          captchaToken: captchaToken ?? undefined,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (response.status === 429) {
          throw new Error(
            data.error ||
              "Too many tickets from this connection. Try again later or reply to an existing ticket.",
          );
        }
        throw new Error(data.error || "Could not create the ticket.");
      }

      setCreated({
        ticketNumber: data.ticketNumber,
        replyToken: data.replyToken,
        category: data.category,
        createdAt: data.createdAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unexpected error.");
      captchaRef.current?.resetCaptcha();
      setCaptchaToken(null);
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusCheck = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await lookupTicket(statusInput, replyTokenInput);
  };

  const handleReplySubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!statusResult || replySubmitting) return;
    setReplyError(null);
    setReplySuccess(null);

    const token = replyTokenInput.trim();
    if (!token) {
      setReplyError("Enter your reply token above before replying.");
      return;
    }
    const text = replyMessage.trim();
    if (text.length < MESSAGE_MIN) {
      setReplyError(`A reply must be between ${MESSAGE_MIN} and ${MESSAGE_MAX} characters.`);
      return;
    }

    setReplySubmitting(true);
    try {
      const response = await fetch(
        `/api/contact/${encodeURIComponent(statusResult.ticketNumber)}/reply`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ replyToken: token, message: text }),
        },
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Could not add your reply.");
      }
      setReplyMessage("");
      await lookupTicket(statusResult.ticketNumber, token);
      setReplySuccess("Reply sent. It is now part of the ticket thread.");
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : "Could not add your reply.");
    } finally {
      setReplySubmitting(false);
    }
  };

  if (created) {
    const privateLink =
      typeof window !== "undefined"
        ? `${window.location.origin}/contact#ticket=${encodeURIComponent(
            created.ticketNumber,
          )}&token=${encodeURIComponent(created.replyToken)}`
        : "";

    return (
      <div
        className="p-6 rounded-2xl bg-white/60 dark:bg-gray-800/50 backdrop-blur-sm border border-green-500/25 dark:border-green-500/20"
        data-testid="contact-success"
      >
        <div className="flex items-center gap-2 mb-4">
          <CheckCircle2 className="w-5 h-5 text-green-500" />
          <h2 className="text-lg font-[family-name:var(--font-space-grotesk)] font-bold text-gray-900 dark:text-gray-100">
            Ticket created
          </h2>
        </div>

        <p className="text-sm text-gray-600 dark:text-gray-400">
          Your request is in the moderation queue. A moderator reviews it and{" "}
          {email.trim() ? (
            <>
              will get back to you by e-mail at{" "}
              <strong className="text-gray-800 dark:text-gray-200">{email.trim()}</strong>.
            </>
          ) : (
            "answers inside this ticket — use your private access link below to read the reply."
          )}
        </p>

        <div className="mt-5 space-y-3">
          <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className={labelClass}>Ticket number</div>
                <div className="font-mono text-xl font-bold text-purple-600 dark:text-purple-400 tracking-wider">
                  {created.ticketNumber}
                </div>
              </div>
              <button
                type="button"
                onClick={() => copy(created.ticketNumber, "ticket")}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied === "ticket" ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="mt-2 text-[11px] text-gray-500 dark:text-gray-400">
              Keep this number. It is the public reference for status checks.
            </p>
          </div>

          <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className={labelClass}>Reply token (shown once)</div>
                <div className="font-mono text-xs text-gray-800 dark:text-gray-200 break-all">
                  {created.replyToken}
                </div>
              </div>
              <button
                type="button"
                onClick={() => copy(created.replyToken, "token")}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied === "token" ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="mt-2 text-[11px] text-gray-500 dark:text-gray-400">
              The token unlocks your ticket conversation and lets you reply. Only
              its hash is stored — there is no recovery, so save it or copy the
              private link now.
            </p>
          </div>

          {privateLink && (
            <div className="p-3 rounded-xl bg-purple-500/5 border border-purple-500/20">
              <div className={labelClass}>Private access link</div>
              <p className="font-mono text-[11px] text-gray-700 dark:text-gray-300 break-all">
                {privateLink}
              </p>
              <button
                type="button"
                onClick={() => copy(privateLink, "link")}
                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-purple-600 hover:bg-purple-700 text-white transition"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied === "link" ? "Link copied" : "Copy private link"}
              </button>
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={async () => {
              setStatusInput(created.ticketNumber);
              setReplyTokenInput(created.replyToken);
              setCreated(null);
              await lookupTicket(created.ticketNumber, created.replyToken);
            }}
            className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-sm font-medium transition-colors"
          >
            Open ticket &amp; replies
          </button>
          <button
            type="button"
            onClick={() => {
              setSubject("");
              setMessage("");
              setEmail("");
              setCreated(null);
              startedAt.current = Date.now();
            }}
            className="px-4 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-sm font-medium transition-colors"
          >
            Submit another ticket
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        className="p-6 rounded-2xl bg-white/60 dark:bg-gray-800/50 backdrop-blur-sm border border-gray-200 dark:border-gray-700/30 space-y-5"
      >
        <div>
          <label className={labelClass} htmlFor="contact-category">
            Category
          </label>
          <select
            id="contact-category"
            name="category"
            value={category}
            onChange={(e) => setCategory(e.target.value as Category)}
            className={inputClass}
          >
            {CATEGORIES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-[11px] text-gray-500 dark:text-gray-400">
            {CATEGORIES.find((c) => c.value === category)?.hint}
          </p>
        </div>

        <div>
          <label className={labelClass} htmlFor="contact-email">
            E-mail <span className="font-normal normal-case">(optional)</span>
          </label>
          <input
            id="contact-email"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            maxLength={254}
            className={inputClass}
          />
          <p className="mt-1.5 text-[11px] text-gray-500 dark:text-gray-400">
            Only used to answer you. Without an address the ticket is still
            processed — use the private access link to read replies and follow up.
          </p>
        </div>

        <div>
          <label className={labelClass} htmlFor="contact-subject">
            Subject
          </label>
          <input
            id="contact-subject"
            name="subject"
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Short summary"
            minLength={SUBJECT_MIN}
            maxLength={SUBJECT_MAX}
            required
            className={inputClass}
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="contact-message">
            Message
          </label>
          <textarea
            id="contact-message"
            name="message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={
              "What happened? Include links or post IDs where possible.\n\nFor DMCA requests: identify the work, the infringing URL and your contact details."
            }
            minLength={MESSAGE_MIN}
            maxLength={MESSAGE_MAX}
            required
            rows={8}
            className={`${inputClass} resize-y`}
          />
          <div className="mt-1 text-[11px] text-gray-500 dark:text-gray-400 text-right">
            {message.length}/{MESSAGE_MAX}
          </div>
        </div>

        {/* Honeypot: hidden from humans, irresistible for bots. */}
        <div aria-hidden="true" className="hidden">
          <label htmlFor="contact-website">Website</label>
          <input
            id="contact-website"
            name="website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </div>

        {CAPTCHA_REQUIRED && (
          <div className="flex justify-center">
            {captchaReady ? (
              <HCaptcha
                ref={captchaRef}
                sitekey={CAPTCHA_SITE_KEY}
                onVerify={handleCaptchaVerify}
                theme="dark"
              />
            ) : (
              <div className="flex items-center justify-center p-4" role="status">
                <span className="sr-only">Loading captcha…</span>
                <span className="w-5 h-5 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
                <span className="ml-2 text-sm text-gray-600 dark:text-gray-400" aria-hidden="true">
                  Loading captcha...
                </span>
              </div>
            )}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-300 text-sm"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white font-semibold text-sm transition-all shadow-lg shadow-purple-500/25 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {submitting ? (
            <span className="flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Sending...
            </span>
          ) : (
            <span className="flex items-center justify-center gap-2">
              <Ticket className="w-4 h-4" />
              Submit ticket
            </span>
          )}
        </button>

        <p className="text-[11px] text-center text-gray-500 dark:text-gray-400">
          Messages are stored encrypted. Keep your ticket number and reply token
          to read replies in the private thread. Do not include passwords or
          payment data.
        </p>
      </form>

      <form
        onSubmit={handleStatusCheck}
        className="p-5 rounded-2xl bg-white/50 dark:bg-gray-800/40 backdrop-blur-sm border border-gray-200 dark:border-gray-700/30"
      >
        <h2 className="text-xs font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-3 flex items-center gap-2">
          <LifeBuoy className="w-4 h-4" /> Ticket status &amp; replies
        </h2>
        <p className="text-xs text-gray-600 dark:text-gray-400 mb-3">
          Enter your ticket number to see whether it is still waiting, being
          worked on, or closed. Add the reply token from ticket creation to read
          the conversation and send a follow-up.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor="status-ticket-number" className={labelClass}>
              Ticket number
            </label>
            <input
              id="status-ticket-number"
              name="ticketNumber"
              value={statusInput}
              onChange={(e) => setStatusInput(e.target.value.toUpperCase())}
              placeholder="F0CK-7F3K9Q"
              maxLength={12}
              className={`${inputClass} font-mono tracking-wider`}
            />
          </div>
          <div>
            <label htmlFor="status-reply-token" className={labelClass}>
              Reply token <span className="font-normal normal-case">(optional)</span>
            </label>
            <div className="relative">
              <Lock className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <input
                id="status-reply-token"
                name="replyToken"
                value={replyTokenInput}
                onChange={(e) => setReplyTokenInput(e.target.value)}
                placeholder="Paste token to read replies"
                maxLength={200}
                autoComplete="off"
                spellCheck={false}
                className={`${inputClass} pl-8 font-mono text-xs`}
              />
            </div>
          </div>
        </div>
        <button
          type="submit"
          disabled={statusLoading || statusInput.trim().length < 6}
          className="mt-3 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-sm font-medium transition disabled:opacity-50"
        >
          {statusLoading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Search className="w-4 h-4" />
          )}
          Check ticket
        </button>

        {statusError && (
          <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">
            {statusError}
          </p>
        )}

        {statusResult && (
          <div
            className="mt-4 p-4 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700/50"
            data-testid="contact-status-result"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-mono font-bold text-purple-600 dark:text-purple-400 tracking-wider">
                {statusResult.ticketNumber}
              </span>
              <StatusPill status={statusResult.status} />
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-y-2 text-xs text-gray-600 dark:text-gray-400">
              <dt className="text-gray-500 dark:text-gray-500">Status</dt>
              <dd className="text-gray-800 dark:text-gray-200">{statusResult.statusLabel}</dd>
              <dt className="text-gray-500 dark:text-gray-500">Category</dt>
              <dd className="text-gray-800 dark:text-gray-200">{statusResult.categoryLabel}</dd>
              <dt className="text-gray-500 dark:text-gray-500">Replies</dt>
              <dd className="text-gray-800 dark:text-gray-200">{statusResult.replyCount}</dd>
              <dt className="text-gray-500 dark:text-gray-500">Created</dt>
              <dd className="text-gray-800 dark:text-gray-200">
                {statusResult.createdAt
                  ? new Date(statusResult.createdAt).toLocaleString()
                  : "—"}
              </dd>
              {statusResult.closedAt && (
                <>
                  <dt className="text-gray-500 dark:text-gray-500">Closed</dt>
                  <dd className="text-gray-800 dark:text-gray-200">
                    {new Date(statusResult.closedAt).toLocaleString()}
                  </dd>
                </>
              )}
            </dl>

            {statusResult.thread ? (
              <div className="mt-4 space-y-3 border-t border-gray-200 dark:border-gray-700/50 pt-4">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
                    Subject
                  </div>
                  <p className="text-sm font-medium text-gray-900 dark:text-gray-100 break-words">
                    {statusResult.thread.subject ?? "(unavailable)"}
                  </p>
                </div>

                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">
                    Your original message
                  </div>
                  {statusResult.thread.messageUnavailable ||
                  statusResult.thread.message === null ? (
                    <p className="text-xs text-red-600 dark:text-red-400">
                      The message could not be decrypted on the server.
                    </p>
                  ) : (
                    <p className="whitespace-pre-wrap break-words rounded-lg bg-white/70 p-3 text-sm text-gray-800 dark:bg-gray-900/40 dark:text-gray-200">
                      {statusResult.thread.message}
                    </p>
                  )}
                </div>

                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5" /> Conversation
                  </div>
                  {statusResult.thread.replies.length === 0 ? (
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      No replies yet. Staff answers will appear here.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {statusResult.thread.replies.map((reply) => (
                        <div
                          key={reply.id}
                          className={`rounded-lg border p-3 text-sm ${
                            reply.author === "staff"
                              ? "border-purple-500/25 bg-purple-500/5"
                              : "border-gray-200 bg-white/60 dark:border-gray-700/40 dark:bg-gray-900/30"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                            <span className="font-semibold">
                              {reply.author === "staff"
                                ? `Staff · ${reply.staffName ?? "Moderator"}`
                                : "You"}
                            </span>
                            <span>
                              {reply.createdAt
                                ? new Date(reply.createdAt).toLocaleString()
                                : "—"}
                            </span>
                          </div>
                          {reply.unavailable || reply.body === null ? (
                            <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                              This reply could not be decrypted.
                            </p>
                          ) : (
                            <p className="mt-1 whitespace-pre-wrap break-words text-gray-800 dark:text-gray-200">
                              {reply.body}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {statusResult.canAddReply ? (
                  <form onSubmit={handleReplySubmit} className="space-y-2 pt-1">
                    <label
                      htmlFor="contact-followup"
                      className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400"
                    >
                      Add information / reply
                    </label>
                    <textarea
                      id="contact-followup"
                      value={replyMessage}
                      onChange={(e) => setReplyMessage(e.target.value)}
                      rows={3}
                      minLength={MESSAGE_MIN}
                      maxLength={MESSAGE_MAX}
                      placeholder="Add details for the moderator…"
                      className={`${inputClass} resize-y`}
                    />
                    {replyError && (
                      <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                        {replyError}
                      </p>
                    )}
                    {replySuccess && (
                      <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
                        {replySuccess}
                      </p>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-gray-500 dark:text-gray-400">
                        {replyMessage.length}/{MESSAGE_MAX}
                      </span>
                      <button
                        type="submit"
                        disabled={replySubmitting || replyMessage.trim().length < MESSAGE_MIN}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-purple-700 disabled:opacity-50"
                      >
                        {replySubmitting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        {replySubmitting ? "Sending..." : "Send reply"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    This ticket is closed or the thread is full — replies are no
                    longer possible. Open a new ticket and reference this number if needed.
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-3 text-[11px] text-gray-500 dark:text-gray-400">
                Enter your reply token above and check again to read the full
                conversation and add a follow-up.
              </p>
            )}
          </div>
        )}
      </form>
    </div>
  );
}
