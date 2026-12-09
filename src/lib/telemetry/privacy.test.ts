import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { sanitizeEvent } from "~/lib/telemetry/privacy";

const sentinel = "PRIVATE_PROMPT_SENTINEL";
const url = `https://user:password@example.com/chats?q=${sentinel}#${sentinel}`;

describe("telemetry privacy", () => {
  it("keeps valid SDK fields when another SDK field is malformed", () => {
    const output = sanitizeEvent({
      event: "$pageview",
      properties: {
        token: "phc_test",
        distinct_id: "user-1",
        $device_type: null,
        navigation_type: "navigate",
        $prev_pageview_duration: "invalid",
      },
    });
    expect(output.properties).toMatchObject({
      token: "phc_test",
      distinct_id: "user-1",
      navigation_type: "navigate",
      $geoip_disable: true,
    });
    expect(output.properties).not.toHaveProperty("$device_type");
    expect(output.properties).not.toHaveProperty("$prev_pageview_duration");
  });

  it("scrubs allowed URLs recursively and drops unknown keys and all person properties", () => {
    const output = sanitizeEvent({
      event: "$web_vitals",
      properties: {
        $current_url: url,
        $referrer: `https://example.com/sign-in?redirect_url=${encodeURIComponent(url)}`,
        $web_vitals_LCP_event: {
          navigationURL: url,
          $current_url: `data:text/plain,${sentinel}`,
          unknown: sentinel,
        },
        $set: { landing: url },
        $set_once: { first: url },
        relative: `/chats?q=${sentinel}#${sentinel}`,
      },
      $set: { current: url },
      $set_once: { first: url },
    });
    const serialized = JSON.stringify(output);
    expect(serialized).not.toContain(sentinel);
    expect(serialized).not.toContain("password");
    expect(output.properties.$current_url).toBe("https://example.com/chats");
    expect(output.properties.$web_vitals_LCP_event).toEqual({
      navigationURL: "https://example.com/chats",
    });
    expect(output.properties).not.toHaveProperty("relative");
    expect(output.properties).not.toHaveProperty("$set");
    expect(output.properties).not.toHaveProperty("$set_once");
    expect(output.$set).toBeUndefined();
    expect(output.$set_once).toBeUndefined();
  });

  it.each(["$pageview", "$pageleave", "$web_vitals", "$identify", "answer_copied", "unexpected"])(
    "drops campaign, search, initial and unknown properties from %s",
    (event) => {
      const output = sanitizeEvent({
        event,
        properties: {
          token: "phc_test",
          distinct_id: "user-1",
          $device_id: "device-1",
          thread_id: "thread-1",
          message_id: "message-1",
          utm_term: sentinel,
          $session_entry_utm_term: sentinel,
          ph_keyword: sentinel,
          $session_entry_ph_keyword: sentinel,
          $search_engine: sentinel,
          $initial_referrer: sentinel,
          unknown: sentinel,
          $set: { prompt: sentinel },
          $set_once: { prompt: sentinel },
        },
        $set: { prompt: sentinel },
        $set_once: { prompt: sentinel },
      });
      expect(JSON.stringify(output)).not.toContain(sentinel);
      expect(output.properties).toMatchObject({
        token: "phc_test", distinct_id: "user-1", $device_id: "device-1",
      });
      if (event === "answer_copied") {
        expect(output.properties).toMatchObject({ thread_id: "thread-1", message_id: "message-1" });
      } else {
        expect(output.properties).not.toHaveProperty("thread_id");
        expect(output.properties).not.toHaveProperty("message_id");
      }
    },
  );

  it("keeps exception types and frames while dropping all messages, values and source context", () => {
    const output = sanitizeEvent({
      event: "$exception",
      properties: {
        token: "phc_test",
        distinct_id: "user-1",
        source: "request",
        code: "request_failed",
        digest: "1234",
        $exception_message: sentinel,
        $exception_values: sentinel,
        $exception_list: [
          {
            type: "TypeError",
            value: sentinel,
            message: sentinel,
            stacktrace: {
              type: "raw",
              frames: [
                {
                  filename: url,
                  function: "load",
                  lineno: 10,
                  colno: 2,
                  platform: "web:javascript",
                  chunk_id: "chunk-1",
                  pre_context: [sentinel],
                  context_line: sentinel,
                  post_context: [sentinel],
                  vars: { prompt: sentinel },
                },
              ],
            },
          },
        ],
        $set: { prompt: sentinel },
      },
      $set: { prompt: sentinel },
      $set_once: { prompt: sentinel },
    });
    expect(JSON.stringify(output)).not.toContain(sentinel);
    expect(output.properties).toMatchObject({
      token: "phc_test",
      distinct_id: "user-1",
      digest: "1234",
      $process_person_profile: false,
    });
    expect(output.properties.$exception_list).toEqual([
      {
        type: "TypeError",
        stacktrace: {
          type: "raw",
          frames: [
            {
              filename: "https://example.com/chats",
              function: "load",
              lineno: 10,
              colno: 2,
              platform: "web:javascript",
              chunk_id: "chunk-1",
            },
          ],
        },
      },
    ]);
    expect(output.$set).toBeUndefined();
    expect(output.$set_once).toBeUndefined();
  });

  it("fails closed on an unknown exception structure", () => {
    const output = sanitizeEvent({
      event: "$exception",
      properties: { $exception_list: sentinel, arbitrary: sentinel },
    });
    expect(JSON.stringify(output)).not.toContain(sentinel);
    expect(output.properties.$exception_list).toBeUndefined();
  });
});

it("scrubs the real node SDK's exception payload before immediate delivery", async () => {
  const { PostHog } = await import("posthog-node");
  const bodies: string[] = [];
  const client = new PostHog("phc_test", {
    before_send: sanitizeEvent,
    fetchRetryCount: 0,
    fetch: async (_url, options) => {
      bodies.push(
        options.body instanceof Uint8Array
          ? gunzipSync(options.body).toString("utf8")
          : String(options.body),
      );
      return { status: 200, text: async () => "{}", json: async () => ({}) };
    },
  });
  try {
    await client.captureExceptionImmediate(new Error(sentinel), undefined, {
      source: "request",
      code: "request_failed",
      prompt: sentinel,
      $current_url: url,
    });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toContain(sentinel);
    expect(bodies[0]).toContain("$exception_list");
    expect(bodies[0]).toContain("Error");
    expect(bodies[0]).toContain("request_failed");
  } finally {
    await client.shutdown();
  }
});
