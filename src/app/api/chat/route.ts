import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { MessageList } from "@mastra/core/agent/message-list";
import { TRPCError } from "@trpc/server";
import { createUIMessageStreamResponse } from "ai";

import { parseChatRequest } from "~/app/api/chat/request";
import { CHAT_QUOTA_ERROR } from "~/lib/chat-limits";
import { assertThreadOwner, messageStorageId } from "~/server/chat/threads";
import { loadSourceLibrary } from "~/server/domain/source-library";
import { mastra, nexusMemory, NEXUS_HISTORY_LIMIT, NEXUS_MAX_STEPS } from "~/server/mastra";
import { createNexusRequestContext } from "~/server/mastra/request-context";
import { consumeDailyQuota } from "~/server/usage-quota";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const parsed = parseChatRequest(await req.json().catch(() => null));
  if (!parsed.ok) return new Response(parsed.error, { status: 400 });

  const { message, threadId } = parsed.request;
  // The library read is side-effect free, so start it now to overlap the ownership check.
  // The no-op catch keeps an early 404/429 return from leaving its rejection unhandled.
  const libraryRead = loadSourceLibrary(userId);
  libraryRead.catch(() => undefined);
  let thread: Awaited<ReturnType<typeof assertThreadOwner>>;
  try {
    thread = await assertThreadOwner(threadId, userId);
  } catch (error) {
    if (error instanceof TRPCError && error.code === "NOT_FOUND") {
      return new Response("Not found", { status: 404 });
    }
    throw error;
  }

  if (!(await consumeDailyQuota(userId, "chat"))) {
    return new Response(CHAT_QUOTA_ERROR, { status: 429 });
  }

  const library = await libraryRead;
  const requestContext = createNexusRequestContext(userId, library);

  // Save the question now so reopening the thread can show it while Mastra answers.
  const scopedMessage = { ...message, id: messageStorageId(userId, threadId, message.id) };
  if (!thread) await nexusMemory.createThread({ threadId, resourceId: userId });
  await nexusMemory.saveMessages({
    messages: new MessageList({ threadId, resourceId: userId })
      .add(scopedMessage, "input")
      .get.all.db(),
  });

  const stream = await handleChatStream({
    mastra,
    agentId: "nexus",
    version: "v7",
    params: {
      messages: [scopedMessage],
      memory: {
        thread: threadId,
        resource: userId,
        // Recall also includes the current question that we just saved.
        options: { lastMessages: NEXUS_HISTORY_LIMIT + 1 },
      },
      requestContext,
      maxSteps: NEXUS_MAX_STEPS,
      abortSignal: req.signal,
    },
  });

  return createUIMessageStreamResponse({ stream });
}
