import { describe, expect, it } from "vitest";
import {
  ALL_CONTENT_RATINGS,
  DEFAULT_CONTENT_FILTER,
  isRatingBlurred,
  shouldBlurMedia,
  shouldBlurMediaForViewer,
  shouldCoverPostMedia,
} from "@/lib/content-filter";

/**
 * The blur decision used by every surface that renders rated media in place
 * (grids, related-post tiles, the post page, activity thumbnails).
 *
 * Regression context: those surfaces used to ask `isRatingBlurred()` - the
 * "hidden by the filter" predicate - and ignored the stored `blurNsfw`
 * setting, so allowed sketchy/unsafe media rendered sharp.
 */
describe("shouldBlurMedia", () => {
  it("never blurs safe media, whatever the setting says", () => {
    expect(shouldBlurMedia("safe", DEFAULT_CONTENT_FILTER, true)).toBe(false);
    expect(shouldBlurMedia("safe", DEFAULT_CONTENT_FILTER, false)).toBe(false);
    expect(shouldBlurMedia(undefined, DEFAULT_CONTENT_FILTER, true)).toBe(false);
    // Unknown/legacy ratings normalize to safe.
    expect(shouldBlurMedia("nsfw", ALL_CONTENT_RATINGS, true)).toBe(false);
  });

  it("blurs allowed sketchy/unsafe media while blurNsfw is on", () => {
    expect(shouldBlurMedia("sketchy", DEFAULT_CONTENT_FILTER, true)).toBe(true);
    expect(shouldBlurMedia("unsafe", ALL_CONTENT_RATINGS, true)).toBe(true);
  });

  it("leaves allowed media sharp when blurNsfw is off", () => {
    expect(shouldBlurMedia("sketchy", DEFAULT_CONTENT_FILTER, false)).toBe(false);
    expect(shouldBlurMedia("unsafe", ALL_CONTENT_RATINGS, false)).toBe(false);
  });

  it("fails closed for a rating the visitor filtered out", () => {
    // Hidden by the filter: a caller that renders it anyway must cover it.
    expect(shouldBlurMedia("unsafe", DEFAULT_CONTENT_FILTER, false)).toBe(true);
    expect(shouldBlurMedia("sketchy", ["safe"], false)).toBe(true);
  });

  it("matches the recorded isRatingBlurred() behaviour for hidden ratings", () => {
    // Every rating the filter hides is blurred at least as strictly.
    for (const rating of ALL_CONTENT_RATINGS) {
      if (isRatingBlurred(rating, ["safe"])) {
        expect(shouldBlurMedia(rating, ["safe"], false)).toBe(true);
      }
    }
  });
});

describe("shouldBlurMediaForViewer (anonymous always blurred)", () => {
  it("blurs sketchy and unsafe for anonymous visitors even with blurNsfw off", () => {
    expect(
      shouldBlurMediaForViewer("sketchy", DEFAULT_CONTENT_FILTER, false, false),
    ).toBe(true);
    expect(
      shouldBlurMediaForViewer("unsafe", ALL_CONTENT_RATINGS, false, false),
    ).toBe(true);
    expect(
      shouldBlurMediaForViewer("safe", DEFAULT_CONTENT_FILTER, false, false),
    ).toBe(false);
  });

  it("lets authenticated viewers disable blur for allowed sketchy/unsafe", () => {
    expect(
      shouldBlurMediaForViewer("sketchy", DEFAULT_CONTENT_FILTER, false, true),
    ).toBe(false);
    expect(
      shouldBlurMediaForViewer("sketchy", DEFAULT_CONTENT_FILTER, true, true),
    ).toBe(true);
    expect(
      shouldBlurMediaForViewer("unsafe", ALL_CONTENT_RATINGS, false, true),
    ).toBe(false);
  });

  it("still fails closed for ratings filtered out of the selection", () => {
    expect(
      shouldBlurMediaForViewer("sketchy", ["safe"], false, true),
    ).toBe(true);
    expect(
      shouldBlurMediaForViewer("sketchy", ["safe"], false, false),
    ).toBe(true);
  });
});

describe("shouldCoverPostMedia (SSR-safe inline cover)", () => {
  const anonNotReady = {
    rating: "safe",
    authenticated: false,
    ratingsReady: false,
    hiddenByFilter: false,
    blurredBySetting: false,
    revealed: false,
  };

  it("never covers safe posts, including SSR before the filter hydrates", () => {
    expect(shouldCoverPostMedia(anonNotReady)).toBe(false);
    expect(
      shouldCoverPostMedia({
        ...anonNotReady,
        authenticated: true,
        hiddenByFilter: true,
        blurredBySetting: true,
      }),
    ).toBe(false);
  });

  it("keeps restricted posts covered for anonymous visitors", () => {
    expect(
      shouldCoverPostMedia({ ...anonNotReady, rating: "sketchy" }),
    ).toBe(true);
    expect(
      shouldCoverPostMedia({
        ...anonNotReady,
        rating: "sketchy",
        ratingsReady: true,
        revealed: true,
      }),
    ).toBe(true);
    expect(
      shouldCoverPostMedia({ ...anonNotReady, rating: "unsafe" }),
    ).toBe(true);
  });

  it("fails closed for signed-in viewers until a valid reveal", () => {
    const signedIn = {
      rating: "sketchy",
      authenticated: true,
      ratingsReady: false,
      hiddenByFilter: false,
      blurredBySetting: false,
      revealed: false,
    };
    expect(shouldCoverPostMedia(signedIn)).toBe(true);
    expect(
      shouldCoverPostMedia({ ...signedIn, ratingsReady: true }),
    ).toBe(false);
    expect(
      shouldCoverPostMedia({
        ...signedIn,
        ratingsReady: true,
        hiddenByFilter: true,
      }),
    ).toBe(true);
    expect(
      shouldCoverPostMedia({
        ...signedIn,
        ratingsReady: true,
        revealed: true,
      }),
    ).toBe(false);
  });
});
