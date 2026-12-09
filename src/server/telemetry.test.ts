import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { NEXT_PUBLIC_POSTHOG_KEY: undefined as string | undefined, NEXT_PUBLIC_POSTHOG_HOST: "https://us.i.posthog.com" },
  captureImmediate: vi.fn(), captureExceptionImmediate: vi.fn(), construct: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("posthog-node", () => ({ PostHog: class {
  constructor(...args: unknown[]) { mocks.construct(...args); }
  captureImmediate = mocks.captureImmediate;
  captureExceptionImmediate = mocks.captureExceptionImmediate;
} }));

beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); mocks.env.NEXT_PUBLIC_POSTHOG_KEY = undefined; });

it("does nothing without a key", async () => {
  const { captureEvent, captureException } = await import("~/server/telemetry");
  await captureEvent("user", { event: "import_started", properties: { import_id: "job", run_id: "run" } });
  await captureException(new Error("private"), { source: "request", code: "request_failed" });
  expect(mocks.construct).not.toHaveBeenCalled();
  expect(mocks.captureImmediate).not.toHaveBeenCalled();
  expect(mocks.captureExceptionImmediate).not.toHaveBeenCalled();
});

it("uses immediate delivery with a bounded timeout and no retries; SDK errors never escape", async () => {
  mocks.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
  mocks.captureImmediate.mockRejectedValue(new Error("offline"));
  mocks.captureExceptionImmediate.mockImplementation(() => { throw new Error("offline"); });
  const { captureEvent, captureException } = await import("~/server/telemetry");
  await expect(captureEvent("user", { event: "import_started", properties: { import_id: "job", run_id: "run" } })).resolves.toBeUndefined();
  await expect(captureException(new Error("private"), { source: "trpc", code: "trpc_failed" }, "user")).resolves.toBeUndefined();
  expect(mocks.construct).toHaveBeenCalledExactlyOnceWith("phc_test", expect.objectContaining({ requestTimeout: 2000, fetchRetryCount: 0, before_send: expect.any(Function) }));
  expect(mocks.captureImmediate).toHaveBeenCalledOnce();
  expect(mocks.captureExceptionImmediate).toHaveBeenCalledOnce();
});
