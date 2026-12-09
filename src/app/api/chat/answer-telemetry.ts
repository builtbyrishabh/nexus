import { after } from "next/server";

import type { TelemetryEvent } from "~/lib/telemetry/events";
import { captureEvent, captureException } from "~/server/telemetry";

type Outcome = Extract<
  TelemetryEvent,
  { event: "chat_answer_finished" }
>["properties"]["outcome"];

/** Mastra owns stream lifecycle; the first terminal callback wins without adding a deadline. */
export function answerTelemetry(
  userId: string,
  threadId: string,
  turnId: string,
  signal: AbortSignal,
) {
  const startedAt = performance.now();
  let firstTextAt: number | undefined;
  let finished = false;

  function finish(outcome: Outcome, error?: unknown) {
    if (finished) return;
    finished = true;
    const properties = {
      thread_id: threadId,
      turn_id: turnId,
      outcome,
      duration_ms: performance.now() - startedAt,
      ...(firstTextAt !== undefined && {
        time_to_first_text_ms: firstTextAt - startedAt,
      }),
    };
    // Aborts can land after the response closes, so after() may not keep that delivery alive.
    try {
      after(async () => {
        await captureEvent(userId, {
          event: "chat_answer_finished",
          properties,
        });
        if (outcome === "failed") {
          await captureException(
            error,
            { source: "chat", code: "chat_failed" },
            userId,
          );
        }
      });
    } catch {
      // Mastra calls some terminal callbacks unguarded; telemetry must not reach the agent loop.
    }
  }

  return {
    onChunk(chunk: { type: string }) {
      if (chunk.type === "text-delta" && firstTextAt === undefined)
        firstTextAt = performance.now();
    },
    onFinish() {
      finish(signal.aborted ? "aborted" : "completed");
    },
    onError({ error }: { error: unknown }) {
      finish(signal.aborted ? "aborted" : "failed", error);
    },
    onAbort() {
      finish("aborted");
    },
  };
}
