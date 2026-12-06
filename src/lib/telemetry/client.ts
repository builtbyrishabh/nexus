import posthog from "posthog-js";

import {
  allowedProperties,
  type ClientEvent,
  type ProductEventProperties,
} from "~/lib/telemetry/events";

/** Capture one allowlisted browser event. A no-op until PostHog has loaded (or without a key). */
export function track<E extends ClientEvent>(
  event: E,
  properties: ProductEventProperties<E>,
): void {
  if (!posthog.__loaded) return;
  const allowed = allowedProperties(event, properties);
  if (allowed) posthog.capture(event, allowed);
}

/** Report an exception that a boundary caught before PostHog's global autocapture could see it. */
export function captureClientException(error: unknown): void {
  if (posthog.__loaded) posthog.captureException(error);
}
