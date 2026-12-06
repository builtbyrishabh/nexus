import { auth } from "@clerk/nextjs/server";
import { handleChatStream } from "@mastra/ai-sdk";
import { RequestContext } from "@mastra/core/request-context";
import { TRPCError } from "@trpc/server";
import { createUIMessageStreamResponse } from "ai";

import { answerTelemetry } from "~/app/api/chat/answer-telemetry";
import { parseChatRequest } from "~/app/api/chat/request";
import { CHAT_QUOTA_ERROR } from "~/lib/chat-limits";
import type { ProductEventProperties } from "~/lib/telemetry/events";
import { assertThreadOwner } from "~/server/chat/threads";
import {
  loadSourceLibrary,
  type NexusRequestContext,
} from "~/server/domain/source-library";
import { mastra, NEXUS_MAX_STEPS } from "~/server/mastra";
import { captureServerEvent } from "~/server/telemetry";
import { consumeDailyQuota } from "~/server/usage-quota";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

// Stop the answer just before the platform kills the function, so the turn ends cleanly and is
// reported as timed out instead of vanishing.
const ANSWER_DEADLINE_MS = (maxDuration - 5) * 1000;

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const reject = (
    reason: ProductEventProperties<"chat_request_rejected">["reason"],
    response: Response,
  ) => {
    captureServerEvent(userId, "chat_request_rejected", { reason });
    return response;
  };

  const parsed = await parseChatRequest(await req.json().catch(() => null));
  if (!parsed.ok) {
    return reject("invalid_request", new Response(parsed.error, { status: 400 }));
  }

  const { message, threadId } = parsed.request;
  try {
    await assertThreadOwner(threadId, userId);
  } catch (error) {
    if (error instanceof TRPCError && error.code === "NOT_FOUND") {
      return reject("thread_not_found", new Response("Not found", { status: 404 }));
    }
    throw error;
  }

  if (!(await consumeDailyQuota(userId, "chat"))) {
    return reject("quota_exceeded", new Response(CHAT_QUOTA_ERROR, { status: 429 }));
  }

  const turn = { thread_id: threadId, turn_id: message.id };
  captureServerEvent(userId, "chat_message_accepted", turn);

  const library = await loadSourceLibrary(userId);
  const requestContext = new RequestContext<NexusRequestContext>();
  requestContext.set("userId", userId);
  requestContext.set("hasSources", library.hasSources);
  requestContext.set("allowedCreators", library.allowedCreators);

  const deadline = AbortSignal.timeout(ANSWER_DEADLINE_MS);
  const stream = await handleChatStream({
    mastra,
    agentId: "nexus",
    version: "v7",
    params: {
      messages: [message],
      memory: { thread: threadId, resource: userId },
      requestContext,
      maxSteps: NEXUS_MAX_STEPS,
      abortSignal: AbortSignal.any([req.signal, deadline]),
      ...answerTelemetry(userId, turn, deadline),
    },
  });

  return createUIMessageStreamResponse({ stream });
}
