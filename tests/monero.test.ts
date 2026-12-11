import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  DEFAULT_USD_PER_XMR,
  MONERO_PLANS,
  MONERO_PLAN_IDS,
  XMR_URI_DECIMALS,
  buildMoneroUri,
  computePaymentExpiry,
  computePremiumEndDate,
  extractUsdRate,
  formatXmr,
  getMoneroWalletAddress,
  isMoneroPlanId,
  isValidMoneroAddress,
  isValidMoneroKey,
  isValidMoneroReceiveAddress,
  isValidMoneroTxHash,
  keccak256,
  parseMoneroRatesJson,
  piconeroToXmr,
  readMoneroKeyEnvironment,
  resetMoneroRateCache,
  resolveMoneroPricing,
  usdToXmr,
  validateMoneroAddress,
  xmrToPiconero,
} from "@/lib/monero";
import { PREMIUM_PLANS } from "@/lib/stripe";

// VALID_ADDRESS and INTEGRATED_ADDRESS are the published example vectors from
// the official Monero docs (docs.getmonero.org/public-address/): the standard
// address decodes to 12 || eda9fe8d... || 3076a02b... || a57120a3, the
// integrated one carries the same key material plus a payment id and its
// checksum covers all 73 bytes in front of it. These are REAL addresses, so
// a validator that hashes the wrong byte range fails on them.
const VALID_ADDRESS =
  "4AdUndXHHZ6cfufTMvppY6JwXNouMBzSkbLYfpAV5Usx3skxNgYeYTRj5UzqtReoS44qo9mtmXCqY45DJ852K5Jv2684Rge";
const INTEGRATED_ADDRESS =
  "4LL9oSLmtpccfufTMvppY6JwXNouMBzSkbLYfpAV5Usx3skxNgYeYTRj5UzqtReoS44qo9mtmXCqY45DJ852K5Jv2bYXZKKQePHES9khPK";
// Synthetic but checksum-consistent vectors (built with the same keccak rule
// the docs describe) so the subaddress prefix and the testnet path are
// covered too. They follow the standard 95-char shape only.
const SUBADDRESS =
  "8ADPbYr7RejbFpMrKW1vzXbFpMrKW1vzXbFpMrKW1vzXbFrZqBiwVf2bRZEqzYS6vYbRZEqzYS6vYbRZEqzYS6vYQET6R79";
const ADDRESS_B =
  "48jjbTQaFwpYQFQwsnw2AEYQFQwsnw2AEYQFQwsnw2AEYQHcvk1rapjYZzHwYqMC6FYZzHwYqMC6FYZzHwYqMC6FNJjuryM";
const TESTNET_ADDRESS =
  "A2sKkbDdqSvjpXCZedGfVQjpXCZedGfVQjpXCZedGfVQjpLAfKWerAuiypobHRBoqKiypobHRBoqKiypobHRBoqKVKRq8ag";
/** The operator's public receive address, exactly as it sits in .env.local. */
const OPERATOR_ADDRESS =
  "44JrmvcCbrR2hRZDE849h7Y59FMR61WChZuu6GfewgAiBuZVvHhLu7RVqsGFHezUbp8fiZv8TmYy9MGFDKcAmz1vLJ6gW7D";

const LIVE_RESPONSE = {
  monero: { usd: 165.4 },
};

function jsonResponse(payload: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => payload,
  } as unknown as Response;
}

beforeEach(() => {
  resetMoneroRateCache();
});

describe("Monero plan catalogue", () => {
  it("matches the Stripe plan ids and USD prices (single product, two rails)", () => {
    for (const plan of MONERO_PLANS) {
      const stripePlan = PREMIUM_PLANS[plan.id];
      expect(stripePlan, `missing Stripe plan for ${plan.id}`).toBeDefined();
      expect(Number(stripePlan.price)).toBe(plan.usd);
    }
  });

  it("covers exactly the four plans in the documented order", () => {
    expect(MONERO_PLAN_IDS).toEqual([
      "monthly",
      "quarterly",
      "halfyearly",
      "yearly",
    ]);
  });

  it("maps each plan to the right premium duration in months", () => {
    expect(MONERO_PLANS.map((p) => p.months)).toEqual([1, 3, 6, 12]);
  });

  it("recognises valid plan ids and rejects everything else", () => {
    expect(isMoneroPlanId("monthly")).toBe(true);
    expect(isMoneroPlanId("yearly")).toBe(true);
    expect(isMoneroPlanId("weekly")).toBe(false);
    expect(isMoneroPlanId("")).toBe(false);
    expect(isMoneroPlanId(null)).toBe(false);
    expect(isMoneroPlanId(7)).toBe(false);
  });
});

describe("Monero address / tx hash validation", () => {
  it("accepts mainnet addresses with a valid Keccak checksum", () => {
    expect(isValidMoneroAddress(VALID_ADDRESS)).toBe(true);
    expect(isValidMoneroAddress(` ${VALID_ADDRESS} `)).toBe(true);
    expect(isValidMoneroAddress(SUBADDRESS)).toBe(true);
    expect(isValidMoneroAddress(INTEGRATED_ADDRESS)).toBe(true);
    // The operator's real receive address must validate, or the feature is off.
    expect(isValidMoneroReceiveAddress(OPERATOR_ADDRESS)).toBe(true);
  });

  it("reports network and kind for a valid address", () => {
    expect(validateMoneroAddress(VALID_ADDRESS)).toEqual({
      valid: true,
      netType: "mainnet",
      kind: "standard",
    });
    expect(validateMoneroAddress(SUBADDRESS).kind).toBe("subaddress");
    expect(validateMoneroAddress(INTEGRATED_ADDRESS).kind).toBe("integrated");
  });

  it("rejects a checksum mismatch, not just a wrong length", () => {
    const tampered = VALID_ADDRESS.slice(0, -1) + (VALID_ADDRESS.endsWith("w") ? "x" : "w");
    const check = validateMoneroAddress(tampered);
    expect(check.valid).toBe(false);
    expect(check.reason).toBe("bad_checksum");
  });

  it("covers the payment id of an integrated address with the checksum", () => {
    // Byte 65..73 of a 77-byte integrated address holds the compact payment
    // id, and the Keccak checksum in the last 4 bytes hashes all 73 bytes in
    // front of it. A validator that hashes only the 65 key bytes would reject
    // this published vector (proof of rule), and a mutation inside the
    // payment id must break the checksum.
    expect(isValidMoneroAddress(INTEGRATED_ADDRESS)).toBe(true);
    const mutated = `${INTEGRATED_ADDRESS.slice(0, 92)}a${INTEGRATED_ADDRESS.slice(93)}`;
    const check = validateMoneroAddress(mutated);
    expect(check.valid).toBe(false);
    expect(check.reason).toBe("bad_checksum");
  });

  it("rejects a base58-clean string with no valid checksum", () => {
    const madeUp =
      "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789ABCDEFGHJKLMNPQRSTUVWXYZabcd";
    expect(madeUp.length).toBe(95);
    expect(validateMoneroAddress(madeUp).reason).toBe("bad_block_value");
  });

  it("rejects wrong length, wrong alphabet, testnet and non-strings", () => {
    expect(isValidMoneroAddress(VALID_ADDRESS.slice(0, 94))).toBe(false);
    expect(isValidMoneroAddress(`${VALID_ADDRESS}A`)).toBe(false);
    // base58 excludes 0, O, I and l
    expect(isValidMoneroAddress(`0${VALID_ADDRESS.slice(1)}`)).toBe(false);
    expect(isValidMoneroAddress("")).toBe(false);
    expect(isValidMoneroAddress(null)).toBe(false);
    expect(isValidMoneroAddress(42)).toBe(false);
    expect(validateMoneroAddress(TESTNET_ADDRESS).reason).toBe("not_mainnet");
    expect(validateMoneroAddress(TESTNET_ADDRESS, { allowTestnets: true }).valid).toBe(true);
    expect(validateMoneroAddress("4abc").reason).toBe("bad_length");
    expect(validateMoneroAddress("0".repeat(95)).reason).toBe("bad_alphabet");
  });

  it("refuses an integrated address as a receive address", () => {
    expect(isValidMoneroAddress(INTEGRATED_ADDRESS)).toBe(true);
    expect(isValidMoneroReceiveAddress(INTEGRATED_ADDRESS)).toBe(false);
  });

  it("requires a 64-hex-char transaction hash when one is supplied", () => {
    expect(isValidMoneroTxHash("a".repeat(64))).toBe(true);
    expect(isValidMoneroTxHash("A".repeat(64))).toBe(true);
    expect(isValidMoneroTxHash(` ${"a".repeat(64)} `)).toBe(true);
    expect(isValidMoneroTxHash("xyz")).toBe(false);
    expect(isValidMoneroTxHash("a".repeat(63))).toBe(false);
    expect(isValidMoneroTxHash(null)).toBe(false);
  });

  it("refuses to build a URI without a wallet address configured", () => {
    expect(() => getMoneroWalletAddress({})).toThrow(/MONERO_WALLET_ADDRESS/);
    expect(() => getMoneroWalletAddress({ MONERO_WALLET_ADDRESS: "   " })).toThrow(
      /MONERO_WALLET_ADDRESS/,
    );
    expect(() => getMoneroWalletAddress({ MONERO_WALLET_ADDRESS: "not-an-address" })).toThrow(
      /MONERO_WALLET_ADDRESS is not a valid mainnet Monero address/,
    );
  });

  it("refuses a receive address that fails the checksum", () => {
    const broken = `${VALID_ADDRESS.slice(0, -1)}${VALID_ADDRESS.endsWith("w") ? "x" : "w"}`;
    expect(() => getMoneroWalletAddress({ MONERO_WALLET_ADDRESS: broken })).toThrow(
      /bad_checksum/,
    );
    expect(() =>
      getMoneroWalletAddress({ MONERO_WALLET_ADDRESS: INTEGRATED_ADDRESS }),
    ).toThrow(/integrated address/);
    expect(() =>
      getMoneroWalletAddress({ MONERO_WALLET_ADDRESS: TESTNET_ADDRESS }),
    ).toThrow(/not_mainnet/);
  });

  it("has a working Keccak-256 (the checksum depends on it)", () => {
    // The standard empty-string vector for Keccak-256 (padding 0x01).
    expect(keccak256(new Uint8Array(0))).toEqual(
      Uint8Array.from(
        Buffer.from("c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470", "hex"),
      ),
    );
  });
});

describe("Monero key environment", () => {
  it("validates 32-byte hex keys of every role", () => {
    const key = "a".repeat(64);
    expect(isValidMoneroKey(key)).toBe(true);
    expect(isValidMoneroKey(`A${"a".repeat(63)}`)).toBe(true);
    expect(isValidMoneroKey("a".repeat(63))).toBe(false);
    expect(isValidMoneroKey(`0x${"a".repeat(64)}`)).toBe(false);
    expect(isValidMoneroKey(key.slice(0, 32))).toBe(false);
    expect(isValidMoneroKey(null)).toBe(false);
  });

  it("reports presence and never echoes a key value", () => {
    const env = {
      MONERO_PUBLIC_SPEND_KEY: "4".repeat(64),
      MONERO_PUBLIC_VIEW_KEY: "5".repeat(64),
      MONERO_SECRET_VIEW_KEY: "9".repeat(64),
    };
    const keys = readMoneroKeyEnvironment(env);
    expect(keys.publicSpendKey).toBe("4".repeat(64));
    expect(keys.publicViewKey).toBe("5".repeat(64));
    expect(keys.hasSecretViewKey).toBe(true);
    expect(keys.secretViewKeyValid).toBe(true);
    // The secret is deliberately NOT in the returned object.
    expect(JSON.stringify(keys)).not.toContain("9".repeat(64));
  });

  it("degrades to nulls when nothing is configured", () => {
    const keys = readMoneroKeyEnvironment({});
    expect(keys).toEqual({
      publicSpendKey: null,
      publicViewKey: null,
      hasSecretViewKey: false,
      secretViewKeyValid: false,
    });
  });
});

describe("XMR <-> piconero", () => {
  // `0n` literals need target ES2020; this project stays on ES2017.
  const p = (value: string | number) => BigInt(value);

  it("converts an XMR amount to atomic units without float drift", () => {
    expect(xmrToPiconero(0.018077)).toBe(p("18077000000"));
    expect(xmrToPiconero(1)).toBe(p("1000000000000"));
    expect(xmrToPiconero(0.09996)).toBe(p("99960000000"));
    expect(xmrToPiconero(0)).toBe(p(0));
    expect(xmrToPiconero(-1)).toBe(p(0));
    expect(xmrToPiconero(Number.NaN)).toBe(p(0));
  });

  it("round-trips back to XMR", () => {
    expect(piconeroToXmr(p("18077000000"))).toBe(0.018077);
    expect(piconeroToXmr(p(0))).toBe(0);
  });
});

describe("USD -> XMR conversion", () => {
  it("converts and rounds to the URI precision", () => {
    expect(usdToXmr(2.99, 165.4)).toBe(0.018077);
    expect(usdToXmr(24.99, 250)).toBe(0.09996);
    expect(usdToXmr(0, 250)).toBe(0);
  });

  it("rejects unusable inputs instead of silently producing NaN", () => {
    expect(() => usdToXmr(-1, 250)).toThrow();
    expect(() => usdToXmr(2.99, 0)).toThrow();
    expect(() => usdToXmr(2.99, Number.NaN)).toThrow();
    expect(() => usdToXmr(Number.NaN, 250)).toThrow();
  });

  it("formats amounts without trailing zeros", () => {
    expect(formatXmr(0.01196)).toBe("0.01196");
    expect(formatXmr(0.09996)).toBe("0.09996");
    expect(formatXmr(1)).toBe("1");
    expect(formatXmr(0)).toBe("0");
    expect(formatXmr(0.5)).toBe("0.5");
    expect(formatXmr(Number.NaN)).toBe("0");
  });
});

describe("monero: URI", () => {
  it("embeds the address and the tx_amount, no payment id needed", () => {
    expect(buildMoneroUri(VALID_ADDRESS, 0.018078)).toBe(
      `monero:${VALID_ADDRESS}?tx_amount=0.018078`,
    );
  });

  it("refuses invalid addresses and non-positive amounts", () => {
    expect(() => buildMoneroUri("nope", 0.01)).toThrow(/invalid address/);
    expect(() => buildMoneroUri(VALID_ADDRESS, 0)).toThrow(/non-positive/);
    expect(() => buildMoneroUri(VALID_ADDRESS, -1)).toThrow(/non-positive/);
  });

  it("trims trailing zeros so wallets get a clean amount", () => {
    expect(buildMoneroUri(VALID_ADDRESS, 0.012000)).toContain("tx_amount=0.012");
  });
});

describe("MONERO_RATES_JSON parsing", () => {
  it("reads per-plan XMR amounts and ignores unknown keys", () => {
    const parsed = parseMoneroRatesJson(
      '{"monthly":0.012,"quarterly":"0.032","weekly":9,"halfyearly":"bad"}',
    );
    expect(parsed).toEqual({ monthly: 0.012, quarterly: 0.032 });
  });

  it("treats empty and malformed values as 'no manual rates'", () => {
    expect(parseMoneroRatesJson(undefined)).toEqual({});
    expect(parseMoneroRatesJson("  ")).toEqual({});
    expect(parseMoneroRatesJson("{oops")).toEqual({});
    expect(parseMoneroRatesJson("[1,2,3]")).toEqual({});
    expect(parseMoneroRatesJson('{"monthly":0,"yearly":-5}')).toEqual({});
  });
});

describe("price API payload parsing", () => {
  it("reads the CoinGecko simple-price shape", () => {
    expect(extractUsdRate(LIVE_RESPONSE)).toBe(165.4);
  });

  it("reads wrapped and flat shapes", () => {
    expect(extractUsdRate({ data: { monero: { usd: 171 } } })).toBe(171);
    expect(extractUsdRate({ monero: 171 })).toBe(171);
    expect(extractUsdRate({ usd: 171 })).toBe(171);
    expect(extractUsdRate({ price: "171.5" })).toBe(171.5);
  });

  it("returns null when nothing usable is in the payload", () => {
    expect(extractUsdRate(null)).toBeNull();
    expect(extractUsdRate({})).toBeNull();
    expect(extractUsdRate({ monero: { usd: 0 } })).toBeNull();
    expect(extractUsdRate("nope")).toBeNull();
  });
});

describe("resolveMoneroPricing", () => {
  const env = (extra: Record<string, string> = {}) => ({
    MONERO_WALLET_ADDRESS: VALID_ADDRESS,
    ...extra,
  });

  it("uses the live rate when the API answers", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(LIVE_RESPONSE));

    const pricing = await resolveMoneroPricing(env(), { fetchImpl: fetchImpl as never });

    expect(pricing.rateSource).toBe("live");
    expect(pricing.rateUsdPerXmr).toBe(165.4);
    expect(pricing.plans.find((p) => p.id === "monthly")?.xmr).toBe(
      usdToXmr(2.99, 165.4),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("falls back to the manual rate when the API fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });

    const pricing = await resolveMoneroPricing(
      env({ MONERO_USD_PER_XMR: "200" }),
      { fetchImpl: fetchImpl as never },
    );

    expect(pricing.rateSource).toBe("manual");
    expect(pricing.rateUsdPerXmr).toBe(200);
    expect(pricing.plans.find((p) => p.id === "yearly")?.xmr).toBe(
      usdToXmr(24.99, 200),
    );
  });

  it("falls back to the manual rate when the API returns garbage", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ monero: null }));

    const pricing = await resolveMoneroPricing(
      env({ MONERO_USD_PER_XMR: "200" }),
      { fetchImpl: fetchImpl as never },
    );

    expect(pricing.rateSource).toBe("manual");
    expect(pricing.rateUsdPerXmr).toBe(200);
  });

  it("flags the built-in default when nothing is configured", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(null));

    const pricing = await resolveMoneroPricing(env(), { fetchImpl: fetchImpl as never });

    expect(pricing.rateSource).toBe("default");
    expect(pricing.rateUsdPerXmr).toBe(DEFAULT_USD_PER_XMR);
  });

  it("never calls the API in manual mode", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(LIVE_RESPONSE));

    const pricing = await resolveMoneroPricing(
      env({
        MONERO_RATE_MODE: "manual",
        MONERO_USD_PER_XMR: "310",
      }),
      { fetchImpl: fetchImpl as never },
    );

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(pricing.rateUsdPerXmr).toBe(310);
    expect(pricing.rateSource).toBe("manual");
  });

  it("honours per-plan fixed XMR amounts from MONERO_RATES_JSON", async () => {
    const pricing = await resolveMoneroPricing(
      env({
        MONERO_RATE_MODE: "manual",
        MONERO_RATES_JSON: '{"monthly":0.02,"yearly":0.15}',
      }),
      { fetchImpl: (async () => jsonResponse(LIVE_RESPONSE)) as never },
    );

    expect(pricing.hasFixedPlanRates).toBe(true);
    expect(pricing.plans.find((p) => p.id === "monthly")?.xmr).toBe(0.02);
    expect(pricing.plans.find((p) => p.id === "yearly")?.xmr).toBe(0.15);
    // Plans without a fixed amount still convert through the rate.
    expect(pricing.plans.find((p) => p.id === "quarterly")?.xmr).toBe(
      usdToXmr(7.99, DEFAULT_USD_PER_XMR),
    );
  });

  it("builds a monero: URI per plan for the QR code", async () => {
    const pricing = await resolveMoneroPricing(env(), {
      fetchImpl: (async () => jsonResponse(LIVE_RESPONSE)) as never,
    });

    for (const plan of pricing.plans) {
      expect(plan.uri.startsWith(`monero:${VALID_ADDRESS}?tx_amount=`)).toBe(true);
      expect(plan.uri).toContain(plan.xmr.toString().slice(0, 4));
    }
  });

  it("caches the live rate so one page view hits the API once", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(LIVE_RESPONSE));
    const scope = env();

    await resolveMoneroPricing(scope, { fetchImpl: fetchImpl as never });
    const second = await resolveMoneroPricing(scope, {
      fetchImpl: fetchImpl as never,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(second.rateUsdPerXmr).toBe(165.4);
  });

  it("refreshes when forceLive is set", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(LIVE_RESPONSE));
    const scope = env();

    await resolveMoneroPricing(scope, { fetchImpl: fetchImpl as never });
    await resolveMoneroPricing(scope, { fetchImpl: fetchImpl as never, forceLive: true });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("treats MONERO_PRICE_API=off as 'no live rate'", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(LIVE_RESPONSE));

    const pricing = await resolveMoneroPricing(
      env({ MONERO_PRICE_API: "off", MONERO_USD_PER_XMR: "180" }),
      { fetchImpl: fetchImpl as never },
    );

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(pricing.rateSource).toBe("manual");
    expect(pricing.rateUsdPerXmr).toBe(180);
  });

  it("throws when the wallet address is not configured", async () => {
    await expect(resolveMoneroPricing({}, { fetchImpl: vi.fn() as never })).rejects.toThrow(
      /MONERO_WALLET_ADDRESS/,
    );
  });
});

describe("premium activation windows", () => {
  // Built with local-time components so the assertions are timezone independent.
  const START = new Date(2026, 2, 31, 12, 0, 0); // 31 Mar 2026, noon

  it("computes the end date for the plan duration, keeping the time of day", () => {
    expect(computePremiumEndDate("monthly", START).getTime()).toBe(
      new Date(2026, 3, 30, 12, 0, 0).getTime(),
    );
    expect(computePremiumEndDate("quarterly", START).getTime()).toBe(
      new Date(2026, 5, 30, 12, 0, 0).getTime(),
    );
    expect(computePremiumEndDate("halfyearly", START).getTime()).toBe(
      new Date(2026, 8, 30, 12, 0, 0).getTime(),
    );
    expect(computePremiumEndDate("yearly", START).getTime()).toBe(
      new Date(2027, 2, 31, 12, 0, 0).getTime(),
    );
  });

  it("clamps the day of month on overflow instead of spilling into the next month", () => {
    const jan31 = new Date(2026, 0, 31, 9, 30, 0);
    expect(computePremiumEndDate("monthly", jan31).getTime()).toBe(
      new Date(2026, 1, 28, 9, 30, 0).getTime(),
    );
    const dec31 = new Date(2026, 11, 31, 23, 0, 0);
    expect(computePremiumEndDate("monthly", dec31).getTime()).toBe(
      new Date(2027, 0, 31, 23, 0, 0).getTime(),
    );
  });

  it("defaults to one month for an unknown plan", () => {
    const start = new Date(2026, 0, 15, 0, 0, 0);
    expect(computePremiumEndDate("nonsense", start).getTime()).toBe(
      new Date(2026, 1, 15, 0, 0, 0).getTime(),
    );
  });

  it("computes a ticket expiry from the configured TTL", () => {
    const now = new Date("2026-10-12T10:00:00.000Z");
    expect(computePaymentExpiry({ MONERO_PENDING_TTL_HOURS: "6" }, now).toISOString()).toBe(
      "2026-10-12T16:00:00.000Z",
    );
    expect(
      computePaymentExpiry({ MONERO_PENDING_TTL_HOURS: "nonsense" }, now).toISOString(),
    ).toBe("2026-10-13T10:00:00.000Z");
  });
});

describe("distinct addresses per ticket", () => {
  it("uses the same receive address for every plan (amount identifies the payment)", async () => {
    const pricing = await resolveMoneroPricing(
      { MONERO_WALLET_ADDRESS: ADDRESS_B, MONERO_RATE_MODE: "manual", MONERO_USD_PER_XMR: "250" },
      { fetchImpl: (async () => jsonResponse(LIVE_RESPONSE)) as never },
    );

    const addresses = new Set(pricing.plans.map((p) => p.uri.split("?")[0]));
    expect(addresses.size).toBe(1);
    expect([...addresses][0]).toBe(`monero:${ADDRESS_B}`);
  });
});
