import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Account-linking callbacks used to build redirects from `request.url`, which
 * is the internal listener origin (localhost:3000) in production and broke
 * the OAuth flow with unreachable URLs. Every redirect must use the canonical
 * public origin helper.
 */
describe("OAuth connect callback redirects", () => {
  const files = [
    ["discord", "src/app/api/connect/discord/callback/route.ts"],
    ["github", "src/app/api/connect/github/callback/route.ts"],
  ] as const;

  for (const [provider, file] of files) {
    it(`${provider} callback uses the public origin helper for every redirect`, () => {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      expect(source).toContain('from "@/lib/public-url"');
      expect(source).toContain("getPublicUrl(");
      expect(source).not.toMatch(/new URL\([^)]*request\.url/);
    });
  }

  it("discord callback keeps the already-linked error on the public origin", () => {
    const source = readFileSync(
      join(process.cwd(), "src/app/api/connect/discord/callback/route.ts"),
      "utf8",
    );
    expect(source).toContain(
      'getPublicUrl("/account?error=discord_already_linked")',
    );
    expect(source).toContain('getPublicUrl("/account?discord-linked=true")');
  });
});
