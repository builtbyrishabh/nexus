import { z } from "zod";

import { env } from "~/env";

const id = z.string().min(1).max(128);
const count = z.number().int().nonnegative();
const milliseconds = z.number().int().nonnegative();

export const chatAnswerOutcomes = [
  "completed",
  "aborted",
  "failed",
  "timed_out",
] as const;
export type ChatAnswerOutcome = (typeof chatAnswerOutcomes)[number];

/** Authoritative outcomes, captured by the server where they actually happen. */
const serverEvents = {
  chat_message_accepted: z.object({ thread_id: id, turn_id: id }),
  chat_answer_finished: z.object({
    thread_id: id,
    turn_id: id,
    outcome: z.enum(chatAnswerOutcomes),
    duration_ms: milliseconds,
    time_to_first_text_ms: milliseconds.nullable(),
  }),
  chat_request_rejected: z.object({
    reason: z.enum(["invalid_request", "thread_not_found", "quota_exceeded"]),
  }),
  import_started: z.object({ import_id: id }),
  import_completed: z.object({ import_id: id, indexed: count, failed: count }),
  import_failed: z.object({
    import_id: id,
    code: z.enum(["enqueue_failed", "run_failed"]),
  }),
};

/** User intent that only the browser can see. */
const clientEvents = {
  chat_message_submitted: z.object({ thread_id: id }),
  citation_opened: z.object({
    thread_id: id,
    turn_id: id,
    placement: z.enum(["inline", "sources"]),
  }),
  citation_clicked: z.object({ thread_id: id, turn_id: id }),
  answer_copied: z.object({ thread_id: id, turn_id: id }),
  chat_stop_clicked: z.object({ thread_id: id }),
  chat_retry_clicked: z.object({ thread_id: id }),
  import_submitted: z.object({}),
};

/**
 * Every product event Nexus sends and the only properties each may carry. Opaque IDs (thread,
 * turn = the user message ID, import) let later events — such as per-turn AI cost — join on them.
 * Prompts, answers, transcripts, and tool payloads have no slot here by design.
 */
const productEvents = { ...serverEvents, ...clientEvents };

export type ServerEvent = keyof typeof serverEvents;
export type ClientEvent = keyof typeof clientEvents;
export type ProductEvent = keyof typeof productEvents;
export type ProductEventProperties<E extends ProductEvent> = z.input<
  (typeof productEvents)[E]
>;

/**
 * The allowlisted properties of one event, or `null` when they don't match its schema. Unknown keys
 * are stripped, so a caller can never smuggle content through a typed-looking object.
 */
export function allowedProperties<E extends ProductEvent>(
  event: E,
  properties: ProductEventProperties<E>,
): Record<string, unknown> | null {
  const parsed = productEvents[event].safeParse(properties);
  return parsed.success ? parsed.data : null;
}

/**
 * Drizzle appends bound values to its error messages (`params: …`) and the AI SDK appends model
 * output (`Text: …`, `Value: …`, `Invalid response data: …`). Keep the label, drop what follows.
 */
const errorPayload = /\b(params|Text|Value|Invalid response data): [\s\S]*/;

/** PostHog's exception chain, causes included, with payloads cut from each message. */
const redactedExceptions = z
  .array(
    z
      .object({
        value: z
          .string()
          .transform((message) => message.replace(errorPayload, "$1: [redacted]"))
          .optional(),
      })
      .passthrough(),
  )
  .catch([]);

const deploymentProperties = {
  environment: env.NEXT_PUBLIC_VERCEL_ENV,
  ...(env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA && {
    release: env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
  }),
};

/**
 * The last stop for every client and server event, exceptions included: both SDKs run it as their
 * before-send hook. Tags the deployment and redacts exception messages.
 */
export function outgoingProperties(
  properties: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    ...properties,
    ...("$exception_list" in properties && {
      $exception_list: redactedExceptions.parse(properties.$exception_list),
    }),
    ...deploymentProperties,
  };
}
