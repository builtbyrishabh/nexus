import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tasks: [] as Array<() => Promise<void>>,
  captureEvent: vi.fn(), captureException: vi.fn(),
}));
vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => mocks.tasks.push(task) }));
vi.mock("~/server/telemetry", () => ({ captureEvent: mocks.captureEvent, captureException: mocks.captureException }));

import { answerTelemetry } from "~/app/api/chat/answer-telemetry";

beforeEach(() => { vi.clearAllMocks(); mocks.tasks.length = 0; });

describe("native chat terminal callbacks", () => {
  it.each(["completed", "aborted", "failed"] as const)("reports %s exactly once", async (outcome) => {
    const clock = vi.spyOn(performance, "now");
    onTestFinished(() => clock.mockRestore());
    const controller = new AbortController();
    clock.mockReturnValue(1_000);
    const telemetry = answerTelemetry("user", "thread", "client-turn", controller.signal);
    clock.mockReturnValue(1_200);
    telemetry.onChunk({ type: "tool-call" });
    clock.mockReturnValue(1_300);
    telemetry.onChunk({ type: "text-delta" });
    clock.mockReturnValue(1_700);
    telemetry.onChunk({ type: "text-delta" });
    clock.mockReturnValue(2_000);
    if (outcome === "completed") telemetry.onFinish();
    if (outcome === "failed") telemetry.onError({ error: new Error("private") });
    if (outcome === "aborted") { controller.abort(); telemetry.onAbort(); }
    telemetry.onFinish(); telemetry.onAbort(); telemetry.onError({ error: new Error("late") });
    await Promise.all(mocks.tasks.map((task) => task()));
    expect(mocks.captureEvent).toHaveBeenCalledExactlyOnceWith("user", {
      event: "chat_answer_finished",
      properties: {
        thread_id: "thread", turn_id: "client-turn", outcome,
        duration_ms: 1_000, time_to_first_text_ms: 300,
      },
    });
    expect(mocks.captureException).toHaveBeenCalledTimes(outcome === "failed" ? 1 : 0);
  });

  it("classifies an error after a client abort as aborted, without inventing first text", async () => {
    const controller = new AbortController();
    const telemetry = answerTelemetry("user", "thread", "turn", controller.signal);
    controller.abort();
    telemetry.onError({ error: new Error("aborted") });
    await Promise.all(mocks.tasks.map((task) => task()));
    expect(mocks.captureEvent.mock.calls[0]?.[1].properties).toEqual({
      thread_id: "thread", turn_id: "turn", outcome: "aborted", duration_ms: expect.any(Number),
    });
    expect(controller.signal.aborted).toBe(true);
  });
});
