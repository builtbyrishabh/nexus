import posthog, { type CaptureResult, type Properties } from "posthog-js";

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

/**
 * Our URLs carry prompts: `/chats?q=…`, and Clerk's `/sign-in?redirect_url=…` that wraps it. Cut
 * the query and hash from every app URL an event or person property holds (`$current_url`,
 * `$referrer`, their `$initial_*` and `$session_entry_*` forms), keeping origin and path. Event
 * properties carry thread and turn IDs, so nothing an analysis needs lives in the query.
 */
export function withoutAppUrlQueries(
  event: CaptureResult,
  origin: string,
): CaptureResult {
  const strip = (properties: Properties): Properties =>
    Object.fromEntries(
      Object.entries(properties).map(([key, value]) => [
        key,
        typeof value === "string" && value.startsWith(origin)
          ? value.split(/[?#]/, 1)[0]
          : value,
      ]),
    );
  return {
    ...event,
    properties: strip(event.properties),
    ...(event.$set && { $set: strip(event.$set) }),
    ...(event.$set_once && { $set_once: strip(event.$set_once) }),
  };
}
