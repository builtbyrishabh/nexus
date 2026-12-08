import type { Instrumentation } from "next";

/**
 * Next reports every uncaught Server Component, Route Handler, and Server Action error here. The
 * browser's tracing headers carry its PostHog IDs, which link the error to the person and session.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { captureServerException, flushTelemetry } = await import(
    "~/server/telemetry"
  );
  const header = (name: string) => {
    const value = request.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };

  captureServerException(error, {
    source: "request",
    distinctId: header("x-posthog-distinct-id"),
    $session_id: header("x-posthog-session-id"),
    method: request.method,
    route_path: context.routePath,
    route_type: context.routeType,
  });
  // Route Handlers await this hook outside their request scope, so `after` can't keep the function
  // alive. Page renders run inside it, and drop this promise.
  await flushTelemetry();
};
