import { z } from "zod";

const turn = { thread_id: z.string().min(1), turn_id: z.string().min(1) };
const answer = { thread_id: z.string().min(1), message_id: z.string().min(1) };
const run = { import_id: z.string().min(1), run_id: z.string().min(1) };

/** The only application events and properties allowed to leave Nexus. */
export const telemetryEventSchema = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("chat_message_accepted"),
    properties: z.object(turn),
  }),
  z.object({
    event: z.literal("chat_answer_finished"),
    properties: z.object({
      ...turn,
      outcome: z.enum(["completed", "aborted", "failed"]),
      duration_ms: z.number().nonnegative(),
      time_to_first_text_ms: z.number().nonnegative().optional(),
    }),
  }),
  z.object({ event: z.literal("import_started"), properties: z.object(run) }),
  z.object({
    event: z.literal("import_finished"),
    properties: z.object({
      ...run,
      outcome: z.enum(["completed", "failed"]),
      code: z.enum(["workflow_failed"]).optional(),
    }),
  }),
  z.object({ event: z.literal("answer_copied"), properties: z.object(answer) }),
  z.object({
    event: z.literal("citation_opened"),
    properties: z.object({
      ...answer,
      placement: z.enum(["inline", "sources"]),
    }),
  }),
]);

export type TelemetryEvent = z.infer<typeof telemetryEventSchema>;
