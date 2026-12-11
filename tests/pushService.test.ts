import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * Service-integration tests for Web Push delivery. `web-push` and the User
 * model are mocked, so no network call and no database is involved.
 */

const mocks = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  setVapidDetails: vi.fn(),
  findById: vi.fn(),
  updateOne: vi.fn(),
  dbConnect: vi.fn(),
}));

vi.mock("web-push", () => ({
  sendNotification: mocks.sendNotification,
  setVapidDetails: mocks.setVapidDetails,
  default: {
    sendNotification: mocks.sendNotification,
    setVapidDetails: mocks.setVapidDetails,
  },
}));

vi.mock("@/models/User", () => ({
  default: {
    findById: mocks.findById,
    updateOne: mocks.updateOne,
  },
}));

vi.mock("@/lib/db/mongodb", () => ({ default: mocks.dbConnect }));

import {
  describeEndpoint,
  dispatchPushForNotification,
  isPushConfigured,
  isSendableSubscription,
  loadPushSubscriptions,
  prunePushEndpoints,
  resetPushWarningState,
  sendPushToSubscriptions,
} from "@/lib/services/pushService";
import type { PushNotificationPayload } from "@/lib/pushPayload";

const P256DH = "B".repeat(88);
const AUTH = "a".repeat(22);

const ENDPOINT_A = "https://fcm.googleapis.com/fcm/send/device-a";
const ENDPOINT_B = "https://fcm.googleapis.com/fcm/send/device-b";

const payload: PushNotificationPayload = {
  title: "New reply from alice",
  body: "totally agree",
  icon: "/logos/1.png",
  badge: "/logos/1.png",
  url: "/post/abc123#comment-c1",
  tag: "f0ck:reply:c1",
};

function storedSubscriptions(subscriptions: unknown[]) {
  mocks.findById.mockReturnValue({
    select: () => ({
      lean: async () => ({ pushSubscriptions: subscriptions }),
    }),
  });
}

function webPushError(statusCode: number) {
  const error = new Error(`push service responded with ${statusCode}`) as Error & {
    statusCode: number;
  };
  error.statusCode = statusCode;
  return error;
}

beforeEach(() => {
  mocks.sendNotification.mockReset();
  mocks.setVapidDetails.mockReset();
  mocks.findById.mockReset();
  mocks.updateOne.mockReset();
  mocks.updateOne.mockResolvedValue({ modifiedCount: 1 });
  mocks.dbConnect.mockReset();
  mocks.dbConnect.mockResolvedValue({});
  resetPushWarningState();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("VAPID configuration", () => {
  it("is off when the keys are missing", () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    expect(isPushConfigured()).toBe(false);
  });

  it("is on when public and private keys are set", () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "PUBLIC_KEY");
    vi.stubEnv("VAPID_PRIVATE_KEY", "PRIVATE_KEY");
    expect(isPushConfigured()).toBe(true);
  });

  it("falls back to VAPID_PUBLIC_KEY for the public key", () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    vi.stubEnv("VAPID_PUBLIC_KEY", "PUBLIC_KEY");
    vi.stubEnv("VAPID_PRIVATE_KEY", "PRIVATE_KEY");
    expect(isPushConfigured()).toBe(true);
  });
});

describe("dispatchPushForNotification", () => {
  it("skips delivery and warns once when VAPID is not configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const first = await dispatchPushForNotification({
      recipient: "user-1",
      type: "reply",
    });
    const second = await dispatchPushForNotification({
      recipient: "user-1",
      type: "reply",
    });

    expect(first).toBeNull();
    expect(second).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(mocks.sendNotification).not.toHaveBeenCalled();
    // No user lookup either - an unconfigured deployment pays nothing.
    expect(mocks.findById).not.toHaveBeenCalled();
  });

  it("skips delivery when the user has no subscriptions", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "PUBLIC_KEY");
    vi.stubEnv("VAPID_PRIVATE_KEY", "PRIVATE_KEY");
    storedSubscriptions([]);

    const result = await dispatchPushForNotification({
      recipient: "user-1",
      type: "reply",
      data: { postId: "abc123" },
    });

    expect(result).toBeNull();
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("skips delivery when there is no usable recipient", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "PUBLIC_KEY");
    vi.stubEnv("VAPID_PRIVATE_KEY", "PRIVATE_KEY");
    storedSubscriptions([
      { endpoint: ENDPOINT_A, keys: { p256dh: P256DH, auth: AUTH } },
    ]);

    const result = await dispatchPushForNotification({
      recipient: null,
      type: "reply",
    });

    expect(result).toBeNull();
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("sends the payload to every stored subscription", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "PUBLIC_KEY");
    vi.stubEnv("VAPID_PRIVATE_KEY", "PRIVATE_KEY");
    vi.stubEnv("VAPID_SUBJECT", "mailto:test@example.com");
    storedSubscriptions([
      { endpoint: ENDPOINT_A, keys: { p256dh: P256DH, auth: AUTH } },
      { endpoint: ENDPOINT_B, keys: { p256dh: P256DH, auth: AUTH } },
    ]);

    const result = await dispatchPushForNotification({
      recipient: "user-1",
      type: "reply",
      content: "Someone replied to your comment",
      data: {
        postId: "abc123",
        commentId: "c1",
        commentContent: "totally agree",
        actorName: "alice",
      },
    });

    expect(result).toEqual({
      attempted: 2,
      sent: 2,
      failed: 0,
      invalidEndpoints: [],
    });

    expect(mocks.setVapidDetails).toHaveBeenCalledWith(
      "mailto:test@example.com",
      "PUBLIC_KEY",
      "PRIVATE_KEY",
    );
    expect(mocks.sendNotification).toHaveBeenCalledTimes(2);

    const [subscription, body, options] = mocks.sendNotification.mock.calls[0];
    expect(subscription).toEqual({
      endpoint: ENDPOINT_A,
      keys: { p256dh: P256DH, auth: AUTH },
    });
    expect(JSON.parse(body)).toEqual(payload);
    expect(options).toEqual({ TTL: 12 * 60 * 60 });
  });

  it("prunes subscriptions the push service reports as gone (410)", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "PUBLIC_KEY");
    vi.stubEnv("VAPID_PRIVATE_KEY", "PRIVATE_KEY");
    storedSubscriptions([
      { endpoint: ENDPOINT_A, keys: { p256dh: P256DH, auth: AUTH } },
      { endpoint: ENDPOINT_B, keys: { p256dh: P256DH, auth: AUTH } },
    ]);
    mocks.sendNotification
      .mockRejectedValueOnce(webPushError(410))
      .mockResolvedValueOnce({ statusCode: 201 });

    const result = await dispatchPushForNotification({
      recipient: "user-1",
      type: "reply",
    });

    expect(result?.attempted).toBe(2);
    expect(result?.sent).toBe(1);
    expect(result?.failed).toBe(1);
    expect(result?.invalidEndpoints).toEqual([ENDPOINT_A]);

    expect(mocks.updateOne).toHaveBeenCalledWith(
      { _id: "user-1" },
      { $pull: { pushSubscriptions: { endpoint: { $in: [ENDPOINT_A] } } } },
    );
  });

  it("keeps subscriptions on transient failures (500)", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "PUBLIC_KEY");
    vi.stubEnv("VAPID_PRIVATE_KEY", "PRIVATE_KEY");
    storedSubscriptions([
      { endpoint: ENDPOINT_A, keys: { p256dh: P256DH, auth: AUTH } },
    ]);
    mocks.sendNotification.mockRejectedValue(webPushError(500));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await dispatchPushForNotification({
      recipient: "user-1",
      type: "reply",
    });

    expect(result?.sent).toBe(0);
    expect(result?.failed).toBe(1);
    expect(result?.invalidEndpoints).toEqual([]);
    expect(mocks.updateOne).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it("ignores junk entries stored in the database", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "PUBLIC_KEY");
    vi.stubEnv("VAPID_PRIVATE_KEY", "PRIVATE_KEY");
    storedSubscriptions([
      { endpoint: "http://insecure.example/push", keys: { p256dh: P256DH, auth: AUTH } },
      { endpoint: ENDPOINT_B, keys: { p256dh: "too-short", auth: AUTH } },
      null,
      { endpoint: ENDPOINT_A, keys: { p256dh: P256DH, auth: AUTH } },
    ]);

    const result = await dispatchPushForNotification({
      recipient: "user-1",
      type: "reply",
    });

    expect(result?.attempted).toBe(1);
    expect(mocks.sendNotification.mock.calls[0][0].endpoint).toBe(ENDPOINT_A);
  });
});

describe("sendPushToSubscriptions", () => {
  it("does nothing without subscriptions and never warns", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await sendPushToSubscriptions([], payload);

    expect(result).toEqual({ attempted: 0, sent: 0, failed: 0, invalidEndpoints: [] });
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns when configured keys are missing but subscriptions exist", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await sendPushToSubscriptions(
      [{ endpoint: ENDPOINT_A, keys: { p256dh: P256DH, auth: AUTH } }],
      payload,
    );

    expect(result.attempted).toBe(0);
    expect(warn).toHaveBeenCalled();
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });
});

describe("isSendableSubscription", () => {
  it("accepts a complete subscription", () => {
    expect(
      isSendableSubscription({ endpoint: ENDPOINT_A, keys: { p256dh: P256DH, auth: AUTH } }),
    ).toBe(true);
  });

  it("rejects incomplete or insecure subscriptions", () => {
    expect(isSendableSubscription(null)).toBe(false);
    expect(isSendableSubscription({ endpoint: ENDPOINT_A })).toBe(false);
    expect(
      isSendableSubscription({ endpoint: ENDPOINT_A, keys: { p256dh: P256DH } }),
    ).toBe(false);
    expect(
      isSendableSubscription({ endpoint: "http://a.example/push", keys: { p256dh: P256DH, auth: AUTH } }),
    ).toBe(false);
  });
});

describe("describeEndpoint", () => {
  it("never exposes the full capability URL", () => {
    const described = describeEndpoint(ENDPOINT_A);

    expect(described).toBe("fcm.googleapis.com…device-a");
    expect(described).not.toContain(ENDPOINT_A);
    expect(describeEndpoint("not-a-url")).toBe("unknown-endpoint");
  });
});

describe("loadPushSubscriptions", () => {
  it("returns an empty list when the lookup fails", async () => {
    mocks.findById.mockImplementation(() => {
      throw new Error("db down");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(loadPushSubscriptions("user-1")).resolves.toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});

describe("prunePushEndpoints", () => {
  it("deduplicates endpoints and skips empty lists", async () => {
    await prunePushEndpoints("user-1", []);

    expect(mocks.updateOne).not.toHaveBeenCalled();

    await prunePushEndpoints("user-1", [ENDPOINT_A, ENDPOINT_A]);

    expect(mocks.updateOne).toHaveBeenCalledWith(
      { _id: "user-1" },
      { $pull: { pushSubscriptions: { endpoint: { $in: [ENDPOINT_A] } } } },
    );
  });

  it("swallows database errors", async () => {
    mocks.updateOne.mockRejectedValue(new Error("db down"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(prunePushEndpoints("user-1", [ENDPOINT_A])).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
