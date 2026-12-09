import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { sanitizeEvent } from "~/lib/telemetry/privacy";

const sentinel = "PRIVATE_PROMPT_SENTINEL";
const url = `https://user:password@example.com/chats?q=${sentinel}#${sentinel}`;

describe("telemetry privacy", () => {
  it("removes credentials, queries and fragments at every depth and on both envelopes", () => {
    const output = sanitizeEvent({
      event: "$web_vitals",
      properties: {
        $current_url: url,
        $referrer: `https://example.com/sign-in?redirect_url=${encodeURIComponent(url)}`,
        $web_vitals_LCP_event: { url, metrics: [{ source: url }] },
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
    expect(output.$set?.current).toBe("https://example.com/chats");
    expect(output.$set_once?.first).toBe("https://example.com/chats");
  });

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
