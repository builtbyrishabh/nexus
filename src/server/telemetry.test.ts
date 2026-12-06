import type { PostHogOptions } from "posthog-node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: {
    NEXT_PUBLIC_POSTHOG_KEY: "phc_test" as string | undefined,
    NEXT_PUBLIC_POSTHOG_HOST: "https://us.i.posthog.com",
    NEXT_PUBLIC_VERCEL_ENV: "preview",
    NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: "abc123",
  },
  options: undefined as PostHogOptions | undefined,
  capture: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("posthog-node", () => ({
  PostHog: class {
    constructor(_key: string, options: PostHogOptions) {
      mocks.options = options;
    }
    capture = mocks.capture;
    captureException = mocks.captureException;
  },
}));

async function loadTelemetry() {
  vi.resetModules();
  return import("~/server/telemetry");
}

describe("server telemetry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.env.NEXT_PUBLIC_POSTHOG_KEY = "phc_test";
  });

  it("sends only allowlisted properties", async () => {
    const { captureServerEvent } = await loadTelemetry();

    captureServerEvent("user_1", "import_completed", {
      import_id: "import-1",
      indexed: 2,
      failed: 1,
    });

    expect(mocks.capture).toHaveBeenCalledWith({
      distinctId: "user_1",
      event: "import_completed",
      properties: {
        import_id: "import-1",
        indexed: 2,
        failed: 1,
      },
    });
  });

  it("tags and redacts every event in the SDK's before-send hook", async () => {
    await loadTelemetry();

    expect(mocks.options?.beforeSend).toBeTypeOf("function");
    const [beforeSend] = [mocks.options?.beforeSend ?? []].flat();
    expect(
      beforeSend?.({
        event: "$exception",
        properties: { $exception_list: [{ value: "Failed query\nparams: secret" }] },
      }),
    ).toEqual({
      event: "$exception",
      properties: {
        $exception_list: [{ value: "Failed query\nparams: [redacted]" }],
        environment: "preview",
        release: "abc123",
      },
    });
  });

  it("is a no-op without a project key", async () => {
    mocks.env.NEXT_PUBLIC_POSTHOG_KEY = undefined;
    const { captureServerEvent, captureServerException } = await loadTelemetry();

    captureServerEvent("user_1", "import_started", { import_id: "import-1" });
    captureServerException(new Error("boom"), { source: "trpc" });

    expect(mocks.capture).not.toHaveBeenCalled();
    expect(mocks.captureException).not.toHaveBeenCalled();
  });

  it("never throws into the app when the SDK fails", async () => {
    const { captureServerEvent, captureServerException } = await loadTelemetry();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.capture.mockImplementation(() => {
      throw new Error("PostHog unavailable");
    });
    mocks.captureException.mockImplementation(() => {
      throw new Error("PostHog unavailable");
    });

    expect(() =>
      captureServerEvent("user_1", "import_started", { import_id: "import-1" }),
    ).not.toThrow();
    expect(() =>
      captureServerException(new Error("boom"), { source: "trpc" }),
    ).not.toThrow();
    log.mockRestore();
  });
});
