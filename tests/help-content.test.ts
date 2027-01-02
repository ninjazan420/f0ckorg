import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { helpCategories } from "@/app/help/components/HelpContent";

const categories = helpCategories;

function findTopic(categoryId: string, topicId: string) {
  const category = categories.find((c) => c.id === categoryId);
  expect(category, `category "${categoryId}" must exist`).toBeDefined();
  const topic = category!.topics.find((t) => t.id === topicId);
  expect(topic, `topic "${topicId}" must exist in "${categoryId}"`).toBeDefined();
  return topic!;
}

/** Everything a visitor must be able to learn from the help section. */
function allSearchableText(): string {
  return categories
    .map((c) =>
      [c.label, c.summary, ...c.topics.flatMap((t) => [t.title, t.text, ...(t.keywords ?? [])])].join(
        " ",
      ),
    )
    .join(" ")
    .toLowerCase();
}

describe("help categories", () => {
  it("ships the six required sections", () => {
    expect(categories.map((c) => c.id)).toEqual([
      "start",
      "account-security",
      "premium",
      "api",
      "contact",
      "privacy",
    ]);
  });

  it("gives every category an icon and a summary line", () => {
    for (const category of categories) {
      expect(typeof category.icon).not.toBe("undefined");
      expect(category.icon).toBeTruthy();
      expect(category.summary.length).toBeGreaterThan(10);
      expect(category.topics.length).toBeGreaterThan(0);
    }
  });

  it("keeps every topic searchable through title, text and keywords", () => {
    const ids = new Set<string>();
    for (const category of categories) {
      for (const topic of category.topics) {
        expect(topic.title.trim()).not.toBe("");
        expect(topic.text.trim()).not.toBe("");
        expect(topic.body).toBeTruthy();
        expect(ids.has(`${category.id}/${topic.id}`)).toBe(false);
        ids.add(`${category.id}/${topic.id}`);
      }
    }
  });
});

describe("mandatory help content", () => {
  it("explains the account & content levels (safe anonymous vs login-gated)", () => {
    const topic = findTopic("start", "content-levels");
    const text = `${topic.title} ${topic.text}`.toLowerCase();
    expect(text).toContain("content-level");
    expect(text).toContain("login");
    expect(text).toMatch(/sketchy/);
    expect(text).toMatch(/unsafe/);
    expect(text).toMatch(/safe/);
  });

  it("explains the contact ticket system including number and encryption", () => {
    const topic = findTopic("contact", "contact-ticket");
    const text = `${topic.title} ${topic.text}`.toLowerCase();
    expect(text).toContain("ticket");
    expect(text).toContain("/contact");
    expect(text).toMatch(/encrypt/);
    expect(text).toMatch(/aes-256-gcm/);
    expect(text).toMatch(/hash/); // IP is only stored salted-hashed
  });

  it("explains messages and how encryption works", () => {
    const topic = findTopic("privacy", "messages-encryption");
    const text = `${topic.title} ${topic.text}`.toLowerCase();
    expect(text).toContain("aes-256-gcm");
    expect(text).toMatch(/https/);
    expect(text).toMatch(/tls/);
    expect(text).toMatch(/transport/);
    // Honest about what this is NOT: at-rest encryption, not end-to-end.
    expect(text).toMatch(/end-to-end/);
  });

  it("covers the premium features and the message limits", () => {
    const premium = findTopic("premium", "premium-features");
    expect(`${premium.title} ${premium.text}`.toLowerCase()).toContain("premium");
    const limits = findTopic("premium", "message-limits");
    const limitText = `${limits.title} ${limits.text}`.toLowerCase();
    expect(limitText).toContain("50");
    expect(limitText).toMatch(/premium/);
  });

  it("documents free profile banners and GIF avatars", () => {
    const topic = findTopic("premium", "profile-customization");
    const text = `${topic.title} ${topic.text}`.toLowerCase();
    expect(text).toContain("free");
    expect(text).toContain("profile banner");
    expect(text).toMatch(/gif avatar/);
    expect(text).toMatch(/premium/);
    expect(text).toMatch(/avatar frames/);
  });

  it("points at the API docs under /f0ck/api", () => {
    const topic = findTopic("api", "api-overview");
    const text = `${topic.title} ${topic.text} ${JSON.stringify(topic.keywords ?? [])}`.toLowerCase();
    expect(text).toContain("/f0ck/api");
    expect(text).toContain("key");
  });

  it("mentions the common support entry points", () => {
    const text = allSearchableText();
    for (const term of [
      "password",
      "upload",
      "tags",
      "report",
      "appeal",
      "rules",
      "ticket",
      "premium",
      "api",
    ]) {
      expect(text, `help must answer something about "${term}"`).toContain(term);
    }
  });
});

describe("help content hygiene", () => {
  const source = readFileSync(
    join(process.cwd(), "src", "app", "help", "components", "HelpContent.tsx"),
    "utf8",
  );

  it("has no Mastodon references", () => {
    expect(source).not.toMatch(/mastodon/i);
  });

  it("has no public contact e-mail addresses or mailto links", () => {
    expect(source).not.toMatch(/mailto:/i);
    expect(source).not.toMatch(/[\w.-]+@[\w.-]+\.\w{2,}/);
  });

  it("has no leftover placeholder text", () => {
    expect(source).not.toMatch(/\bTODO\b/);
    expect(source).not.toMatch(/\bFIXME\b/);
    expect(source).not.toMatch(/lorem ipsum/i);
  });

  it("links to /contact prominently", () => {
    const contactLinks = source.match(/href="\/contact"/g) ?? [];
    expect(contactLinks.length).toBeGreaterThanOrEqual(3);
  });
});
