import "server-only";

import { PostHog } from "posthog-node";

import { env } from "~/env";
import {
  telemetryEventSchema,
  type TelemetryEvent,
} from "~/lib/telemetry/events";
import { sanitizeEvent } from "~/lib/telemetry/privacy";

const client = env.NEXT_PUBLIC_POSTHOG_KEY
  ? new PostHog(env.NEXT_PUBLIC_POSTHOG_KEY, {
      host: env.NEXT_PUBLIC_POSTHOG_HOST,
      requestTimeout: 2_000,
      fetchRetryCount: 0,
      disableGeoip: true,
      before_send: sanitizeEvent,
    })
  : undefined;

/** Await delivery inside Next's after(), an instrumentation hook, or a durable Workflow step. */
export async function captureEvent(
  userId: string,
  event: TelemetryEvent,
): Promise<void> {
  if (!client) return;
  try {
    const parsed = telemetryEventSchema.safeParse(event);
    if (!parsed.success) return;
    await client.captureImmediate({
      distinctId: userId,
      ...parsed.data,
      properties: { ...parsed.data.properties, $process_person_profile: false },
    });
  } catch {
    // Delivery failures must not escape into application handling or trigger a workflow retry.
  }
}

export async function captureException(
  error: unknown,
  properties: {
    source: "request" | "trpc" | "chat";
    code: "request_failed" | "trpc_failed" | "chat_failed";
    digest?: string;
  },
  userId?: string,
): Promise<void> {
  if (!client) return;
  try {
    await client.captureExceptionImmediate(error, userId, {
      ...properties,
      $process_person_profile: false,
    });
  } catch {
    // Reporting failures must not escape into request or import handling.
  }
}
