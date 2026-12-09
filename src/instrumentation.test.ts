import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock("~/server/telemetry", () => ({
  captureException: mocks.captureException,
}));
import { onRequestError } from "~/instrumentation";

afterEach(() => vi.unstubAllEnvs());

it("awaits immediate request-error delivery without requiring a request scope", async () => {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  let deliver = () => {};
  mocks.captureException.mockReturnValue(
    new Promise<void>((resolve) => {
      deliver = resolve;
    }),
  );
  const error = Object.assign(new Error("private"), { digest: "1234" });
  let finished = false;
  const pending = Promise.resolve(
    onRequestError(
      error,
      {
        path: "/api/chat?private",
        method: "POST",
        headers: { cookie: "private" },
      },
      {
        routerKind: "App Router",
        routePath: "/api/chat",
        routeType: "route",
        renderSource: undefined,
        revalidateReason: undefined,
      },
    ),
  ).then(() => {
    finished = true;
  });
  await vi.waitFor(() => expect(mocks.captureException).toHaveBeenCalled());
  expect(finished).toBe(false);
  expect(mocks.captureException).toHaveBeenCalledWith(error, {
    source: "request",
    code: "request_failed",
    digest: "1234",
  });
  deliver();
  await pending;
  expect(finished).toBe(true);
});
