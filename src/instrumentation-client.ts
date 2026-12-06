import posthog from "posthog-js";

import { env } from "~/env";
import { deploymentProperties } from "~/lib/telemetry/events";

// Product analytics, error tracking, and Web Vitals. Without a project key nothing loads and every
// `track()` call is a no-op.
if (env.NEXT_PUBLIC_POSTHOG_KEY) {
  posthog.init(env.NEXT_PUBLIC_POSTHOG_KEY, {
    // First-party proxy (see next.config.js), so blockers don't drop events.
    api_host: "/ingest",
    defaults: "2026-08-30",
    respect_dnt: true,
    capture_exceptions: true,
    capture_performance: { web_vitals: true, network_timing: false },
    // Click autocapture records element text, which here means prompts, answers, and citations.
    autocapture: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    disable_session_recording: true,
    // `?q=` carries a prompt into /chats; never let it ride along in URL properties.
    mask_personal_data_properties: true,
    custom_personal_data_properties: ["q"],
    // Lets the server attach request errors to this browser's person and session.
    tracing_headers: [window.location.hostname],
    // Applied per event rather than `register()`ed, so `reset()` on sign-out can't drop them.
    before_send: (event) =>
      event && {
        ...event,
        properties: { ...event.properties, ...deploymentProperties },
      },
  });
}
