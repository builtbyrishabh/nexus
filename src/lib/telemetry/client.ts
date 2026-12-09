import { env } from "~/env";
import type { TelemetryEvent } from "~/lib/telemetry/events";

/** One conditional module import shares the initialized SDK across all browser callers. */
export async function getPostHog() {
  if (!env.NEXT_PUBLIC_POSTHOG_KEY) return undefined;
  return (await import("~/lib/telemetry/browser")).posthog;
}

export async function captureEvent(event: TelemetryEvent): Promise<void> {
  if (!env.NEXT_PUBLIC_POSTHOG_KEY) return;
  try {
    const [{ telemetryEventSchema }, posthog] = await Promise.all([
      import("~/lib/telemetry/events"),
      getPostHog(),
    ]);
    const parsed = telemetryEventSchema.safeParse(event);
    if (parsed.success)
      posthog?.capture(parsed.data.event, parsed.data.properties);
  } catch {
    // Browser interactions must still succeed when analytics is unavailable.
  }
}

export async function captureRenderError(
  error: Error & { digest?: string },
  source: "error_boundary" | "global_error_boundary",
) {
  if (!env.NEXT_PUBLIC_POSTHOG_KEY) return;
  try {
    (await getPostHog())?.captureException(error, {
      source,
      code: "render_failed",
      digest: error.digest,
    });
  } catch {
    // The recovery screen must work even if reporting fails.
  }
}
