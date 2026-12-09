import { z } from "zod";

import { telemetryEventSchema } from "~/lib/telemetry/events";

export const telemetryTags = {
  ...(process.env.NEXT_PUBLIC_VERCEL_ENV && {
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV,
  }),
  ...(process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA && {
    release: process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
  }),
};

// Context lines, exception values/messages, causes and arbitrary SDK metadata are excluded.
const exceptionSchema = z.object({
  type: z.string().optional(),
  stacktrace: z
    .object({
      // PostHog parses stacks by type; chunk_id maps minified frames to source maps.
      type: z.literal("raw").optional(),
      frames: z.array(
        z.object({
          filename: z.string().optional(),
          function: z.string().optional(),
          lineno: z.number().optional(),
          colno: z.number().optional(),
          in_app: z.boolean().optional(),
          platform: z.string().optional(),
          chunk_id: z.string().optional(),
        }),
      ),
    })
    .optional(),
});
// posthog-js 1.458.0: getEventProperties, _calculateEventProperties and PageViewManager.
// Shared with posthog-node; campaign, search, initial and person properties are never allowed.
const sdkPropertiesSchema = z.object({
  token: z.string().optional(),
  distinct_id: z.string().optional(),
  $device_id: z.string().optional(),
  $session_id: z.string().optional(),
  $window_id: z.string().optional(),
  $pageview_id: z.string().optional(),
  $insert_id: z.string().optional(),
  $lib: z.string().optional(),
  $lib_version: z.string().optional(),
  $current_url: z.string().optional(),
  $pathname: z.string().optional(),
  $host: z.string().optional(),
  $referring_domain: z.string().optional(),
  $browser: z.string().optional(),
  $browser_version: z.number().nullish(),
  $os: z.string().optional(),
  $os_version: z.string().optional(),
  $device_type: z.string().optional(),
  $screen_height: z.number().optional(),
  $screen_width: z.number().optional(),
  $viewport_height: z.number().optional(),
  $viewport_width: z.number().optional(),
  $process_person_profile: z.boolean().optional(),
  $is_identified: z.boolean().optional(),
});
const pagePropertiesSchema = z.object({
  navigation_type: z.string().optional(),
  $prev_pageview_id: z.string().optional(),
  $prev_pageview_pathname: z.string().optional(),
  $prev_pageview_duration: z.number().optional(),
  $prev_pageview_last_scroll: z.number().optional(),
  $prev_pageview_last_scroll_percentage: z.number().optional(),
  $prev_pageview_max_scroll: z.number().optional(),
  $prev_pageview_max_scroll_percentage: z.number().optional(),
  $prev_pageview_last_content: z.number().optional(),
  $prev_pageview_last_content_percentage: z.number().optional(),
  $prev_pageview_max_content: z.number().optional(),
  $prev_pageview_max_content_percentage: z.number().optional(),
});
// @posthog/browser-common 0.16.0 emits CLS, FCP, INP and LCP. Attribution is disabled.
const metricSchema = z.object({
  name: z.enum(["CLS", "FCP", "INP", "LCP"]).optional(),
  value: z.number().optional(),
  delta: z.number().optional(),
  rating: z.enum(["good", "needs-improvement", "poor"]).optional(),
  id: z.string().optional(),
  navigationType: z.string().optional(),
  navigationId: z.union([z.string(), z.number()]).optional(),
  navigationURL: z.string().optional(),
  $current_url: z.string().optional(),
  timestamp: z.number().optional(),
  $session_id: z.string().optional(),
  $window_id: z.string().optional(),
});
const webVitalsPropertiesSchema = z.object({
  $web_vitals_CLS_event: metricSchema.optional(),
  $web_vitals_CLS_value: z.number().optional(),
  $web_vitals_FCP_event: metricSchema.optional(),
  $web_vitals_FCP_value: z.number().optional(),
  $web_vitals_INP_event: metricSchema.optional(),
  $web_vitals_INP_value: z.number().optional(),
  $web_vitals_LCP_event: metricSchema.optional(),
  $web_vitals_LCP_value: z.number().optional(),
});
const identifyPropertiesSchema = z.object({
  $anon_distinct_id: z.string().optional(),
});
const exceptionPropertiesSchema = z.object({
  $exception_list: z.array(exceptionSchema).optional(),
  source: z
    .enum([
      "request",
      "trpc",
      "chat",
      "error_boundary",
      "global_error_boundary",
      "browser",
    ])
    .default("browser"),
  code: z
    .enum([
      "request_failed",
      "trpc_failed",
      "chat_failed",
      "render_failed",
      "unhandled_exception",
    ])
    .default("unhandled_exception"),
  digest: z.string().optional(),
});
const sdkEventSchemas = new Map<string, z.ZodObject>([
  ["$pageview", pagePropertiesSchema],
  ["$pageleave", pagePropertiesSchema],
  ["$web_vitals", webVitalsPropertiesSchema],
  ["$identify", identifyPropertiesSchema],
  ["$exception", exceptionPropertiesSchema],
]);

/** Remove credentials, queries and fragments from allowed URL values at every depth. */
function scrubValue(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      // SDK platforms and runtime frames ("web:javascript", "node:internal/...") only look
      // like URLs. Other schemes (data:, javascript:, ...) can carry user text, so drop them.
      if (url.protocol === "web:" || url.protocol === "node:") return value;
      if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
      url.username = "";
      url.password = "";
      url.search = "";
      url.hash = "";
      return url.href;
    } catch {
      // SDKs can also emit root-relative URLs.
      if (value.startsWith("/")) {
        const url = new URL(value, "https://nexus.invalid");
        return url.pathname;
      }
      return value;
    }
  }
  if (Array.isArray(value)) return value.map(scrubValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, scrubValue(item)]),
    );
  }
  return value;
}

/** Keep each valid SDK field even when another SDK field has an unexpected type. */
function parseSdkProperties(
  schema: z.ZodObject,
  properties: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(schema.shape).flatMap(([key, field]) => {
      const result = field.safeParse(properties[key]);
      return result.success && result.data !== undefined ? [[key, result.data]] : [];
    }),
  );
}

/** Fail closed on every event: schema-owned app properties plus explicit SDK analytics fields. */
export function sanitizeProperties(
  event: string,
  properties: Record<string, unknown>,
): Record<string, unknown> {
  const sdk = parseSdkProperties(sdkPropertiesSchema, properties);
  const app = telemetryEventSchema.safeParse({ event, properties });
  const specificSchema = sdkEventSchemas.get(event);
  const input = {
    ...sdk,
    ...(app.success && app.data.properties),
    ...(specificSchema && parseSdkProperties(specificSchema, properties)),
    ...(event === "$exception" && { $process_person_profile: false }),
    // PostHog otherwise derives city, postal code and coordinates from the client IP.
    $geoip_disable: true,
    ...telemetryTags,
  };
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, scrubValue(value)]),
  );
}

/** Both SDK hooks expose person properties in properties and on the event envelope. Drop both. */
export function sanitizeEvent<
  T extends {
    event: string;
    properties?: Record<string, unknown>;
    $set?: Record<string, unknown>;
    $set_once?: Record<string, unknown>;
  },
>(event: T) {
  const { properties, $set, $set_once, ...envelope } = event;
  return {
    ...envelope,
    properties: sanitizeProperties(event.event, properties ?? {}),
    $set: undefined,
    $set_once: undefined,
  };
}
