import posthog from "posthog-js";

import { env } from "~/env";
import { withoutAppUrlQueries } from "~/lib/telemetry/client";
import { outgoingProperties } from "~/lib/telemetry/events";

// Product analytics, error tracking, and Web Vitals. Without a project key nothing loads and every
// `track()` call is a no-op.
if (env.NEXT_PUBLIC_POSTHOG_KEY) {
  posthog.init(env.NEXT_PUBLIC_POSTHOG_KEY, {
    // Direct, not a first-party rewrite: a proxy would forward Clerk's session cookie and the
    // full page URL (`Referer`) to PostHog. Some events are lost to ad blockers in exchange.
    api_host: env.NEXT_PUBLIC_POSTHOG_HOST,
    defaults: "2026-08-30",
    respect_dnt: true,
    capture_exceptions: true,
    capture_performance: { web_vitals: true, network_timing: false },
    // Click autocapture records element text, which here means prompts, answers, and citations.
    autocapture: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    disable_session_recording: true,
    // Masks third-party click IDs and UTM values in URLs; app URLs lose their whole query below.
    mask_personal_data_properties: true,
    // Lets the server attach request errors to this browser's person and session.
    tracing_headers: [window.location.hostname],
    // Tags are applied per event, not `register()`ed, so `reset()` on sign-out can't drop them.
    before_send: (event) => {
      if (!event) return event;
      const scrubbed = withoutAppUrlQueries(event, window.location.origin);
      return { ...scrubbed, properties: outgoingProperties(scrubbed.properties) };
    },
  });
}
