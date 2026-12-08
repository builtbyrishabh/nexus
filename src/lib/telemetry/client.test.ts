import type { CaptureResult } from "posthog-js";
import { describe, expect, it } from "vitest";

import { withoutAppUrlQueries } from "~/lib/telemetry/client";

const origin = "https://nexus.example";

describe("withoutAppUrlQueries", () => {
  it("cuts prompts out of app URLs in event and person properties", () => {
    const prompt = `${origin}/chats?q=What%20does%20Hormozi%20say`;
    const signIn = `${origin}/sign-in?redirect_url=${encodeURIComponent(prompt)}#top`;
    const event = {
      uuid: "1",
      event: "$pageview",
      properties: {
        $current_url: signIn,
        $referrer: prompt,
        $pathname: "/sign-in",
        thread_id: "thread-1",
        $web_vitals_LCP_event: { name: "LCP", value: 812, $current_url: prompt },
      },
      $set: { $current_url: prompt },
      $set_once: { $initial_current_url: signIn },
    } satisfies CaptureResult;

    expect(withoutAppUrlQueries(event, origin)).toEqual({
      ...event,
      properties: {
        $current_url: `${origin}/sign-in`,
        $referrer: `${origin}/chats`,
        $pathname: "/sign-in",
        thread_id: "thread-1",
        $web_vitals_LCP_event: { name: "LCP", value: 812, $current_url: `${origin}/chats` },
      },
      $set: { $current_url: `${origin}/chats` },
      $set_once: { $initial_current_url: `${origin}/sign-in` },
    });
  });

  it("leaves other sites' URLs to PostHog's own masking", () => {
    const event = {
      uuid: "1",
      event: "$pageview",
      properties: { $referrer: "https://www.google.com/search?q=nexus" },
    } satisfies CaptureResult;

    expect(withoutAppUrlQueries(event, origin)).toEqual(event);
  });
});
