import type { AgentExecutionOptions } from "@mastra/core/agent";

import type { ChatAnswerOutcome } from "~/lib/telemetry/events";
import {
  captureServerEvent,
  captureServerException,
} from "~/server/telemetry";

type AnswerCallbacks = Required<
  Pick<AgentExecutionOptions, "onChunk" | "onFinish" | "onError" | "onAbort">
>;

/**
 * Mastra stream callbacks that report one chat turn's outcome and latency exactly once. `deadline`
 * is the route's own timeout, which tells a timed-out answer apart from a user who stopped it.
 */
export function answerTelemetry(
  distinctId: string,
  turn: { thread_id: string; turn_id: string },
  deadline: AbortSignal,
): AnswerCallbacks {
  const startedAt = performance.now();
  let firstTextAt: number | null = null;
  let finished = false;

  const sinceStart = (time: number) => Math.round(time - startedAt);

  function finish(outcome: ChatAnswerOutcome, error?: unknown) {
    if (finished) return;
    finished = true;
    if (error) {
      captureServerException(error, { source: "chat_stream", distinctId, ...turn });
    }
    captureServerEvent(distinctId, "chat_answer_finished", {
      ...turn,
      outcome,
      duration_ms: sinceStart(performance.now()),
      time_to_first_text_ms: firstTextAt === null ? null : sinceStart(firstTextAt),
    });
  }

  return {
    onChunk: (chunk) => {
      if (firstTextAt === null && chunk.type === "text-delta") {
        firstTextAt = performance.now();
      }
    },
    onFinish: ({ error }) => finish(error ? "failed" : "completed", error),
    onError: ({ error }) =>
      finish(deadline.aborted ? "timed_out" : "failed", error),
    onAbort: () => finish(deadline.aborted ? "timed_out" : "aborted"),
  };
}
