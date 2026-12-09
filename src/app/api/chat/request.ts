import type { UIMessage } from "ai";
import { z } from "zod";

import { CHAT_LENGTH_ERROR, MAX_CHAT_TEXT_LENGTH } from "~/lib/chat-limits";

const bodySchema = z.object({
  message: z.unknown(),
  threadId: z.string().uuid(),
});

const userMessageSchema = z.object({
  id: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),
  role: z.literal("user"),
  parts: z
    .array(z.object({ type: z.literal("text"), text: z.string() }))
    .min(1)
    .max(32),
});

export type ChatRequest = { message: UIMessage; threadId: string };

export type ParseResult =
  | { ok: true; request: ChatRequest }
  | { ok: false; error: string };

/** Accept one text-only AI SDK user message and strip client-supplied metadata. */
export function parseChatRequest(body: unknown): ParseResult {
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, error: "Malformed request body" };

  const message = userMessageSchema.safeParse(parsed.data.message);
  if (!message.success || !message.data.parts.some((part) => part.text.trim())) {
    return { ok: false, error: "The request must contain a user text message" };
  }
  const length = message.data.parts.reduce((total, part) => total + part.text.length, 0);
  if (length > MAX_CHAT_TEXT_LENGTH) {
    return { ok: false, error: CHAT_LENGTH_ERROR };
  }

  return {
    ok: true,
    request: {
      message: message.data,
      threadId: parsed.data.threadId,
    },
  };
}
