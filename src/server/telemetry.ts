import "server-only";

import { after } from "next/server";
import { PostHog } from "posthog-node";

import { env } from "~/env";
import {
  allowedProperties,
  outgoingProperties,
  type ProductEventProperties,
  type ServerEvent,
} from "~/lib/telemetry/events";

/**
 * One PostHog client per server instance, or `null` without a project key. `after` keeps a Vercel
 * invocation alive until queued events flush; outside a request scope it throws, which the SDK
 * swallows before falling back to its own flush interval.
 */
const posthog = env.NEXT_PUBLIC_POSTHOG_KEY
  ? new PostHog(env.NEXT_PUBLIC_POSTHOG_KEY, {
      host: env.NEXT_PUBLIC_POSTHOG_HOST,
      waitUntil: after,
      beforeSend: (event) => ({
        ...event,
        properties: outgoingProperties(event.properties),
      }),
    })
  : null;

/** Where a server exception was caught; each value is one capture site. */
type ExceptionSource = "request" | "trpc" | "chat_stream" | "import";

/** Capture one allowlisted product event for a Clerk user. Telemetry never throws into the app. */
export function captureServerEvent<E extends ServerEvent>(
  distinctId: string,
  event: E,
  properties: ProductEventProperties<E>,
): void {
  if (!posthog) return;
  const allowed = allowedProperties(event, properties);
  if (!allowed) {
    console.warn(`[telemetry] dropped ${event}: properties failed its schema`);
    return;
  }
  try {
    posthog.capture({ distinctId, event, properties: allowed });
  } catch (error) {
    console.error(`[telemetry] failed to capture ${event}`, error);
  }
}

/**
 * Report a server failure to PostHog error tracking. Pass the Clerk user (or the browser's PostHog
 * distinct ID) when known so the exception joins that person's timeline.
 */
export function captureServerException(
  error: unknown,
  {
    distinctId,
    source,
    ...context
  }: {
    distinctId?: string;
    source: ExceptionSource;
  } & Record<string, string | number | undefined>,
): void {
  if (!posthog) return;
  try {
    posthog.captureException(error, {
      distinctId,
      properties: { source, ...context },
    });
  } catch (captureError) {
    console.error("[telemetry] failed to capture an exception", captureError);
  }
}
