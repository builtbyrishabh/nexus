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
 * Defense in depth: app URLs hold only opaque IDs today (`?id=`; #68 removed the `?q=` prompt), but
 * a query is where user text would land. Cut the query and hash from every app URL an event holds,
 * at any depth (`$current_url`, `$referrer`, their `$initial_*` and `$session_entry_*` forms, and
 * the page URL inside each Web Vitals metric), keeping origin and path. Events carry thread and turn IDs, so nothing an analysis needs is lost.
 */
export function withoutAppUrlQueries(
  event: CaptureResult,
  origin: string,
): CaptureResult {
  const strip = (value: unknown): unknown => {
    if (typeof value === "string") {
      return value.startsWith(origin) ? value.split(/[?#]/, 1)[0] : value;
    }
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value).map(([key, nested]) => [key, strip(nested)]),
      );
    }
    return value;
  };
  return {
    ...event,
    properties: strip(event.properties) as Properties,
    ...(event.$set && { $set: strip(event.$set) as Properties }),
    ...(event.$set_once && { $set_once: strip(event.$set_once) as Properties }),
  };
}
