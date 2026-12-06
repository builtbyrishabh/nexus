import { DrizzleQueryError } from "drizzle-orm/errors";
import { JSONParseError } from "ai";
import { describe, expect, it } from "vitest";

import { allowedProperties, outgoingProperties } from "~/lib/telemetry/events";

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

describe("outgoingProperties", () => {
  it("redacts payloads that libraries embed in exception messages", () => {
    const secret = "What does the creator\nsay about pricing?";
    const parse = new JSONParseError({ text: secret, cause: new Error("bad") });
    const query = new DrizzleQueryError("insert into t values ($1)", [secret]);

    const { $exception_list } = outgoingProperties({
      $exception_list: [
        { type: "Error", value: query.message },
        { type: "AI_JSONParseError", value: parse.message },
        { type: "Error", value: "Connection refused" },
      ],
    });

    expect($exception_list).toEqual([
      {
        type: "Error",
        value: "Failed query: insert into t values ($1)\nparams: [redacted]",
      },
      { type: "AI_JSONParseError", value: "JSON parsing failed: Text: [redacted]" },
      { type: "Error", value: "Connection refused" },
    ]);
  });
});
