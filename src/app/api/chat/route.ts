import { after } from "next/server";
import { answerTelemetry } from "~/app/api/chat/answer-telemetry";
import { captureEvent } from "~/server/telemetry";
import { handleChatStream } from "@mastra/ai-sdk";
import { MessageList } from "@mastra/core/agent/message-list";
import { TRPCError } from "@trpc/server";
import { createUIMessageStreamResponse } from "ai";

import { parseChatRequest } from "~/app/api/chat/request";
import { CHAT_QUOTA_ERROR, GUEST_QUOTA_ERROR } from "~/lib/chat-limits";
import { assertThreadOwner, messageStorageId } from "~/server/chat/threads";
import { loadSourceLibrary } from "~/server/domain/source-library";
import { mastra, nexusMemory, NEXUS_HISTORY_LIMIT, NEXUS_MAX_STEPS } from "~/server/mastra";
import { createNexusRequestContext } from "~/server/mastra/request-context";
import { consumeChatQuota } from "~/server/usage-quota";
import { getViewer } from "~/server/viewer";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  // Signed-out visitors chat as guests over the shared catalog; see getViewer.
  const viewer = await getViewer();
  if (!viewer) return new Response("Unauthorized", { status: 401 });
  const userId = viewer.id;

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

  if (!(await consumeChatQuota(viewer))) {
    return new Response(viewer.isGuest ? GUEST_QUOTA_ERROR : CHAT_QUOTA_ERROR, {
      status: 429,
    });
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

  after(() =>
    captureEvent(userId, {
      event: "chat_message_accepted",
      properties: { thread_id: threadId, turn_id: message.id },
    }),
  );
  const telemetry = answerTelemetry(userId, threadId, message.id, req.signal);

  let stream;
  try {
    stream = await handleChatStream({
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
        ...telemetry,
      },
    });
  } catch (error) {
    telemetry.onError({ error });
    throw error;
  }

  return createUIMessageStreamResponse({ stream });
}
