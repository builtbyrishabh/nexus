import "posthog-js/dist/exception-autocapture";
import "posthog-js/dist/web-vitals";

import { env } from "~/env";
import posthog from "posthog-js/dist/module.no-external";

import { sanitizeEvent } from "~/lib/telemetry/privacy";

export { posthog };

export const browserConfig = {
  api_host: env.NEXT_PUBLIC_POSTHOG_HOST,
  persistence: "localStorage",
  capture_pageview: "history_change",
  // Only the plain web-vitals bundle is imported; attribution would need a remote script.
  capture_performance: { web_vitals: true, web_vitals_attribution: false },
  capture_exceptions: {
    capture_unhandled_errors: true,
    capture_unhandled_rejections: true,
    capture_console_errors: false,
  },
  autocapture: false,
  rageclick: false,
  capture_dead_clicks: false,
  capture_heatmaps: false,
  disable_session_recording: true,
  enable_recording_console_log: false,
  disable_surveys: true,
  opt_in_site_apps: false,
  advanced_disable_flags: true,
  save_referrer: false,
  save_campaign_params: false,
  respect_dnt: true,
  before_send: (event) => (event ? sanitizeEvent(event) : null),
} satisfies NonNullable<Parameters<typeof posthog.init>[1]>;

if (env.NEXT_PUBLIC_POSTHOG_KEY) {
  posthog.init(env.NEXT_PUBLIC_POSTHOG_KEY, browserConfig);
}
