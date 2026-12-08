import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  captureServerException: vi.fn(() => mocks.calls.push("capture")),
  flushTelemetry: vi.fn(async () => {
    mocks.calls.push("flush");
  }),
}));

vi.mock("~/server/telemetry", () => mocks);

const { onRequestError } = await import("~/instrumentation");

type Args = Parameters<typeof onRequestError>;

describe("onRequestError", () => {
  it("sends the exception before returning, since Route Handlers call it outside `after`'s scope", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const error = new Error("boom");

    await onRequestError(
      error,
      {
        path: "/api/chat",
        method: "POST",
        headers: { "x-posthog-distinct-id": "user_1" },
      } as Args[1],
      { routePath: "/api/chat", routeType: "route" } as Args[2],
    );

    expect(mocks.captureServerException).toHaveBeenCalledWith(error, {
      source: "request",
      distinctId: "user_1",
      $session_id: undefined,
      method: "POST",
      route_path: "/api/chat",
      route_type: "route",
    });
    expect(mocks.calls).toEqual(["capture", "flush"]);
  });
});
