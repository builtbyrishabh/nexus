import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequestContext } from "@mastra/core/request-context";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  getViewer: vi.fn(),
  captureEvent: vi.fn(),
  captureException: vi.fn(),
  assertThreadOwner: vi.fn(),
  loadSourceLibrary: vi.fn(),
  handleChatStream: vi.fn(),
  createUIMessageStreamResponse: vi.fn(() => new Response("stream")),
  stream: new ReadableStream(),
  mastra: { id: "mastra" },
  createThread: vi.fn(),
  saveMessages: vi.fn(),
  consumeChatQuota: vi.fn(),
}));

vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("~/server/telemetry", () => ({ captureEvent: mocks.captureEvent, captureException: mocks.captureException }));
vi.mock("~/server/viewer", () => ({ getViewer: mocks.getViewer }));
vi.mock("@mastra/ai-sdk", () => ({ handleChatStream: mocks.handleChatStream }));
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    createUIMessageStreamResponse: mocks.createUIMessageStreamResponse,
  };
});
vi.mock("~/server/mastra", () => ({
  mastra: mocks.mastra,
  nexusMemory: { createThread: mocks.createThread, saveMessages: mocks.saveMessages },
  NEXUS_HISTORY_LIMIT: 20,
  NEXUS_MAX_STEPS: 30,
}));
vi.mock("~/server/chat/threads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/server/chat/threads")>()),
  assertThreadOwner: mocks.assertThreadOwner,
}));
vi.mock("server-only", () => ({}));
vi.mock("~/server/domain/source-library", () => ({
  loadSourceLibrary: mocks.loadSourceLibrary,
}));
vi.mock("~/server/usage-quota", () => ({
  consumeChatQuota: mocks.consumeChatQuota,
}));

const { POST } = await import("~/app/api/chat/route");
const { GUEST_QUOTA_ERROR } = await import("~/lib/chat-limits");

const threadId = "550e8400-e29b-41d4-a716-446655440000";
const message = {
  id: "message-1",
  role: "user",
  parts: [{ type: "text", text: "What did the creator say?" }],
};

function request() {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    body: JSON.stringify({ message, threadId, userId: "untrusted-user" }),
    headers: { "content-type": "application/json" },
  });
}

describe("POST /api/chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getViewer.mockResolvedValue({ id: "user-1", isGuest: false });
    mocks.assertThreadOwner.mockResolvedValue(null);
    mocks.loadSourceLibrary.mockResolvedValue({
      hasSources: true,
      allowedCreators: [
        { handle: "alex", displayName: "Alex Hormozi" },
      ],
    });
    mocks.handleChatStream.mockResolvedValue(mocks.stream);
    mocks.consumeChatQuota.mockResolvedValue(true);
  });

  it("saves the question before streaming with the same scoped message ID", async () => {
    const req = request();
    let finishSave!: () => void;
    mocks.saveMessages.mockReturnValueOnce(new Promise<void>((resolve) => {
      finishSave = resolve;
    }));
    const pending = POST(req);

    const id = `nexus:user-1:${threadId}:${message.id}`;
    await vi.waitFor(() => expect(mocks.saveMessages).toHaveBeenCalledWith({
      messages: [expect.objectContaining({
        id,
        threadId,
        resourceId: "user-1",
        role: "user",
        content: expect.objectContaining({
          parts: [expect.objectContaining(message.parts[0])],
        }),
      })],
    }));
    expect(mocks.createThread).toHaveBeenCalledExactlyOnceWith({ threadId, resourceId: "user-1" });
    expect(mocks.createThread).toHaveBeenCalledBefore(mocks.saveMessages);
    expect(mocks.handleChatStream).not.toHaveBeenCalled();
    finishSave();
    const response = await pending;

    expect(response.status).toBe(200);
    expect(mocks.assertThreadOwner).toHaveBeenCalledWith(threadId, "user-1");
    expect(mocks.loadSourceLibrary).toHaveBeenCalledWith("user-1");
    expect(mocks.handleChatStream).toHaveBeenCalledWith({
      mastra: mocks.mastra,
      agentId: "nexus",
      version: "v7",
      params: {
        messages: [{ ...message, id, parts: [expect.objectContaining(message.parts[0])] }],
        memory: { thread: threadId, resource: "user-1", options: { lastMessages: 21 } },
        requestContext: expect.any(RequestContext),
        maxSteps: 30,
        abortSignal: req.signal,
        onChunk: expect.any(Function), onFinish: expect.any(Function),
        onError: expect.any(Function), onAbort: expect.any(Function),
      },
    });
    const call = mocks.handleChatStream.mock.calls[0]![0];
    const requestContext = call.params.requestContext as RequestContext;
    expect(requestContext.getRaw("userId")).toBe("user-1");
    expect(requestContext.getRaw("hasSources")).toBe(true);
    expect(requestContext.getRaw("allowedCreators")).toEqual([
      { handle: "alex", displayName: "Alex Hormozi" },
    ]);
    expect(mocks.createUIMessageStreamResponse).toHaveBeenCalledWith({
      stream: mocks.stream,
    });
  });

  it("rejects unauthenticated requests before invoking the agent", async () => {
    mocks.getViewer.mockResolvedValue(null);

    const response = await POST(request());

    expect(response.status).toBe(401);
    expect(mocks.assertThreadOwner).not.toHaveBeenCalled();
    expect(mocks.loadSourceLibrary).not.toHaveBeenCalled();
    expect(mocks.handleChatStream).not.toHaveBeenCalled();
  });

  it("returns not found for a thread owned by another user", async () => {
    mocks.assertThreadOwner.mockRejectedValue(
      new TRPCError({ code: "NOT_FOUND" }),
    );

    const response = await POST(request());

    expect(response.status).toBe(404);
    expect(mocks.consumeChatQuota).not.toHaveBeenCalled();
    expect(mocks.handleChatStream).not.toHaveBeenCalled();
  });

  it("returns 429 without saving or starting the stream when the daily quota is exhausted", async () => {
    mocks.consumeChatQuota.mockResolvedValue(false);

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(mocks.consumeChatQuota).toHaveBeenCalledWith({ id: "user-1", isGuest: false });
    expect(mocks.createThread).not.toHaveBeenCalled();
    expect(mocks.saveMessages).not.toHaveBeenCalled();
    expect(mocks.handleChatStream).not.toHaveBeenCalled();
  });

  it("lets a guest chat in their own threads and caps them with the demo limit", async () => {
    mocks.getViewer.mockResolvedValue({ id: "guest_abc", isGuest: true });
    mocks.consumeChatQuota.mockResolvedValue(false);

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(await response.text()).toBe(GUEST_QUOTA_ERROR);
    expect(mocks.assertThreadOwner).toHaveBeenCalledWith(threadId, "guest_abc");
    expect(mocks.handleChatStream).not.toHaveBeenCalled();
  });

  it("reads the source library while the ownership check is in flight", async () => {
    let resolveOwner!: () => void;
    mocks.assertThreadOwner.mockReturnValue(
      new Promise<void>((resolve) => (resolveOwner = resolve)),
    );

    const pending = POST(request());
    await vi.waitFor(() =>
      expect(mocks.loadSourceLibrary).toHaveBeenCalledWith("user-1"),
    );
    expect(mocks.consumeChatQuota).not.toHaveBeenCalled();

    resolveOwner();
    expect((await pending).status).toBe(200);
    expect(mocks.consumeChatQuota).toHaveBeenCalledWith({ id: "user-1", isGuest: false });
  });

  it("keeps not found when the library read also fails", async () => {
    mocks.assertThreadOwner.mockRejectedValue(
      new TRPCError({ code: "NOT_FOUND" }),
    );
    mocks.loadSourceLibrary.mockRejectedValue(new Error("db down"));

    expect((await POST(request())).status).toBe(404);
    expect(mocks.consumeChatQuota).not.toHaveBeenCalled();
  });

  it("does not hide unexpected ownership failures", async () => {
    mocks.assertThreadOwner.mockRejectedValue(new Error("db down"));

    await expect(POST(request())).rejects.toThrow("db down");
    expect(mocks.consumeChatQuota).not.toHaveBeenCalled();
    expect(mocks.handleChatStream).not.toHaveBeenCalled();
  });
});

it("passes the client's abort signal unchanged to Mastra", async () => {
  const controller = new AbortController();
  const req = new Request("http://localhost/api/chat", {
    method: "POST", body: JSON.stringify({ message, threadId }), signal: controller.signal,
  });
  mocks.getViewer.mockResolvedValue({ id: "user-1", isGuest: false });
  mocks.assertThreadOwner.mockResolvedValue(null);
  mocks.loadSourceLibrary.mockResolvedValue({ hasSources: true, allowedCreators: [] });
  mocks.consumeChatQuota.mockResolvedValue(true);
  mocks.handleChatStream.mockResolvedValue(mocks.stream);
  await POST(req);
  const passed = mocks.handleChatStream.mock.lastCall?.[0].params.abortSignal;
  expect(passed).toBe(req.signal);
  controller.abort();
  expect(passed.aborted).toBe(true);
});
