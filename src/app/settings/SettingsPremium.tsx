import { Nickname } from "./Nickname";
import Switch from "@/components/ui/Switch";
import { useState, useEffect, useCallback } from "react";
import { useSession } from "next-auth/react";
import { PREMIUM_TIERS } from "@/lib/stripe";
import { invalidatePremiumSettings } from "@/hooks/usePremiumSettings";
import { PremiumUsername } from "@/components/PremiumUsername";
import { PremiumAvatar } from "@/components/PremiumAvatar";
import {
  DEFAULT_AVATAR_FRAME,
  DEFAULT_NICK_STYLE,
  FRAME_CLASS,
  type AvatarFrameType,
} from "@/lib/premiumStyles";

export interface PremiumSettings {
  premium: {
    maxGifSize: boolean;
    keepOriginalVideoQuality: boolean;
    hideAds: boolean;
    pools: {
      enabled: boolean;
      privatePools: boolean;
    };
    tags: {
      favorites: boolean;
      customCategories: boolean;
    };
    // NOTE: notification opt-outs are NOT premium-gated. They live in
    // User.notificationSettings (see @/lib/notificationSettings) and are
    // edited under Settings → Notifications and /notifications.
    // NOTE: private messaging has no backend (no Conversation/Message
    // models, APIs, or UI) — no toggle is exposed until it is built.
  };
  nickname?: string;
  nicknameStyle?: {
    type: "solid" | "gradient" | "animated";
    value: string | string[];
  };
  avatarFrame?: AvatarFrameType;
  font?: string;
}

interface PremiumProps {
  settings: PremiumSettings;
  setSettings: (
    settings: PremiumSettings | ((prev: PremiumSettings) => PremiumSettings),
  ) => void;
  userRole: "user" | "premium" | "moderator" | "admin" | "banned";
  onSave?: (settings: any) => void;
}

interface SubscriptionInfo {
  isActive: boolean;
  plan: string;
  planLabel?: string;
  tier?: string;
  startDate: string;
  endDate?: string;
  cancelAtPeriodEnd: boolean;
  subscriptionId?: string;
  /** Live status from the subscription endpoint (7.0.0 shape). */
  status: "active" | "cancelling" | "expired" | "none";
  provider: "stripe" | "monero" | "staff" | null;
  canCancel: boolean;
  canReactivate: boolean;
}

interface ApiKeyInfo {
  id: string;
  key: string;
  name: string;
  scope: "read" | "full";
  lastUsed: string | null;
  createdAt: string;
  isActive: boolean;
  rateLimit: number;
}

type ApiKeyScopeOption = "read" | "full";

/** Minimal shape of the normalized subscription returned by the API. */
interface RawSubscription {
  status: SubscriptionInfo["status"];
  provider: SubscriptionInfo["provider"];
  plan: string | null;
  planLabel: string | null;
  startedAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  canCancel: boolean;
  canReactivate: boolean;
}

/** Normalized API subscription -> the flat shape this card renders. */
function mapSubscription(
  raw: RawSubscription | null | undefined,
  tier?: string | null,
): SubscriptionInfo | null {
  if (!raw) return null;
  const plan = raw.planLabel || raw.plan || "Premium";
  return {
    isActive: raw.status === "active" || raw.status === "cancelling",
    plan,
    planLabel: raw.planLabel || undefined,
    tier: tier || undefined,
    startDate: raw.startedAt || "",
    endDate: raw.currentPeriodEnd || undefined,
    cancelAtPeriodEnd: raw.cancelAtPeriodEnd || raw.status === "cancelling",
    status: raw.status,
    provider: raw.provider,
    canCancel: raw.canCancel,
    canReactivate: raw.canReactivate,
  };
}

const SettingRow = ({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
}) => (
  <div className="group flex items-center justify-between py-3.5 px-3 rounded-xl transition-colors duration-200 hover:bg-purple-500/5 dark:hover:bg-purple-500/5 last:border-0">
    <div className="flex flex-col gap-0.5 pr-4">
      <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
        {label}
      </span>
      {description && (
        <span className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
          {description}
        </span>
      )}
    </div>
    <Switch checked={checked} onChange={onChange} disabled={disabled} />
  </div>
);

export function SettingsPremium({
  settings,
  setSettings,
  userRole,
  onSave,
}: PremiumProps) {
  const { data: session } = useSession();
  const effectiveRole = userRole || session?.user?.role || "user";
  const [entitled, setEntitled] = useState<boolean | null>(null);
  const hasPremiumAccess =
    entitled !== null
      ? entitled
      : ["premium", "moderator", "admin"].includes(effectiveRole);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [subscriptionError, setSubscriptionError] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [apiKeys, setApiKeys] = useState<ApiKeyInfo[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyScope, setNewKeyScope] = useState<ApiKeyScopeOption>("full");
  const [isCreatingKey, setIsCreatingKey] = useState(false);
  const [isLoadingKeys, setIsLoadingKeys] = useState(false);
  const [keysError, setKeysError] = useState("");
  const [keyError, setKeyError] = useState("");
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [revealedKeyName, setRevealedKeyName] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [isRevokingAll, setIsRevokingAll] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [userAvatar, setUserAvatar] = useState<string | null>(null);

  // Default-on: Premium-User starten mit Stil statt leerem Zustand.
  useEffect(() => {
    if (!hasPremiumAccess) return;
    setSettings((prev: PremiumSettings) => {
      if (prev.nicknameStyle && prev.avatarFrame !== undefined) return prev;
      return {
        ...prev,
        nicknameStyle: prev.nicknameStyle || DEFAULT_NICK_STYLE,
        avatarFrame:
          prev.avatarFrame !== undefined && prev.avatarFrame !== null
            ? prev.avatarFrame
            : DEFAULT_AVATAR_FRAME,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPremiumAccess]);

  const effectiveApiTier =
    userRole === "admin" || userRole === "moderator"
      ? "enterprise"
      : hasPremiumAccess
        ? subscription?.tier || "basic"
        : "free";
  const apiTierConfig = PREMIUM_TIERS[effectiveApiTier];
  const maxApiKeys = apiTierConfig?.maxApiKeys ?? 0;
  const keyLimitReached = apiKeys.length >= maxApiKeys;

  const formatDateTime = (dateString: string | null) => {
    if (!dateString) return "Never";
    return new Date(dateString).toLocaleString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const fetchApiKeys = async () => {
    setIsLoadingKeys(true);
    setKeysError("");
    try {
      const res = await fetch('/api/user/api-keys');
      if (res.ok) {
        const data = await res.json();
        setApiKeys(data.keys || []);
      } else {
        const data = await res.json().catch(() => null);
        setKeysError(data?.error || "Could not load API keys.");
      }
    } catch (error) {
      console.warn('Failed to fetch API keys:', error);
      setKeysError("Could not load API keys. Check your connection and retry.");
    } finally {
      setIsLoadingKeys(false);
    }
  };

  const loadSubscription = useCallback(async () => {
    try {
      // The real subscription lives behind /api/user/premium (7.0.0 shape).
      // /api/user only reports `premium` as a boolean role flag, which is
      // why this card used to show the wrong plan and dates.
      const res = await fetch('/api/user/premium', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setEntitled(data.isPremium === true);
        setSubscription(mapSubscription(data.subscription, data.tier));
      } else if (res.status !== 401) {
        setSubscriptionError("Could not load subscription data.");
      }
      // 401 (not signed in) is not an error — the empty state below applies.
    } catch (error) {
      console.warn('Failed to fetch subscription:', error);
      setSubscriptionError("Could not load subscription data. Check your connection and retry.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const fetchAvatar = async () => {
      try {
        const res = await fetch('/api/user');
        if (res.ok) {
          const data = await res.json();
          setUserAvatar(data.avatar || null);
        }
      } catch (error) {
        console.warn('Failed to fetch avatar:', error);
      }
    };
    // One async chain so no state update runs synchronously in the effect body.
    (async () => {
      await loadSubscription();
      await fetchAvatar();
      await fetchApiKeys();
    })();
  }, [loadSubscription]);

  const handleCreateApiKey = async () => {
    if (!newKeyName.trim() || keyLimitReached) return;
    setIsCreatingKey(true);
    setKeyError("");
    try {
      const res = await fetch('/api/user/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newKeyName.trim(), scope: newKeyScope }),
      });
      const data = await res.json();
      if (res.ok) {
        setRevealedKey(data.key);
        setRevealedKeyName(data.name || newKeyName.trim());
        setCopiedKey(false);
        setNewKeyName("");
        setNewKeyScope("full");
        fetchApiKeys();
      } else {
        setKeyError(data.error || "Failed to create API key");
      }
    } catch (error) {
      setKeyError("Failed to create API key");
    } finally {
      setIsCreatingKey(false);
    }
  };

  const handleCopyRevealedKey = async () => {
    if (!revealedKey) return;
    try {
      await navigator.clipboard.writeText(revealedKey);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      setKeyError("Copy failed — select the key manually.");
    }
  };

  const handleRevokeApiKey = async (keyId: string) => {
    setRevokingId(keyId);
    try {
      const res = await fetch('/api/user/api-keys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyId }),
      });
      if (res.ok) {
        setApiKeys((prev) => prev.filter((k) => k.id !== keyId));
        setConfirmRevokeId(null);
      } else {
        const data = await res.json().catch(() => null);
        setKeysError(data?.error || "Failed to revoke API key.");
      }
    } catch (error) {
      console.warn('Failed to revoke API key:', error);
      setKeysError("Failed to revoke API key. Please retry.");
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAllKeys = async () => {
    setIsRevokingAll(true);
    try {
      for (const k of apiKeys) {
        await fetch('/api/user/api-keys', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keyId: k.id }),
        });
      }
      setApiKeys([]);
      setConfirmRevokeAll(false);
    } catch (error) {
      console.warn('Failed to revoke all API keys:', error);
      setKeysError("Some keys could not be revoked. Please retry.");
    } finally {
      setIsRevokingAll(false);
    }
  };

  const handleCancelSubscription = async () => {
    if (!confirm('Are you sure you want to cancel your subscription? You will still have access until the end of the billing period.')) return;
    setIsProcessing(true);
    setSubscriptionError("");
    try {
      const res = await fetch('/api/user/premium', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        // Re-read the live state instead of trusting the POST body.
        await loadSubscription();
      } else {
        setSubscriptionError(data?.error || "Could not cancel the subscription.");
      }
    } catch (error) {
      console.warn('Failed to cancel subscription:', error);
      setSubscriptionError("Could not cancel the subscription. Check your connection and retry.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReactivateSubscription = async () => {
    setIsProcessing(true);
    setSubscriptionError("");
    try {
      const res = await fetch('/api/user/premium', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reactivate' }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        await loadSubscription();
      } else {
        setSubscriptionError(data?.error || "Could not reactivate the subscription.");
      }
    } catch (error) {
      console.warn('Failed to reactivate subscription:', error);
      setSubscriptionError("Could not reactivate the subscription. Check your connection and retry.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSavePremiumSettings = async () => {
    setIsSaving(true);
    setSaveMessage(null);
    try {
      if (onSave) {
        onSave(settings);
      }
      const res = await fetch('/api/user', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          premiumSettings: {
            nicknameStyle: settings.nicknameStyle || null,
            avatarFrame: settings.avatarFrame || null,
            font: settings.font || null,
            hideAds: settings.premium.hideAds,
            maxGifSize: settings.premium.maxGifSize,
            keepOriginalVideoQuality: settings.premium.keepOriginalVideoQuality,
          },
        }),
      });
      if (res.ok) {
        setSaveMessage("✓ Saved!");
        invalidatePremiumSettings(session?.user?.id);
        setTimeout(() => setSaveMessage(null), 2000);
      } else {
        const data = await res.json();
        setSaveMessage(data.error || "Failed to save");
      }
    } catch (error) {
      setSaveMessage("Failed to save");
    } finally {
      setIsSaving(false);
    }
  };

  // Frame choices come from the single source of truth (`FRAME_CLASS`), so a
  // frame added there shows up here without a second list to keep in sync.
  // Newer frames have no CSS class and render through `FRAME_STYLE` inline.
  const avatarFrameChoices: Array<{
    label: string;
    value: Exclude<AvatarFrameType, null>;
  }> = [
    { label: "Purple Glow", value: "glow" },
    { label: "Fire", value: "fire" },
    { label: "Ice", value: "ice" },
    { label: "Emerald", value: "emerald" },
    { label: "Neon", value: "neon" },
    { label: "Gold", value: "gold" },
    { label: "Rainbow", value: "rainbow" },
    { label: "Aurora", value: "aurora" },
    { label: "Toxic", value: "toxic" },
    { label: "Ember", value: "ember" },
    { label: "Frost", value: "frost" },
    { label: "Plasma", value: "plasma" },
  ];

  const avatarFrameOptions = avatarFrameChoices.map((option) => ({
    ...option,
    className: FRAME_CLASS[option.value],
  }));

  const formatDate = (dateString: string) => {
    if (!dateString) return 'Unknown';
    const date = new Date(dateString);
    if (!Number.isFinite(date.getTime())) return 'Unknown';
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  };

  return (
    <div className="relative">
      {/* Monthly Plan / Subscription — always first, above everything else */}
      <div className="relative mb-5 p-4 rounded-xl bg-white/50 dark:bg-white/5 border border-green-500/20">
        <h3 className="text-sm font-bold text-green-500 mb-3 flex items-center gap-2">
          Monthly Plan
        </h3>

        {isLoading ? (
          <div className="space-y-3" aria-live="polite" aria-busy="true">
            <div className="grid grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="animate-pulse">
                  <div className="h-3 w-16 rounded bg-gray-200 dark:bg-gray-700 mb-1.5" />
                  <div className="h-4 w-24 rounded bg-gray-200 dark:bg-gray-700" />
                </div>
              ))}
            </div>
            <p className="text-xs text-gray-400">Loading subscription data...</p>
          </div>
        ) : subscriptionError ? (
          <div className="flex items-center justify-between gap-2 text-sm text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg p-3" role="alert">
            <span>{subscriptionError}</span>
            <button
              onClick={() => {
                setIsLoading(true);
                loadSubscription();
              }}
              className="shrink-0 underline hover:no-underline"
            >
              Retry
            </button>
          </div>
        ) : subscription && (hasPremiumAccess || subscription.status !== "none") ? (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <span className="text-xs text-gray-500">Plan</span>
                <div className="font-medium text-gray-900 dark:text-gray-100">{subscription.plan}</div>
              </div>
              <div>
                <span className="text-xs text-gray-500">Status</span>
                <div className="font-medium">
                  {subscription.status === "cancelling" ? (
                    <span className="text-orange-500">Cancels {subscription.endDate ? formatDate(subscription.endDate) : 'at period end'}</span>
                  ) : subscription.status === "expired" ? (
                    <span className="text-red-500">Expired</span>
                  ) : subscription.status === "active" ? (
                    <span className="text-green-500">Active</span>
                  ) : (
                    <span className="text-gray-500">Inactive</span>
                  )}
                </div>
              </div>
              {subscription.startDate && (
                <div>
                  <span className="text-xs text-gray-500">Started</span>
                  <div className="font-medium text-gray-900 dark:text-gray-100">{formatDate(subscription.startDate)}</div>
                </div>
              )}
              {subscription.endDate && (
                <div>
                  <span className="text-xs text-gray-500">
                    {subscription.status === "cancelling"
                      ? "Access ends"
                      : subscription.provider === "monero"
                        ? "Expires"
                        : "Next billing"}
                  </span>
                  <div className="font-medium text-gray-900 dark:text-gray-100">{formatDate(subscription.endDate)}</div>
                </div>
              )}
              {subscription.provider && (
                <div>
                  <span className="text-xs text-gray-500">Provider</span>
                  <div className="font-medium text-gray-900 dark:text-gray-100">
                    {subscription.provider === "stripe"
                      ? "Card · Stripe"
                      : subscription.provider === "monero"
                        ? "Monero (XMR)"
                        : "Staff access"}
                  </div>
                </div>
              )}
            </div>

            {effectiveApiTier !== "free" && PREMIUM_TIERS[effectiveApiTier] && (
              <div className="rounded-lg bg-purple-500/5 border border-purple-500/10 p-3">
                <div className="text-xs text-purple-400 font-semibold mb-1">
                  {PREMIUM_TIERS[effectiveApiTier].name} Tier Benefits
                </div>
                <div className="text-xs text-gray-500 space-y-0.5">
                  {PREMIUM_TIERS[effectiveApiTier].features.map((f) => (
                    <div key={f}>· {f}</div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {subscription.canReactivate ? (
                <button
                  onClick={handleReactivateSubscription}
                  disabled={isProcessing}
                  className="px-4 py-2 text-sm font-semibold rounded-xl bg-green-500/20 text-green-500 border border-green-500/30 hover:bg-green-500/30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isProcessing ? 'Processing...' : 'Reactivate'}
                </button>
              ) : subscription.canCancel ? (
                <button
                  onClick={handleCancelSubscription}
                  disabled={isProcessing}
                  className="px-4 py-2 text-sm font-semibold rounded-xl bg-red-500/10 text-red-500 border border-red-500/20 hover:bg-red-500/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isProcessing ? 'Processing...' : 'Cancel subscription'}
                </button>
              ) : (
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  {subscription.provider === "monero"
                    ? `No auto-renew — access ends ${formatDate(subscription.endDate || "")}.`
                    : subscription.provider === "staff"
                      ? "Provided by your staff role — nothing to cancel."
                      : "No billing subscription to manage."}
                </span>
              )}
              <a href="/premium" className="text-xs text-gray-500 dark:text-gray-400 underline hover:text-purple-500 ml-auto">
                Plan details on /premium
              </a>
            </div>
          </div>
        ) : (
          <div className="text-sm">
            <p className="text-gray-500 dark:text-gray-400">
              {hasPremiumAccess
                ? "No active subscription found for this staff account. Premium features stay enabled via your role."
                : "No active subscription. Premium unlocks larger uploads, original video quality and an ad-free experience."}
            </p>
            {!hasPremiumAccess && (
              <a
                href="/premium"
                className="inline-block mt-3 px-4 py-1.5 text-sm font-semibold rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white shadow-lg shadow-purple-500/25 transition-all duration-200"
              >
                Upgrade
              </a>
            )}
          </div>
        )}
      </div>

      <div className="relative flex items-center justify-between mb-2">
        {!hasPremiumAccess && !isLoading && !subscription && (
          <span className="text-xs text-gray-500 dark:text-gray-400">
            Style options below need Premium — <a href="/premium" className="underline hover:text-purple-500">see plans</a>
          </span>
        )}
      </div>

      {/* Live preview (sticky): shows the exact site-wide rendering */}
      {hasPremiumAccess && (
        <div className="sticky top-2 z-10 mb-5 p-4 rounded-2xl border border-purple-500/30 bg-white/85 dark:bg-zinc-900/85 backdrop-blur-md shadow-lg shadow-purple-500/10">
          <div className="flex items-center gap-4">
            <PremiumAvatar
              src={userAvatar}
              alt="Your avatar preview"
              size={56}
              isPremium={true}
              frame={settings.avatarFrame || "glow"}
            />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-purple-500 mb-0.5">
                Live Preview · applies site-wide
              </div>
              <PremiumUsername
                username={settings.nickname || "Username"}
                isPremium={true}
                nicknameStyle={settings.nicknameStyle || DEFAULT_NICK_STYLE}
                font={settings.font}
                className="text-xl font-medium"
              />
              <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                Style: <a href="/premium" className="underline hover:text-purple-500">/premium</a>
                {" · "}Identity: <a href="/account" className="underline hover:text-purple-500">/account</a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* API Keys Section */}
      {!hasPremiumAccess && (
        <div className="relative mb-5 p-4 rounded-xl bg-white/50 dark:bg-white/5 border border-blue-500/20">
          <h3 className="text-sm font-bold text-blue-500 mb-2 flex items-center gap-2">
            API Keys
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
            API keys require an active Premium subscription (or moderator/admin role).
            Moderators and admins automatically use Enterprise limits.{' '}
            <a href="/premium" className="text-blue-500 hover:text-blue-400 underline">
              Upgrade to Premium
            </a>{' '}
            or learn more in the{' '}
            <a href="/f0ck/api" className="text-blue-500 hover:text-blue-400 underline">
              API Docs
            </a>.
          </p>
        </div>
      )}
      {hasPremiumAccess && (
        <div className="relative mb-5 p-4 rounded-xl bg-white/50 dark:bg-white/5 border border-blue-500/20">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-sm font-bold text-blue-500 flex items-center gap-2">
              API Keys
            </h3>
            {apiTierConfig && (
              <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded-full">
                {apiTierConfig.name} · {apiKeys.length}/{maxApiKeys} keys · {apiTierConfig.rateLimit} req/hour
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 mb-3">
            Manage API keys for programmatic access. Use the{' '}
            <code className="bg-gray-100 dark:bg-gray-800 px-1 rounded">X-API-Key</code>{' '}
            header in requests — a valid key acts as your login and unlocks
            sketchy/unsafe content, uploads and edits without a browser session.
            Full details in the{' '}
            <a href="/f0ck/api" className="text-blue-500 hover:text-blue-400 underline">
              API Docs
            </a>.
          </p>

          {revealedKey && (
            <div className="mb-3 p-3 rounded-lg bg-green-500/10 border border-green-500/30" role="alert">
              <div className="text-xs text-green-500 font-semibold mb-1">
                Key created{revealedKeyName ? ` (“${revealedKeyName}”)` : ""} — copy it now, it won&apos;t be shown again
              </div>
              <code className="block text-xs text-gray-800 dark:text-gray-200 bg-white dark:bg-gray-900/60 border border-green-500/20 p-2 rounded break-all select-all">
                {revealedKey}
              </code>
              <div className="mt-2 flex items-center gap-2">
                <button
                  onClick={handleCopyRevealedKey}
                  className="px-3 py-1 text-xs font-semibold rounded-lg bg-green-500/20 text-green-600 dark:text-green-400 border border-green-500/30 hover:bg-green-500/30 transition-all"
                >
                  {copiedKey ? "Copied!" : "Copy to clipboard"}
                </button>
                <button
                  onClick={() => { setRevealedKey(null); setRevealedKeyName(null); setCopiedKey(false); }}
                  className="px-3 py-1 text-xs rounded-lg text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {keyError && (
            <div className="mb-3 text-xs text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg p-2" role="alert">
              {keyError}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2 mb-1">
            <input
              type="text"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="Key name (e.g. My Integration)"
              maxLength={100}
              className="flex-1 px-3 py-2 text-sm rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
              onKeyDown={(e) => e.key === 'Enter' && handleCreateApiKey()}
            />
            <select
              value={newKeyScope}
              onChange={(e) => setNewKeyScope(e.target.value as ApiKeyScopeOption)}
              aria-label="Key scope"
              title="Read-only keys are limited to GET requests; Full access also allows uploads, comments and key management."
              className="px-3 py-2 text-sm rounded-lg bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="full">Full access</option>
              <option value="read">Read-only</option>
            </select>
            <button
              onClick={handleCreateApiKey}
              disabled={isCreatingKey || !newKeyName.trim() || keyLimitReached}
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-blue-500/20 text-blue-500 border border-blue-500/30 hover:bg-blue-500/30 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isCreatingKey ? 'Creating...' : 'Create'}
            </button>
          </div>
          {keyLimitReached ? (
            <p className="text-[11px] text-orange-500 mb-3">
              Key limit reached for the {apiTierConfig?.name || effectiveApiTier} tier ({maxApiKeys} {maxApiKeys === 1 ? "key" : "keys"}). Revoke a key to create a new one, or upgrade your plan.
            </p>
          ) : (
            <p className="text-[11px] text-gray-400 mb-3">
              {newKeyScope === "read"
                ? "Read-only: key is limited to GET requests."
                : "Full access: key may also upload, comment and manage keys."}
            </p>
          )}

          {keysError && (
            <div className="mb-3 flex items-center justify-between gap-2 text-xs text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg p-2" role="alert">
              <span>{keysError}</span>
              <button onClick={fetchApiKeys} className="shrink-0 underline hover:no-underline">
                Retry
              </button>
            </div>
          )}

          {isLoadingKeys ? (
            <div className="space-y-2" aria-live="polite" aria-busy="true">
              {[0, 1].map((i) => (
                <div key={i} className="animate-pulse flex items-center justify-between p-2.5 rounded-lg bg-white/30 dark:bg-white/5 border border-gray-200/50 dark:border-white/5">
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3.5 w-32 rounded bg-gray-200 dark:bg-gray-700" />
                    <div className="h-3 w-48 rounded bg-gray-100 dark:bg-gray-800" />
                  </div>
                  <div className="h-6 w-16 rounded-lg bg-gray-200 dark:bg-gray-700" />
                </div>
              ))}
              <p className="text-xs text-gray-400 text-center py-1">Loading API keys...</p>
            </div>
          ) : apiKeys.length > 0 ? (
            <div className="space-y-2">
              {apiKeys.map((apiKey) => (
                <div key={apiKey.id} className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white/30 dark:bg-white/5 border border-gray-200/50 dark:border-white/5">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                        {apiKey.name}
                      </span>
                      <span className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded ${apiKey.scope === "read" ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-blue-500/15 text-blue-600 dark:text-blue-400"}`}>
                        {apiKey.scope === "read" ? "READ" : "FULL"}
                      </span>
                      {!apiKey.isActive && (
                        <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-500/15 text-gray-500">
                          INACTIVE
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-gray-500 space-y-0.5">
                      <div className="font-mono truncate" title="Masked key — the full key is only shown once at creation">{apiKey.key}</div>
                      <div className="flex flex-wrap gap-x-3">
                        <span>Created: {formatDateTime(apiKey.createdAt)}</span>
                        <span>Last used: {formatDateTime(apiKey.lastUsed)}</span>
                      </div>
                    </div>
                  </div>
                  {confirmRevokeId === apiKey.id ? (
                    <div className="ml-3 flex shrink-0 items-center gap-1.5">
                      <button
                        onClick={() => handleRevokeApiKey(apiKey.id)}
                        disabled={revokingId === apiKey.id}
                        className="px-3 py-1 text-xs font-semibold rounded-lg bg-red-500 text-white hover:bg-red-600 transition-all disabled:opacity-50"
                      >
                        {revokingId === apiKey.id ? "Revoking..." : "Confirm"}
                      </button>
                      <button
                        onClick={() => setConfirmRevokeId(null)}
                        disabled={revokingId === apiKey.id}
                        className="px-3 py-1 text-xs rounded-lg text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmRevokeId(apiKey.id)}
                      className="ml-3 shrink-0 px-3 py-1 text-xs font-semibold rounded-lg bg-red-500/10 text-red-500 border border-red-500/20 hover:bg-red-500/20 transition-all"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            !revealedKey && (
              <div className="text-center py-3 rounded-lg border border-dashed border-gray-300 dark:border-gray-700">
                <p className="text-xs font-medium text-gray-600 dark:text-gray-300">No API keys yet</p>
                <p className="text-[11px] text-gray-400 mt-0.5">Give your key a name above and press Create to get started.</p>
              </div>
            )
          )}

          {apiKeys.length > 0 && (
            <div className="mt-4 p-3 rounded-lg border border-red-500/30 bg-red-500/5">
              <div className="text-xs font-bold text-red-500 mb-1">Danger Zone</div>
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mb-2">
                Revoking a key immediately disables it everywhere. This cannot be undone — integrations using the key will break.
              </p>
              {confirmRevokeAll ? (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleRevokeAllKeys}
                    disabled={isRevokingAll}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-500 text-white hover:bg-red-600 transition-all disabled:opacity-50"
                  >
                    {isRevokingAll ? "Revoking..." : `Confirm — revoke all ${apiKeys.length} keys`}
                  </button>
                  <button
                    onClick={() => setConfirmRevokeAll(false)}
                    disabled={isRevokingAll}
                    className="px-3 py-1.5 text-xs rounded-lg text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setConfirmRevokeAll(true)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-500/10 text-red-500 border border-red-500/30 hover:bg-red-500/20 transition-all"
                >
                  Revoke all keys
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="divide-y divide-gray-100 dark:divide-white/5">
        <SettingRow
          label="GIF Upload Size"
          description={
            hasPremiumAccess ? "Up to 50MB" : "Up to 10MB (50MB with Premium)"
          }
          checked={settings.premium.maxGifSize}
          onChange={(e) => {
            const newVal = e.target.checked;
            setSettings((prev) => ({
              ...prev,
              premium: { ...prev.premium, maxGifSize: newVal },
            }));
          }}
          disabled={!hasPremiumAccess}
        />

        <SettingRow
          label="Original Video Quality"
          description={
            settings.premium.keepOriginalVideoQuality
              ? "Keep original resolution"
              : "Rendered down to 720p | Premium keeps original"
          }
          checked={settings.premium.keepOriginalVideoQuality}
          onChange={(e) => {
            const newVal = e.target.checked;
            setSettings((prev) => ({
              ...prev,
              premium: {
                ...prev.premium,
                keepOriginalVideoQuality: newVal,
              },
            }));
          }}
          disabled={!hasPremiumAccess}
        />

        <SettingRow
          label="Hide Advertisements"
          description="Remove all ads from the site"
          checked={settings.premium.hideAds}
          onChange={(e) => {
            const newVal = e.target.checked;
            setSettings((prev) => ({
              ...prev,
              premium: { ...prev.premium, hideAds: newVal },
            }));
          }}
          disabled={!hasPremiumAccess}
        />

        <Nickname
          settings={settings}
          setSettings={setSettings}
          hasPremiumAccess={hasPremiumAccess}
        />

        {hasPremiumAccess && (
          <>
            {/* Avatar Frame Selection */}
            <div id="premium-avatar-frame" className="p-4 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 scroll-mt-24">
              <h3 className="text-sm font-bold text-purple-600 dark:text-purple-400 mb-3">
                Avatar Frame
              </h3>
              <div className="grid grid-cols-4 gap-2">
                {avatarFrameOptions.map((option) => (
                  <button
                    key={option.value}
                    onClick={() =>
                      setSettings((prev: PremiumSettings) => ({
                        ...prev,
                        avatarFrame: prev.avatarFrame === option.value ? null : option.value,
                      }))
                    }
                    className={`p-3 rounded-xl border-2 transition-all text-center ${
                      settings.avatarFrame === option.value
                        ? "border-purple-500 bg-purple-50 dark:bg-purple-900/20"
                        : "border-gray-200 dark:border-gray-700 hover:border-purple-300"
                    }`}
                  >
                    <PremiumAvatar
                      src={userAvatar}
                      alt={option.label}
                      size={40}
                      isPremium={true}
                      frame={option.value}
                    />
                    <div className="text-[10px] text-gray-600 dark:text-gray-400 mt-1">
                      {option.label}
                    </div>
                  </button>
                ))}
                <button
                  onClick={() =>
                    setSettings((prev: PremiumSettings) => ({
                      ...prev,
                      avatarFrame: null,
                    }))
                  }
                  className={`p-3 rounded-xl border-2 transition-all text-center ${
                    settings.avatarFrame === null
                      ? "border-purple-500 bg-purple-50 dark:bg-purple-900/20"
                      : "border-gray-200 dark:border-gray-700 hover:border-purple-300"
                  }`}
                >
                  <div className="w-10 h-10 mx-auto rounded-lg bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-gray-400 text-lg">
                    &times;
                  </div>
                  <div className="text-[10px] text-gray-600 dark:text-gray-400 mt-1">
                    None
                  </div>
                </button>
              </div>
            </div>

            {/* Sticky Save */}
            <div className="sticky bottom-2 z-10 flex items-center gap-3 p-3 rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white/85 dark:bg-zinc-900/85 backdrop-blur-md">
              <button
                onClick={handleSavePremiumSettings}
                disabled={isSaving}
                className="px-6 py-2.5 text-sm font-semibold rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white shadow-lg shadow-purple-500/25 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSaving ? "Saving..." : "Save Changes"}
              </button>
              {saveMessage && (
                <span className={`text-sm ${saveMessage.includes("success") ? "text-green-500" : "text-red-500"}`}>
                  {saveMessage}
                </span>
              )}
              <span className="ml-auto hidden sm:block text-[11px] text-gray-500 dark:text-gray-400">
                Premium = style &amp; subscription · <a href="/account" className="underline hover:text-purple-500">Profile: /account</a>
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Ad Settings Panel (moved to moderation dashboard)
