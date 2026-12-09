import { expect, it } from "vitest";
import { telemetryEventSchema } from "~/lib/telemetry/events";

it("strips unknown event and property keys and rejects unknown events", () => {
  expect(telemetryEventSchema.parse({
    event: "chat_message_accepted", prompt: "private",
    properties: { thread_id: "thread", turn_id: "turn", prompt: "private" },
  })).toEqual({ event: "chat_message_accepted", properties: { thread_id: "thread", turn_id: "turn" } });
  expect(telemetryEventSchema.safeParse({ event: "arbitrary", properties: {} }).success).toBe(false);
  expect(telemetryEventSchema.safeParse({ event: "import_finished", properties: {
    import_id: "import", run_id: "run", outcome: "failed", code: "private error text",
  } }).success).toBe(false);
});
