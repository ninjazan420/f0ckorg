/**
 * Server-side Premium gifting (points gifts, one-time gift links and paid gifts).
 *
 * All balance mutations run under the same per-user lock as point redemption
 * (`withPremiumPointsLock`) and are backed by unique ledger/gift keys so a
 * retried request can never spend twice or grant Premium twice.
 *
 * E-mail and in-app notification delivery is strictly fail-soft after the
 * mutation commits: an SMTP outage can never roll back a gift or burn points.
 */
import mongoose from "mongoose";
import dbConnect from "@/lib/db/mongodb";
import PremiumGift from "@/models/PremiumGift";
import PremiumPointTransaction from "@/models/PremiumPointTransaction";
import User from "@/models/User";
import {
  premiumBonusMs,
  premiumEffectiveEndDate,
} from "@/lib/premium-entitlement";
import {
  PREMIUM_GIFT_ACTION,
  PREMIUM_POINT_COST_PER_DAY,
  maxAffordablePremiumDays,
} from "@/lib/premium-points";
import {
  getPointsBalance,
  withPremiumPointsLock,
} from "@/lib/premium-points-server";
import {
  PREMIUM_GIFT_ALLOWED_DAYS,
  isGiftLinkToken,
  isPremiumGiftDays,
  isPremiumGiftMode,
  paidPlanLabel,
  premiumGiftCost,
  premiumGiftInvoiceAmount,
  type PremiumGiftMode,
} from "@/lib/premium-gifts";
import {
  decryptGiftToken,
  encryptGiftToken,
  generateGiftToken,
  hashGiftToken,
} from "@/lib/premium-gift-crypto";
import { getPublicUrl } from "@/lib/public-url";
import { computePremiumEndDate } from "@/lib/monero";
import { sendEmail } from "@/lib/email";
import { NotificationService } from "@/lib/services/notificationService";
import {
  buildGiftLinkCreatedEmail,
  buildGiftLinkRedeemedRecipientEmail,
  buildGiftReceivedEmail,
  buildGiftRedeemedGiverEmail,
  buildGiftSentEmail,
  buildPaidGiftReceiptEmail,
  buildPaidGiftReceivedEmail,
  type EmailContent,
} from "@/lib/premium-gift-emails";

const DAY_MS = 24 * 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type LeanUser = {
  _id: mongoose.Types.ObjectId;
  username?: string;
  name?: string;
  email?: string;
  role?: string;
  premium?: Record<string, any> | null;
};

let indexesPromise: Promise<void> | null = null;

/** Create the gift indexes once per process (autoIndex is disabled). */
export function ensurePremiumGiftIndexesOnce(): Promise<void> {
  if (!indexesPromise) {
    indexesPromise = PremiumGift.createIndexes()
      .then(() => undefined)
      .catch((error) => {
        console.warn(
          "⚠️ Could not ensure PremiumGift indexes:",
          error instanceof Error ? error.message : "Unknown error",
        );
        indexesPromise = null;
      });
  }
  return indexesPromise;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanUsername(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 50) : "";
}

function displayName(user: Pick<LeanUser, "username" | "name">): string {
  return String(user.username || user.name || "f0ck user");
}

/** Resolve a recipient by exact username (case-insensitive). */
async function findUserByUsername(
  username: string,
): Promise<LeanUser | null> {
  if (!username) return null;
  const doc = await User.findOne({
    username: new RegExp(`^${escapeRegex(username)}$`, "i"),
  })
    .select("_id username name email role")
    .lean();
  return (doc as unknown as LeanUser | null) ?? null;
}

/** Extend a user's Premium by `days`, preserving a still-running period. */
async function extendUserPremiumDays(
  userId: mongoose.Types.ObjectId | string,
  days: number,
  now: Date = new Date(),
): Promise<{ endDate: Date; username: string; email?: string } | null> {
  const user = await User.findById(userId);
  if (!user) return null;
  if (user.role === "banned") {
    throw new GiftRecipientError("recipient_banned");
  }

  const previous = (user.premium as any)?.toObject?.() ?? user.premium ?? {};
  const currentEnd = previous.endDate ? new Date(previous.endDate) : null;
  const stripePeriodRunning = Boolean(
    previous.subscriptionId &&
      currentEnd &&
      currentEnd.getTime() > now.getTime(),
  );
  const effectiveCurrent = premiumEffectiveEndDate(previous);
  const accessRunning = Boolean(
    effectiveCurrent && effectiveCurrent.getTime() > now.getTime(),
  );

  let effectiveEnd: Date;
  let nextPremium: Record<string, any>;
  if (stripePeriodRunning) {
    // Stack on top of the running Stripe period as a bonus so renewal/update
    // events rewriting endDate can never discard gifted/points days.
    const bonusMs = premiumBonusMs(previous.bonusMs) + days * DAY_MS;
    nextPremium = {
      ...previous,
      isActive: true,
      startDate: previous.startDate ?? now,
      bonusMs,
    };
    effectiveEnd = new Date(currentEnd!.getTime() + bonusMs);
  } else {
    const base = accessRunning ? effectiveCurrent! : now;
    const newEnd = new Date(base.getTime() + days * DAY_MS);
    nextPremium = {
      ...previous,
      isActive: true,
      bonusMs: 0,
      startDate: accessRunning ? (previous.startDate ?? now) : now,
      endDate: newEnd,
    };
    effectiveEnd = newEnd;
  }

  // A grant from a paid gift / points never demotes staff roles.
  if (!["admin", "moderator", "banned"].includes(String(user.role || ""))) {
    user.role = "premium";
  }
  user.premium = nextPremium as any;
  await user.save();
  return {
    endDate: effectiveEnd,
    username: String(user.username || user.name || "user"),
    email: user.email || undefined,
  };
}

class GiftRecipientError extends Error {
  code: "recipient_banned";
  constructor(code: "recipient_banned") {
    super(code);
    this.code = code;
  }
}

function mailToUser(email: string | null | undefined, mail: EmailContent): void {
  const to = typeof email === "string" ? email.trim() : "";
  if (!EMAIL_RE.test(to)) return;
  void sendEmail({
    to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
  }).catch((error) => {
    console.warn(
      "[premium-gift] E-mail delivery failed (gift already committed):",
      error instanceof Error ? error.message : String(error),
    );
  });
}

async function notifyGift(args: {
  recipientId: string;
  content: string;
  data: Record<string, unknown>;
}): Promise<void> {
  try {
    await NotificationService.createNotification({
      recipientId: args.recipientId,
      type: "premiumGift",
      content: args.content,
      data: args.data,
    });
  } catch (error) {
    console.warn(
      "[premium-gift] In-app notification failed (gift already committed):",
      error instanceof Error ? error.message : String(error),
    );
  }
}

/* ------------------------------------------------------------------ */
/* Points gifts: direct by username or via one-time bearer link        */
/* ------------------------------------------------------------------ */

export type CreatePointsGiftReason =
  | "invalid_request"
  | "invalid_days"
  | "invalid_mode"
  | "self_gift"
  | "recipient_not_found"
  | "recipient_banned"
  | "insufficient_points"
  | "user_not_found"
  | "user_banned"
  | "error";

export interface CreatePointsGiftInput {
  giverId: string;
  mode: string;
  days: number;
  recipientUsername?: string;
  requestId: string;
}

export interface CreatePointsGiftResult {
  ok: boolean;
  reason?: CreatePointsGiftReason;
  duplicate?: boolean;
  mode?: PremiumGiftMode;
  days?: number;
  totalCost?: number;
  balanceAfter?: number;
  endDate?: string | null;
  recipient?: { id: string; username: string } | null;
  giftId?: string;
  giftUrl?: string;
  token?: string;
}

export async function createPointsGift(
  input: CreatePointsGiftInput,
): Promise<CreatePointsGiftResult> {
  const uid = typeof input.giverId === "string" ? input.giverId.trim() : "";
  const rid =
    typeof input.requestId === "string" ? input.requestId.trim() : "";
  if (!mongoose.isValidObjectId(uid) || !rid || rid.length > 80) {
    return { ok: false, reason: "invalid_request" };
  }
  if (!isPremiumGiftDays(input.days)) {
    return { ok: false, reason: "invalid_days" };
  }
  if (!isPremiumGiftMode(input.mode)) {
    return { ok: false, reason: "invalid_mode" };
  }
  const mode = input.mode;
  const days = input.days;
  const recipientName = cleanUsername(input.recipientUsername);
  if (mode === "username" && !recipientName) {
    return { ok: false, reason: "invalid_request" };
  }

  const idempotencyKey = `premium-gift:${uid}:${rid}`;
  const totalCost = premiumGiftCost(days);

  try {
    await dbConnect();
    await ensurePremiumGiftIndexesOnce();
    return await withPremiumPointsLock(uid, async () => {
      // Idempotent retry: return the exact same gift without booking again.
      const existing = await PremiumGift.findOne({ idempotencyKey })
        .select("+tokenEncrypted")
        .lean();
      if (existing) {
        const token =
          existing.mode === "link"
            ? decryptGiftToken((existing as any).tokenEncrypted ?? null)
            : null;
        return {
          ok: true,
          duplicate: true,
          mode: existing.mode as PremiumGiftMode,
          days: existing.days,
          totalCost: existing.pointsCost,
          balanceAfter: await getPointsBalance(uid),
          endDate: null,
          recipient: existing.recipientId
            ? {
                id: existing.recipientId.toString(),
                username: existing.recipientName || "",
              }
            : null,
          giftId: existing._id.toString(),
          token: token ?? undefined,
          giftUrl: token
            ? getPublicUrl(`/gift/${encodeURIComponent(token)}`)
            : undefined,
        };
      }

      // Resolve the recipient before touching the balance.
      let recipient: LeanUser | null = null;
      if (mode === "username") {
        recipient = await findUserByUsername(recipientName);
        if (!recipient) return { ok: false, reason: "recipient_not_found" };
        if (recipient._id.toString() === uid) {
          return { ok: false, reason: "self_gift" };
        }
        if (recipient.role === "banned") {
          return { ok: false, reason: "recipient_banned" };
        }
      }

      const giver = await User.findById(uid)
        .select("_id username name email role")
        .lean();
      if (!giver) return { ok: false, reason: "user_not_found" };
      if ((giver as unknown as LeanUser).role === "banned") {
        return { ok: false, reason: "user_banned" };
      }

      const balance = await getPointsBalance(uid);
      if (balance < totalCost) {
        return { ok: false, reason: "insufficient_points" };
      }

      const token = mode === "link" ? generateGiftToken() : null;
      const tokenHash = token ? hashGiftToken(token) : null;
      const tokenEncrypted = token ? encryptGiftToken(token) : null;
      const giverName = displayName(giver as unknown as LeanUser);

      let giftId: mongoose.Types.ObjectId | null = null;
      let ledgerId: mongoose.Types.ObjectId | null = null;
      try {
        const gift = await PremiumGift.create({
          source: "points",
          mode,
          status: "active",
          tokenHash: tokenHash ?? undefined,
          tokenEncrypted: tokenEncrypted ?? undefined,
          idempotencyKey,
          days,
          pointsCost: totalCost,
          paymentProvider: "points",
          createdBy: uid,
          createdByName: giverName,
          recipientId: recipient?._id ?? null,
          recipientName: recipient ? displayName(recipient) : null,
        });
        giftId = gift._id;

        const ledger = await PremiumPointTransaction.create({
          userId: uid,
          action: PREMIUM_GIFT_ACTION,
          points: -totalCost,
          relatedType: null,
          relatedId: gift._id.toString(),
          idempotencyKey,
        });
        ledgerId = ledger._id;

        if (mode === "username" && recipient) {
          // Claim the gift as redeemed BEFORE touching the recipient's
          // Premium. If extending fails, both the gift and ledger row are
          // deleted in the outer catch — never a free grant with refunded points.
          const claimed = await PremiumGift.findOneAndUpdate(
            { _id: gift._id, status: "active" },
            {
              $set: {
                status: "redeemed",
                redeemedBy: recipient._id,
                redeemedByName: displayName(recipient),
                redeemedAt: new Date(),
              },
            },
            { new: true },
          );
          if (!claimed) throw new Error("Gift claim failed");

          const granted = await extendUserPremiumDays(recipient._id, days);
          if (!granted) throw new Error("Recipient disappeared");

          const recipientId = recipient._id.toString();
          void notifyGift({
            recipientId,
            content: `🎁 ${giverName} gifted you ${days} Premium day${days === 1 ? "" : "s"}!`,
            data: {
              giftId: gift._id.toString(),
              giftRole: "gift_received",
              days,
              endDate: granted.endDate.toISOString(),
              actorName: giverName,
              actorUsername: (giver as any).username || giverName,
              actorAnonymous: false,
            },
          });
          void notifyGift({
            recipientId: uid,
            content: `🎁 Gift delivered to @${granted.username} — ${days} Premium day${days === 1 ? "" : "s"}`,
            data: {
              giftId: gift._id.toString(),
              giftRole: "gift_sent",
              days,
              recipientUsername: granted.username,
              endDate: granted.endDate.toISOString(),
            },
          });
          mailToUser(
            recipient.email,
            buildGiftReceivedEmail({
              recipientUsername: granted.username,
              giverName,
              days,
              endDate: granted.endDate,
            }),
          );
          mailToUser(
            (giver as any).email,
            buildGiftSentEmail({
              giverUsername: (giver as any).username || giverName,
              recipientUsername: granted.username,
              days,
              pointsCost: totalCost,
              endDate: granted.endDate,
            }),
          );

          return {
            ok: true,
            mode,
            days,
            totalCost,
            balanceAfter: balance - totalCost,
            endDate: granted.endDate.toISOString(),
            recipient: { id: recipientId, username: granted.username },
            giftId: gift._id.toString(),
          };
        }

        // Link mode: active until redeemed by any signed-in account.
        const giftUrl = getPublicUrl(`/gift/${encodeURIComponent(token!)}`);
        void notifyGift({
          recipientId: uid,
          content: `🎁 Your ${days}-day Premium gift link is ready to share`,
          data: {
            giftId: gift._id.toString(),
            giftRole: "gift_link_created",
            days,
          },
        });
        mailToUser(
          (giver as any).email,
          buildGiftLinkCreatedEmail({
            giverUsername: (giver as any).username || giverName,
            days,
            pointsCost: totalCost,
            giftUrl,
          }),
        );

        return {
          ok: true,
          mode,
          days,
          totalCost,
          balanceAfter: balance - totalCost,
          endDate: null,
          recipient: null,
          giftId: gift._id.toString(),
          token: token!,
          giftUrl,
        };
      } catch (error) {
        // Compensation: a failed gift never keeps the points or the record.
        if (ledgerId) {
          await PremiumPointTransaction.deleteOne({ _id: ledgerId }).catch(
            () => undefined,
          );
        }
        if (giftId) {
          await PremiumGift.deleteOne({ _id: giftId }).catch(() => undefined);
        }
        if (error instanceof GiftRecipientError) {
          return { ok: false, reason: "recipient_banned" };
        }
        throw error;
      }
    });
  } catch (error) {
    console.error("Premium gift creation failed:", error);
    return { ok: false, reason: "error" };
  }
}

/* ------------------------------------------------------------------ */
/* Link preview + redemption                                           */
/* ------------------------------------------------------------------ */

export interface GiftLinkPreview {
  valid: boolean;
  status?: "active" | "redeemed";
  days?: number;
  giverName?: string;
  cost?: number;
  redeemedAt?: string | null;
}

export async function getGiftLinkPreview(
  token: string,
): Promise<GiftLinkPreview> {
  if (!isGiftLinkToken(token)) return { valid: false };
  try {
    await dbConnect();
    await ensurePremiumGiftIndexesOnce();
    const gift = await PremiumGift.findOne({
      tokenHash: hashGiftToken(token),
      source: "points",
      mode: "link",
    }).lean();
    if (!gift) return { valid: false };
    if (gift.status === "failed") return { valid: false };
    return {
      valid: true,
      status: gift.status === "redeemed" ? "redeemed" : "active",
      days: gift.days,
      giverName: gift.createdByName,
      cost: gift.pointsCost,
      redeemedAt: gift.redeemedAt ? new Date(gift.redeemedAt).toISOString() : null,
    };
  } catch (error) {
    console.error("Gift link preview failed:", error);
    return { valid: false };
  }
}

export type RedeemGiftReason =
  | "invalid_token"
  | "not_found"
  | "already_redeemed"
  | "self_redeem"
  | "user_not_found"
  | "user_banned"
  | "error";

export interface RedeemGiftResult {
  ok: boolean;
  reason?: RedeemGiftReason;
  duplicate?: boolean;
  days?: number;
  endDate?: string;
  giverName?: string;
  recipientUsername?: string;
  giftId?: string;
}

export async function redeemGiftLink(
  token: string,
  userId: string,
): Promise<RedeemGiftResult> {
  if (!isGiftLinkToken(token)) return { ok: false, reason: "invalid_token" };
  const uid = typeof userId === "string" ? userId.trim() : "";
  if (!mongoose.isValidObjectId(uid)) {
    return { ok: false, reason: "user_not_found" };
  }
  const tokenHash = hashGiftToken(token);

  try {
    await dbConnect();
    await ensurePremiumGiftIndexesOnce();
    return await withPremiumPointsLock(`gift-token:${tokenHash}`, async () => {
      const gift = await PremiumGift.findOne({
        tokenHash,
        source: "points",
        mode: "link",
      }).lean();
      if (!gift || gift.status === "failed") {
        return { ok: false, reason: "not_found" };
      }
      if (gift.createdBy.toString() === uid) {
        return { ok: false, reason: "self_redeem" };
      }
      if (gift.status === "redeemed") {
        // A retry by the same account that already redeemed this link is a
        // success (response-loss retry), never a second grant.
        if (gift.redeemedBy?.toString() === uid) {
          return {
            ok: true,
            duplicate: true,
            days: gift.days,
            giverName: gift.createdByName,
            recipientUsername: gift.redeemedByName || undefined,
            giftId: gift._id.toString(),
          };
        }
        return { ok: false, reason: "already_redeemed" };
      }

      const recipient = await User.findById(uid)
        .select("_id username name email role")
        .lean();
      if (!recipient) return { ok: false, reason: "user_not_found" };
      if (recipient.role === "banned") {
        return { ok: false, reason: "user_banned" };
      }
      const recipientUsername = displayName(
        recipient as unknown as LeanUser,
      );

      // Atomically claim the link so two accounts cannot both redeem it.
      const claimed = await PremiumGift.findOneAndUpdate(
        { _id: gift._id, status: "active" },
        {
          $set: {
            status: "redeemed",
            redeemedBy: recipient._id,
            redeemedByName: recipientUsername,
            redeemedAt: new Date(),
          },
        },
        { new: true },
      );
      if (!claimed) return { ok: false, reason: "already_redeemed" };

      let granted: { endDate: Date; username: string; email?: string } | null =
        null;
      try {
        granted = await extendUserPremiumDays(recipient._id, gift.days);
        if (!granted) throw new Error("Recipient disappeared");
      } catch (error) {
        // Put the link back so it does not get burned without a grant.
        await PremiumGift.updateOne(
          { _id: gift._id },
          {
            $set: { status: "active" },
            $unset: { redeemedBy: "", redeemedByName: "", redeemedAt: "" },
          },
        ).catch(() => undefined);
        if (error instanceof GiftRecipientError) {
          return { ok: false, reason: "user_banned" };
        }
        throw error;
      }

      const giver = await User.findById(gift.createdBy)
        .select("_id username name email")
        .lean();
      const giverName = String(gift.createdByName || (giver as any)?.username || "Someone");
      const endDateIso = granted.endDate.toISOString();

      void notifyGift({
        recipientId: uid,
        content: `🎁 You redeemed ${gift.days} Premium day${gift.days === 1 ? "" : "s"} from ${giverName}'s gift!`,
        data: {
          giftId: gift._id.toString(),
          giftRole: "gift_received",
          days: gift.days,
          endDate: endDateIso,
          actorName: giverName,
          actorUsername: (giver as any)?.username || giverName,
          actorAnonymous: false,
        },
      });
      void notifyGift({
        recipientId: gift.createdBy.toString(),
        content: `🎁 @${granted.username} redeemed your ${gift.days}-day Premium gift link`,
        data: {
          giftId: gift._id.toString(),
          giftRole: "gift_redeemed",
          days: gift.days,
          recipientUsername: granted.username,
          endDate: endDateIso,
          actorName: granted.username,
          actorUsername: granted.username,
          actorAnonymous: false,
        },
      });

      mailToUser(
        granted.email,
        buildGiftLinkRedeemedRecipientEmail({
          recipientUsername: granted.username,
          giverName,
          days: gift.days,
          endDate: granted.endDate,
        }),
      );
      mailToUser(
        (giver as any)?.email,
        buildGiftRedeemedGiverEmail({
          giverUsername: (giver as any)?.username || giverName,
          recipientUsername: granted.username,
          days: gift.days,
          endDate: granted.endDate,
        }),
      );

      return {
        ok: true,
        days: gift.days,
        endDate: endDateIso,
        giverName,
        recipientUsername: granted.username,
        giftId: gift._id.toString(),
      };
    });
  } catch (error) {
    console.error("Premium gift link redemption failed:", error);
    return { ok: false, reason: "error" };
  }
}

/* ------------------------------------------------------------------ */
/* Paid gifts (Stripe one-time payment / Monero admin-confirmed)       */
/* ------------------------------------------------------------------ */

export type PaidGiftReason =
  | "invalid_request"
  | "giver_not_found"
  | "recipient_not_found"
  | "recipient_banned"
  | "error";

export interface PaidGiftInput {
  source: "stripe" | "monero";
  giverId: string;
  recipientId: string;
  plan: string;
  /** Stripe checkout session id or `monero:<paymentId>`. */
  paymentRef: string;
  amountUsd?: number | null;
  currency?: string | null;
}

export interface PaidGiftResult {
  ok: boolean;
  reason?: PaidGiftReason;
  duplicate?: boolean;
  giftId?: string;
  endDate?: string;
  recipientUsername?: string;
}

export async function recordPaidPremiumGift(
  input: PaidGiftInput,
): Promise<PaidGiftResult> {
  const giverId = typeof input.giverId === "string" ? input.giverId.trim() : "";
  const recipientId =
    typeof input.recipientId === "string" ? input.recipientId.trim() : "";
  const paymentRef =
    typeof input.paymentRef === "string" ? input.paymentRef.trim() : "";
  const plan = typeof input.plan === "string" ? input.plan.trim() : "";
  if (
    !mongoose.isValidObjectId(giverId) ||
    !mongoose.isValidObjectId(recipientId) ||
    giverId === recipientId ||
    !paymentRef ||
    paymentRef.length > 200 ||
    !["monthly", "quarterly", "halfyearly", "yearly"].includes(plan) ||
    (input.source !== "stripe" && input.source !== "monero")
  ) {
    return { ok: false, reason: "invalid_request" };
  }

  try {
    await dbConnect();
    await ensurePremiumGiftIndexesOnce();
    return await withPremiumPointsLock(`paid-gift:${paymentRef}`, async () => {
    const existingDoc = await PremiumGift.findOne({ paymentRef }).lean();
    let retryingExisting: any = null;
    if (existingDoc) {
      if (existingDoc.status === "redeemed") {
        return {
          ok: true,
          duplicate: true,
          giftId: existingDoc._id.toString(),
          endDate: existingDoc.redeemedAt
            ? new Date(existingDoc.redeemedAt).toISOString()
            : undefined,
          recipientUsername: existingDoc.recipientName || undefined,
        };
      }
      if (
        existingDoc.status === "failed" &&
        existingDoc.failureReason !== "credit_failed"
      ) {
        return {
          ok: false,
          reason:
            existingDoc.failureReason === "recipient_banned"
              ? "recipient_banned"
              : existingDoc.failureReason === "recipient_not_found"
                ? "recipient_not_found"
                : "error",
        };
      }
      // Active claim from a crashed delivery, or a transient credit failure:
      // retry crediting the same gift document (paymentRef stays unique).
      retryingExisting = existingDoc;
    }

    const [giverDoc, recipientDoc] = await Promise.all([
      User.findById(giverId).select("_id username name email").lean(),
      User.findById(recipientId)
        .select("_id username name email role premium")
        .lean(),
    ]);
    if (!giverDoc) return { ok: false, reason: "giver_not_found" };
    const giver = giverDoc as unknown as LeanUser;
    const giverName = displayName(giver);

    const planLabel = paidPlanLabel(plan);
    const now = new Date();

    if (!recipientDoc) {
      if (retryingExisting) {
        await PremiumGift.updateOne(
          { _id: retryingExisting._id },
          { $set: { status: "failed", failureReason: "recipient_not_found" } },
        ).catch(() => undefined);
      } else {
        await PremiumGift.create({
          source: input.source,
          mode: "username",
          status: "failed",
          failureReason: "recipient_not_found",
          days: 0,
          plan,
          pointsCost: 0,
          amountUsd: input.amountUsd ?? null,
          currency: input.currency ?? null,
          paymentProvider: input.source,
          paymentRef,
          createdBy: giverId,
          createdByName: giverName,
          recipientId,
        }).catch(() => undefined);
      }
      return { ok: false, reason: "recipient_not_found" };
    }

    const recipient = recipientDoc as unknown as LeanUser;
    if (recipient.role === "banned") {
      if (retryingExisting) {
        await PremiumGift.updateOne(
          { _id: retryingExisting._id },
          { $set: { status: "failed", failureReason: "recipient_banned" } },
        ).catch(() => undefined);
      } else {
        await PremiumGift.create({
          source: input.source,
          mode: "username",
          status: "failed",
          failureReason: "recipient_banned",
          days: 0,
          plan,
          pointsCost: 0,
          amountUsd: input.amountUsd ?? null,
          currency: input.currency ?? null,
          paymentProvider: input.source,
          paymentRef,
          createdBy: giverId,
          createdByName: giverName,
          recipientId,
          recipientName: displayName(recipient),
        }).catch(() => undefined);
      }
      return { ok: false, reason: "recipient_banned" };
    }

    // Claim the payment reference first (unique index is the real guard).
    let giftDoc: any;
    if (retryingExisting) {
      giftDoc = retryingExisting;
      await PremiumGift.updateOne(
        { _id: retryingExisting._id },
        { $set: { status: "active" }, $unset: { failureReason: "" } },
      );
    } else {
      try {
        giftDoc = await PremiumGift.create({
          source: input.source,
          mode: "username",
          status: "active",
          days: 0,
          plan,
          pointsCost: 0,
          amountUsd: input.amountUsd ?? null,
          currency: input.currency ?? null,
          paymentProvider: input.source,
          paymentRef,
          createdBy: giverId,
          createdByName: giverName,
          recipientId,
          recipientName: displayName(recipient),
        });
      } catch (error) {
        if ((error as { code?: number })?.code === 11000) {
          const raced = await PremiumGift.findOne({ paymentRef }).lean();
          if (raced && raced.status !== "failed") {
            return {
              ok: true,
              duplicate: true,
              giftId: raced._id.toString(),
              recipientUsername: raced.recipientName || undefined,
            };
          }
          return {
            ok: false,
            reason:
              raced?.failureReason === "recipient_banned"
                ? "recipient_banned"
                : raced?.failureReason === "recipient_not_found"
                  ? "recipient_not_found"
                  : "error",
          };
        }
        throw error;
      }
    }

    let endDate: Date;
    // Claim the gift as redeemed before touching the recipient's Premium so a
    // retry can never credit the same payment twice after a partial failure.
    await PremiumGift.updateOne(
      { _id: giftDoc._id },
      {
        $set: {
          status: "redeemed",
          redeemedBy: recipientId,
          redeemedByName: displayName(recipient),
          redeemedAt: now,
        },
      },
    );

    try {
      const recipientUser = await User.findById(recipientId);
      if (!recipientUser) throw new Error("Recipient disappeared");
      if (recipientUser.role === "banned") {
        throw new GiftRecipientError("recipient_banned");
      }

      const previous = (recipientUser.premium as any)?.toObject?.() ?? recipientUser.premium ?? {};
      const currentEnd = previous.endDate ? new Date(previous.endDate) : null;
      const stripePeriodRunning = Boolean(
        previous.subscriptionId &&
          currentEnd &&
          currentEnd.getTime() > now.getTime(),
      );
      const effectiveCurrent = premiumEffectiveEndDate(previous);
      const accessRunning = Boolean(
        effectiveCurrent && effectiveCurrent.getTime() > now.getTime(),
      );

      // Invoice entries follow the stored history convention: Stripe entries
      // are in minor units (cents), XMR entries are stored in XMR.
      const currency = String(
        input.currency || (input.source === "monero" ? "xmr" : "usd"),
      ).toLowerCase();
      const amountMajor =
        typeof input.amountUsd === "number" && Number.isFinite(input.amountUsd)
          ? input.amountUsd
          : 0;
      const invoiceAmount = premiumGiftInvoiceAmount(amountMajor, currency);

      const invoices = [
        ...(Array.isArray(previous.invoices) ? previous.invoices : []),
        {
          id: `${input.source}_gift_${paymentRef}`.slice(0, 200),
          amount: invoiceAmount,
          currency,
          status: "paid",
          created: now,
        },
      ];

      // A recipient with an active Stripe subscription keeps their plan and
      // cancellation schedule; the gifted plan duration is stacked as
      // `bonusMs` on top of the Stripe period so renewals cannot discard it.
      let nextPremium: Record<string, any>;
      if (stripePeriodRunning) {
        const base = currentEnd!;
        const effectiveBase =
          effectiveCurrent && effectiveCurrent.getTime() > base.getTime()
            ? effectiveCurrent
            : base;
        const newEffective = computePremiumEndDate(plan, effectiveBase);
        const bonusMs = Math.max(0, newEffective.getTime() - base.getTime());
        endDate = new Date(base.getTime() + bonusMs);
        nextPremium = {
          ...previous,
          isActive: true,
          plan: previous.plan ?? plan,
          startDate: previous.startDate ?? now,
          endDate: base,
          bonusMs,
          cancelAtPeriodEnd: previous.cancelAtPeriodEnd === true,
          invoices,
        };
      } else {
        const base = accessRunning ? effectiveCurrent! : now;
        endDate = computePremiumEndDate(plan, base);
        nextPremium = {
          ...previous,
          isActive: true,
          plan,
          startDate: accessRunning ? (previous.startDate ?? now) : now,
          endDate,
          bonusMs: 0,
          cancelAtPeriodEnd: false,
          invoices,
        };
      }

      // A paid gift upgrades a regular account to the premium role exactly
      // like Stripe/Monero self-purchases do; staff roles are preserved.
      if (!["admin", "moderator", "banned"].includes(String(recipientUser.role || ""))) {
        recipientUser.role = "premium";
      }
      recipientUser.premium = nextPremium as any;
      await recipientUser.save();
    } catch (error) {
      const isBanned = error instanceof GiftRecipientError;
      if (isBanned) {
        await PremiumGift.updateOne(
          { _id: giftDoc._id },
          { $set: { status: "failed", failureReason: "recipient_banned" } },
        ).catch(() => undefined);
        return { ok: false, reason: "recipient_banned" };
      }
      // Transient failure: release the claim so a retry can safely re-credit.
      await PremiumGift.updateOne(
        { _id: giftDoc._id },
        {
          $set: { status: "active" },
          $unset: { redeemedBy: "", redeemedByName: "", redeemedAt: "" },
        },
      ).catch(() => undefined);
      throw error;
    }

    const recipientUsername = displayName(recipient);
    const endDateIso = endDate.toISOString();
    const providerLabel = input.source === "monero" ? "Monero (XMR)" : "Card (Stripe)";
    const amountLabel =
      typeof input.amountUsd === "number" && Number.isFinite(input.amountUsd)
        ? input.source === "monero"
          ? `${input.amountUsd.toFixed(6).replace(/0+$/, "").replace(/\.$/, "")} XMR`
          : `$${input.amountUsd.toFixed(2)}`
        : "";

    void notifyGift({
      recipientId,
      content: `🎁 ${giverName} gifted you ${planLabel} of Premium!`,
      data: {
        giftId: giftDoc._id.toString(),
        giftRole: "gift_received",
        plan,
        planLabel,
        endDate: endDateIso,
        actorName: giverName,
        actorUsername: giver.username || giverName,
        actorAnonymous: false,
      },
    });
    void notifyGift({
      recipientId: giverId,
      content: `🎁 Your Premium gift for @${recipientUsername} (${planLabel}) is active`,
      data: {
        giftId: giftDoc._id.toString(),
        giftRole: "gift_sent",
        plan,
        planLabel,
        recipientUsername,
        endDate: endDateIso,
      },
    });

    mailToUser(
      recipient.email,
      buildPaidGiftReceivedEmail({
        recipientUsername,
        giverName,
        planLabel,
        endDate,
      }),
    );
    mailToUser(
      giver.email,
      buildPaidGiftReceiptEmail({
        giverUsername: giver.username || giverName,
        recipientUsername,
        planLabel,
        amountLabel: amountLabel || "—",
        providerLabel,
        endDate,
      }),
    );

    return {
      ok: true,
      giftId: giftDoc._id.toString(),
      endDate: endDateIso,
      recipientUsername,
    };
    });
  } catch (error) {
    console.error("Paid Premium gift processing failed:", error);
    return { ok: false, reason: "error" };
  }
}

/** Preview helper used by the calculator UI. */
export function giftCalculator(balance: number, days?: number): {
  maxDays: number;
  maxCost: number;
  cost?: number;
  balanceAfter?: number;
  affordable?: boolean;
} {
  const whole = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
  const maxDays = maxAffordablePremiumDays(whole);
  if (!days || !PREMIUM_GIFT_ALLOWED_DAYS.includes(days as any)) {
    return { maxDays, maxCost: maxDays * PREMIUM_POINT_COST_PER_DAY };
  }
  const cost = premiumGiftCost(days);
  return {
    maxDays,
    maxCost: maxDays * PREMIUM_POINT_COST_PER_DAY,
    cost,
    balanceAfter: whole - cost,
    affordable: whole >= cost,
  };
}
