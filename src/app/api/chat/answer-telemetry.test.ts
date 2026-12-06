import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  captureServerEvent: vi.fn(),
  captureServerException: vi.fn(),
}));

vi.mock("~/server/telemetry", () => mocks);

const { answerTelemetry } = await import("~/app/api/chat/answer-telemetry");

const turn = { thread_id: "thread-1", turn_id: "turn-1" };
type Callbacks = ReturnType<typeof answerTelemetry>;
type Chunk = Parameters<Callbacks["onChunk"]>[0];
type FinishEvent = Parameters<Callbacks["onFinish"]>[0];

function finishedOutcome() {
  expect(mocks.captureServerEvent).toHaveBeenCalledTimes(1);
  const [, event, properties] = mocks.captureServerEvent.mock.calls[0]!;
  expect(event).toBe("chat_answer_finished");
  return properties;
}

describe("answerTelemetry", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reports a completed answer once, with time to first text", async () => {
    const callbacks = answerTelemetry("user_1", turn, new AbortController().signal);

    await callbacks.onChunk({ type: "text-delta" } as Chunk);
    await callbacks.onFinish({} as FinishEvent);
    await callbacks.onAbort({ steps: [] });

    expect(finishedOutcome()).toMatchObject({
      ...turn,
      outcome: "completed",
      duration_ms: expect.any(Number),
      time_to_first_text_ms: expect.any(Number),
    });
  });

  it("tells a timeout apart from a user stopping the answer", async () => {
    const deadline = new AbortController();
    deadline.abort();
    const callbacks = answerTelemetry("user_1", turn, deadline.signal);

    await callbacks.onAbort({ steps: [] });

    expect(finishedOutcome()).toMatchObject({
      outcome: "timed_out",
      time_to_first_text_ms: null,
    });
  });

  it("captures the stream error alongside a failed outcome", async () => {
    const callbacks = answerTelemetry("user_1", turn, new AbortController().signal);
    const error = new Error("provider unavailable");

    await callbacks.onError({ error });

    expect(finishedOutcome()).toMatchObject({ outcome: "failed" });
    expect(mocks.captureServerException).toHaveBeenCalledWith(error, {
      source: "chat_stream",
      distinctId: "user_1",
      ...turn,
    });
  });
});
