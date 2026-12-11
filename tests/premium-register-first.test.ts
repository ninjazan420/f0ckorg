import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Premium is bought AFTER registering, never anonymously.
 *
 * Both pay buttons (Stripe and Monero) used to fire the purchase straight
 * away: anonymous visitors got "Failed to start checkout process", which
 * says nothing about the real fix. The buttons must send anonymous users
 * to /register instead, and register must carry the destination through
 * login (/login honours callbackUrl) so the user lands back on the
 * purchase. A direct hit on /premium/monero without a session gets the
 * same gate.
 */
describe("premium purchase requires an account", () => {
  const root = path.resolve(__dirname, "..");
  const read = (rel: string) =>
    fs.readFileSync(path.join(root, rel), "utf8");

  it("sends anonymous Stripe buyers to register, not into a failing checkout", () => {
    const source = read("src/app/premium/components/StripeCheckout.tsx");
    expect(source).toContain("if (!session?.user)");
    expect(source).toContain("/register?callbackUrl=/premium");
    // The generic dead-end message must not be the anonymous path anymore.
    expect(source).not.toContain("Failed to start checkout process");
    // A real provider failure still names itself instead of a bare toast.
    expect(source).toContain("did not answer");
  });

  it("sends anonymous Monero buyers to register as well", () => {
    const source = read("src/app/premium/components/MoneroPayButton.tsx");
    expect(source).toContain("if (!session?.user)");
    expect(source).toContain("/register?callbackUrl=/premium/monero");
    expect(source).toContain("/premium/monero"); // signed-in target
  });

  it("keeps the payment UI out of the premium page itself", () => {
    const page = read("src/app/premium/PremiumClient.tsx");
    // The inline <MoneroCheckout .../> section is replaced by a button to
    // the dedicated page.
    expect(page).toMatch(/<MoneroCheckout\s/);
  });

  it("gates the dedicated Monero page for anonymous visitors", () => {
    const page = read("src/app/premium/monero/MoneroPageClient.tsx");
    expect(page).toContain("!session?.user");
    expect(page).toContain("/register?callbackUrl=/premium/monero");
    expect(page).toContain("/login?callbackUrl=/premium/monero");
  });

  it("forwards the destination through register into login", () => {
    const client = read("src/app/register/RegisterClient.tsx");
    expect(client).toContain("callbackUrl");
    expect(client).toContain("/login?registered=true&callbackUrl=");

    const page = read("src/app/register/page.tsx");
    // Relative paths only: an absolute URL would be an open redirect.
    expect(page).toContain("callbackUrl");
    expect(page).toContain("[^/\\\\]"); // the guard character class
  });

  it("uses the real Monero symbol, not a text placeholder", () => {
    const badge = read("src/app/premium/components/MoneroCheckout.tsx");
    expect(badge).toContain("/images/monero-symbol.png");
    expect(badge).not.toContain(">XMR<");

    const symbol = path.join(root, "public/images/monero-symbol.png");
    expect(fs.existsSync(symbol)).toBe(true);
    expect(fs.statSync(symbol).size).toBeGreaterThan(500);
  });
});
