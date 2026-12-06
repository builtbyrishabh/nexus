import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  memory: {
    getThreadById: vi.fn(),
    listThreads: vi.fn(),
    recall: vi.fn(),
    updateThread: vi.fn(),
    deleteThread: vi.fn(),
  },
  toAISdkMessages: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("~/server/mastra", () => ({
  nexusMemory: mocks.memory,
  storage: {},
}));
vi.mock("@mastra/memory", () => ({
  Memory: class {
    constructor() {
      return mocks.memory;
    }
  },
}));
vi.mock("@mastra/ai-sdk/ui", () => ({
  toAISdkMessages: mocks.toAISdkMessages,
}));

const threads = await import("~/server/chat/threads");

describe("chat threads", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects another user's legacy thread before reading or changing it", async () => {
    mocks.memory.getThreadById.mockImplementation(async ({ threadId }) => threadId === "thread-1" ? {
      id: "thread-1",
      resourceId: "another-user",
    } : null);

    const notFound = { code: "NOT_FOUND" } satisfies Partial<TRPCError>;
    await expect(threads.resolveChatThreadId("thread-1", "user-1")).rejects.toMatchObject(notFound);
    await expect(threads.loadThreadMessages("thread-1", "user-1")).rejects.toMatchObject(notFound);
    await expect(threads.renameThread("thread-1", "user-1", "name")).rejects.toMatchObject(notFound);
    await expect(threads.deleteThread("thread-1", "user-1")).rejects.toMatchObject(notFound);
    expect(mocks.memory.recall).not.toHaveBeenCalled();
    expect(mocks.memory.updateThread).not.toHaveBeenCalled();
    expect(mocks.memory.deleteThread).not.toHaveBeenCalled();
  });

  it("isolates new threads and messages when two users use the same client IDs", async () => {
    mocks.memory.getThreadById.mockResolvedValue(null);

    const [threadA, threadB] = await Promise.all([
      threads.resolveChatThreadId("thread-1", "user-1"),
      threads.resolveChatThreadId("thread-1", "user-2"),
    ]);
    expect(threadA).not.toBe(threadB);
    expect(threads.messageStorageId("user-1", "thread-1", "message-1")).not.toBe(
      threads.messageStorageId("user-2", "thread-1", "message-1"),
    );
  });

  it("lists a persisted UUID that main can look up and restores public message IDs", async () => {
    const thread = {
      id: "c778735c-09fa-8ead-a2c1-4643fa058bc0",
      resourceId: "user-1",
      title: "Chat",
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    mocks.memory.listThreads.mockResolvedValue({ threads: [thread] });
    mocks.memory.getThreadById.mockResolvedValue(thread);
    mocks.memory.recall.mockResolvedValue({ messages: [] });
    mocks.toAISdkMessages.mockReturnValue([
      { id: `nexus:user-1:${thread.id}:message-1`, role: "user", parts: [] },
    ]);

    await expect(threads.listUserThreads("user-1")).resolves.toMatchObject([{ id: thread.id }]);
    await expect(threads.loadThreadMessages(thread.id, "user-1")).resolves.toMatchObject([{ id: "message-1" }]);
    expect(mocks.memory.recall).toHaveBeenCalledWith({ threadId: thread.id, resourceId: "user-1", perPage: false });
  });

  it("loads native AI SDK v7 messages through the shared memory instance", async () => {
    const storedMessages = [{ id: "stored-1" }];
    const uiMessages = [
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "tool-searchCreatorCatalog",
            state: "output-available",
            output: { evidence: [] },
          },
        ],
      },
    ];
    mocks.memory.getThreadById.mockImplementation(async ({ threadId }) => threadId === "thread-1" ? {
      id: "thread-1",
      resourceId: "user-1",
    } : null);
    mocks.memory.recall.mockResolvedValue({ messages: storedMessages });
    mocks.toAISdkMessages.mockReturnValue(uiMessages);

    await expect(threads.loadThreadMessages("thread-1", "user-1")).resolves.toEqual(
      uiMessages,
    );
    expect(mocks.memory.recall).toHaveBeenCalledWith({
      threadId: "thread-1",
      resourceId: "user-1",
      perPage: false,
    });
    expect(mocks.toAISdkMessages).toHaveBeenCalledWith(storedMessages, {
      version: "v7",
    });
  });
});
