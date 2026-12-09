import { z } from "zod";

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
const exceptionPropertiesSchema = z.object({
  // Transport identity is necessary for ingestion; it contains no profile or request data.
  token: z.string().optional(),
  distinct_id: z.string().optional(),
  $session_id: z.string().optional(),
  $window_id: z.string().optional(),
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

/** Sanitize URL values at every depth, including metric payloads and person properties. */
function scrubValue(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      const url = new URL(value);
      // Non-hierarchical URLs (data:, javascript:, etc.) may themselves contain user text.
      if (!url.host) return undefined;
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

/** Exception payloads fail closed; all other event properties receive recursive URL scrubbing. */
export function sanitizeProperties(
  event: string,
  properties: Record<string, unknown>,
): Record<string, unknown> {
  const allowed =
    event === "$exception"
      ? exceptionPropertiesSchema.safeParse(properties)
      : undefined;
  const input = allowed ? (allowed.success ? allowed.data : {}) : properties;
  return Object.fromEntries([
    ...Object.entries(input).map(([key, value]) => [key, scrubValue(value)]),
    ...Object.entries(telemetryTags),
  ]);
}

/** Both SDK hooks also expose person properties on the event envelope. */
export function sanitizeEvent<
  T extends {
    event: string;
    properties?: Record<string, unknown>;
    $set?: Record<string, unknown>;
    $set_once?: Record<string, unknown>;
  },
>(event: T) {
  return {
    ...event,
    properties: {
      ...sanitizeProperties(event.event, event.properties ?? {}),
      ...(event.event === "$exception" && { $process_person_profile: false }),
    },
    $set:
      event.event === "$exception"
        ? undefined
        : event.$set && sanitizeProperties("$set", event.$set),
    $set_once:
      event.event === "$exception"
        ? undefined
        : event.$set_once && sanitizeProperties("$set_once", event.$set_once),
  };
}
