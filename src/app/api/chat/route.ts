import { after } from "next/server";
import { answerTelemetry } from "~/app/api/chat/answer-telemetry";
import { captureEvent } from "~/server/telemetry";
import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { TRPCError } from "@trpc/server";
import { createUIMessageStreamResponse } from "ai";

import { parseChatRequest } from "~/app/api/chat/request";
import { CHAT_QUOTA_ERROR } from "~/lib/chat-limits";
import { assertThreadOwner, messageStorageId } from "~/server/chat/threads";
import { loadSourceLibrary } from "~/server/domain/source-library";
import { mastra, NEXUS_MAX_STEPS } from "~/server/mastra";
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
  try {
    await assertThreadOwner(threadId, userId);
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
        messages: [
          { ...message, id: messageStorageId(userId, threadId, message.id) },
        ],
        memory: { thread: threadId, resource: userId },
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
