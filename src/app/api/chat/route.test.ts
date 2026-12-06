import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequestContext } from "@mastra/core/request-context";
import { TRPCError } from "@trpc/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  assertThreadOwner: vi.fn(),
  loadSourceLibrary: vi.fn(),
  handleChatStream: vi.fn(),
  createUIMessageStream: vi.fn(() => ({ legacy: true })),
  createUIMessageStreamResponse: vi.fn(() => new Response("stream")),
  stream: new ReadableStream(),
  mastra: { id: "mastra" },
  consumeDailyQuota: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@mastra/ai-sdk", () => ({ handleChatStream: mocks.handleChatStream }));
vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    createUIMessageStream: mocks.createUIMessageStream,
    createUIMessageStreamResponse: mocks.createUIMessageStreamResponse,
  };
});
vi.mock("~/server/mastra", () => ({
  mastra: mocks.mastra,
  NEXUS_MAX_STEPS: 30,
}));
vi.mock("~/server/chat/threads", () => ({
  assertThreadOwner: mocks.assertThreadOwner,
}));
vi.mock("~/server/domain/source-library", () => ({
  loadSourceLibrary: mocks.loadSourceLibrary,
}));
vi.mock("~/server/usage-quota", () => ({
  consumeDailyQuota: mocks.consumeDailyQuota,
}));

const { POST } = await import("~/app/api/chat/route");

const threadId = "550e8400-e29b-41d4-a716-446655440000";
const message = {
  id: "message-1",
  role: "user",
  parts: [{ type: "text", text: "What did the creator say?" }],
};

function request(signal?: AbortSignal) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    body: JSON.stringify({ message, threadId }),
    headers: { "content-type": "application/json" },
    signal,
  });
}

describe("POST /api/chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ userId: "user-1" });
    mocks.assertThreadOwner.mockResolvedValue(null);
    mocks.loadSourceLibrary.mockResolvedValue({
      hasSources: true,
      allowedCreators: [
        { handle: "alex", displayName: "Alex Hormozi" },
      ],
    });
    mocks.handleChatStream.mockResolvedValue(mocks.stream);
    mocks.consumeDailyQuota.mockResolvedValue(true);
  });

  it("authenticates ownership and delegates the native message to Mastra", async () => {
    const response = await POST(request());

    expect(response.status).toBe(200);
    expect(mocks.assertThreadOwner).toHaveBeenCalledWith(threadId, "user-1");
    expect(mocks.loadSourceLibrary).toHaveBeenCalledWith("user-1");
    expect(mocks.handleChatStream).toHaveBeenCalledWith({
      mastra: mocks.mastra,
      agentId: "nexus",
      version: "v7",
      params: {
        messages: [message],
        memory: { thread: threadId, resource: "user-1" },
        requestContext: expect.any(RequestContext),
        maxSteps: 30,
        abortSignal: expect.any(AbortSignal),
        onChunk: expect.any(Function),
        onFinish: expect.any(Function),
        onError: expect.any(Function),
        onAbort: expect.any(Function),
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

  it("stops the answer when the client disconnects", async () => {
    const client = new AbortController();
    await POST(request(client.signal));

    const { abortSignal } = mocks.handleChatStream.mock.calls[0]![0].params;
    expect(abortSignal.aborted).toBe(false);
    client.abort();
    expect(abortSignal.aborted).toBe(true);
  });

  it("rejects unauthenticated requests before invoking the agent", async () => {
    mocks.auth.mockResolvedValue({ userId: null });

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
    expect(mocks.loadSourceLibrary).not.toHaveBeenCalled();
    expect(mocks.handleChatStream).not.toHaveBeenCalled();
  });

  it("returns 429 before invoking paid work when the daily quota is exhausted", async () => {
    mocks.consumeDailyQuota.mockResolvedValue(false);

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(mocks.consumeDailyQuota).toHaveBeenCalledWith("user-1", "chat");
    expect(mocks.loadSourceLibrary).not.toHaveBeenCalled();
    expect(mocks.handleChatStream).not.toHaveBeenCalled();
  });
});
