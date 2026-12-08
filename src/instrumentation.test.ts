import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  captureServerException: vi.fn(),
  flushTelemetry: vi.fn(),
}));

vi.mock("~/server/telemetry", () => mocks);

const { onRequestError } = await import("~/instrumentation");

type Args = Parameters<typeof onRequestError>;

describe("onRequestError", () => {
  it("waits for the exception to send, since Route Handlers call it outside `after`'s scope", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    let flushed!: () => void;
    mocks.flushTelemetry.mockReturnValue(new Promise<void>((resolve) => (flushed = resolve)));
    const error = new Error("boom");

    let settled = false;
    const hook = Promise.resolve(
      onRequestError(
      error,
      {
        path: "/api/chat",
        method: "POST",
        headers: { "x-posthog-distinct-id": "user_1" },
      } as Args[1],
      { routePath: "/api/chat", routeType: "route" } as Args[2],
      ),
    ).then(() => (settled = true));

    await vi.waitFor(() => expect(mocks.flushTelemetry).toHaveBeenCalled());
    expect(mocks.captureServerException).toHaveBeenCalledWith(error, {
      source: "request",
      distinctId: "user_1",
      $session_id: undefined,
      method: "POST",
      route_path: "/api/chat",
      route_type: "route",
    });
    expect(settled).toBe(false);

    flushed();
    await hook;
    expect(settled).toBe(true);
  });
});
