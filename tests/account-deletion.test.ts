import { beforeEach, describe, expect, it, vi } from "vitest";
import { Types } from "mongoose";

const state = vi.hoisted(() => ({
  user: null as any,
  adminCount: 2,
  conversations: [] as any[],
}));

function queryResult<T>(result: T) {
  const query: any = {
    select: () => query,
    lean: async () => result,
    exec: async () => result,
  };
  return query;
}

function queryMock(result: any) {
  return vi.fn(() => queryResult(result));
}

vi.mock("@/models/User", () => ({
  default: {
    findById: queryMock(null),
    countDocuments: vi.fn(async () => state.adminCount),
    updateMany: vi.fn(async () => ({ modifiedCount: 1 })),
    findByIdAndDelete: vi.fn(async () => state.user),
  },
}));
vi.mock("@/models/Post", () => ({
  default: {
    updateMany: vi.fn(() => ({
      exec: async () => ({ modifiedCount: 2 }),
    })),
  },
}));
vi.mock("@/models/Comment", () => ({
  default: {
    updateMany: vi.fn(() => ({
      exec: async () => ({ modifiedCount: 3 }),
    })),
  },
}));
vi.mock("@/models/Pool", () => ({
  default: {
    updateMany: vi.fn(() => ({
      exec: async () => ({ modifiedCount: 4 }),
    })),
  },
}));
vi.mock("@/models/Tag", () => ({
  default: {
    updateMany: vi.fn(() => ({
      exec: async () => ({ modifiedCount: 5 }),
    })),
  },
}));
vi.mock("@/models/TagCategory", () => ({
  default: { deleteMany: vi.fn(async () => ({ deletedCount: 1 })) },
}));
vi.mock("@/models/ApiKey", () => ({
  default: { deleteMany: vi.fn(async () => ({ deletedCount: 1 })) },
}));
vi.mock("@/models/Blog", () => ({
  default: { updateMany: vi.fn(async () => ({ modifiedCount: 1 })) },
}));
vi.mock("@/models/BlogSubscription", () => ({
  default: { deleteMany: vi.fn(async () => ({ deletedCount: 1 })) },
}));
vi.mock("@/models/Conversation", () => ({
  default: {
    find: vi.fn(() => queryResult(state.conversations)),
    deleteMany: vi.fn(async () => ({ deletedCount: 1 })),
  },
}));
vi.mock("@/models/Message", () => ({
  default: {
    deleteMany: vi.fn(() => ({
      exec: async () => ({ deletedCount: 7 }),
    })),
  },
}));
vi.mock("@/models/Notification", () => ({
  default: { deleteMany: vi.fn(async () => ({ deletedCount: 1 })) },
}));
vi.mock("@/models/PremiumPointTransaction", () => ({
  default: { deleteMany: vi.fn(async () => ({ deletedCount: 1 })) },
}));
vi.mock("@/models/ProfileVisit", () => ({
  default: { deleteMany: vi.fn(async () => ({ deletedCount: 1 })) },
}));
vi.mock("@/models/MoneroPayment", () => ({
  default: { updateMany: vi.fn(async () => ({ modifiedCount: 1 })) },
}));
vi.mock("@/models/ImageHashBlocklist", () => ({
  default: { updateMany: vi.fn(async () => ({ modifiedCount: 1 })) },
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: vi.fn(() => ({
    subscriptions: { cancel: vi.fn(async () => ({ id: "sub_1", status: "canceled" })) },
  })),
}));

import User from "@/models/User";
import Post from "@/models/Post";
import Comment from "@/models/Comment";
import Pool from "@/models/Pool";
import Tag from "@/models/Tag";
import Conversation from "@/models/Conversation";
import Message from "@/models/Message";
import {
  AccountDeletionError,
  deleteUserAccount,
} from "@/lib/account-deletion";

const userId = new Types.ObjectId().toString();

describe("deleteUserAccount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.adminCount = 2;
    state.conversations = [];
    state.user = {
      _id: new Types.ObjectId(userId),
      username: "testuser",
      email: "Test@Example.com",
      role: "user",
      avatar: null,
      bio: "hello",
      tags: [],
      uploads: [],
      premium: null,
      profileTheme: null,
    };
    (User.findById as any).mockImplementation(() => queryResult(state.user));
  });

  it("anonymizes uploads/comments and removes private links before deleting the profile", async () => {
    state.conversations = [{ _id: new Types.ObjectId() }];

    const result = await deleteUserAccount(userId);

    const oid = new Types.ObjectId(userId);
    expect(Post.updateMany).toHaveBeenCalledWith(
      { author: oid },
      { $set: { author: null, uploaderName: "Anonymous" } },
    );
    expect(Post.updateMany).toHaveBeenCalledWith(
      { likedBy: oid },
      { $pull: { likedBy: oid } },
    );
    expect(Comment.updateMany).toHaveBeenCalledWith(
      { author: oid },
      { $set: { author: null } },
    );
    expect(Pool.updateMany).toHaveBeenCalledWith(
      { creator: oid },
      { $set: { creator: null } },
    );
    expect(Tag.updateMany).toHaveBeenCalledWith(
      { creator: oid },
      { $set: { creator: null } },
    );
    expect(Conversation.deleteMany).toHaveBeenCalled();
    expect(Message.deleteMany).toHaveBeenCalled();
    expect(User.findByIdAndDelete).toHaveBeenCalledWith(oid);

    expect(result).toMatchObject({
      anonymizedPosts: 2,
      anonymizedComments: 3,
      anonymizedPools: 4,
      anonymizedTags: 5,
      deletedConversations: 1,
      deletedMessages: 7,
      subscriptionCancelled: false,
    });
  });

  it("refuses to delete the last remaining admin before touching any data", async () => {
    state.user.role = "admin";
    state.adminCount = 1;

    await expect(deleteUserAccount(userId)).rejects.toMatchObject({
      name: "AccountDeletionError",
      status: 400,
    });
    expect(Post.updateMany).not.toHaveBeenCalled();
    expect(User.findByIdAndDelete).not.toHaveBeenCalled();
  });

  it("throws 404 for a missing/already deleted account", async () => {
    state.user = null;
    await expect(deleteUserAccount(userId)).rejects.toBeInstanceOf(
      AccountDeletionError,
    );
    await expect(deleteUserAccount(userId)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("validates the user id", async () => {
    await expect(deleteUserAccount("not-an-object-id")).rejects.toMatchObject({
      status: 404,
    });
  });
});
