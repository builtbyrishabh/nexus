import { describe, expect, it } from "vitest";

import { allowedProperties } from "~/lib/telemetry/events";

describe("allowedProperties", () => {
  it("strips anything outside an event's allowlist", () => {
    const properties = {
      thread_id: "thread-1",
      turn_id: "turn-1",
      prompt: "What does the creator say about pricing?",
    };

    expect(allowedProperties("chat_message_accepted", properties)).toEqual({
      thread_id: "thread-1",
      turn_id: "turn-1",
    });
  });

  it("drops an event whose properties break its schema", () => {
    expect(
      allowedProperties("chat_answer_finished", {
        thread_id: "thread-1",
        turn_id: "turn-1",
        outcome: "completed",
        duration_ms: -1,
        time_to_first_text_ms: null,
      }),
    ).toBeNull();
  });
});
