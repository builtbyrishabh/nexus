// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: { isLoaded: false, userId: undefined as string | null | undefined },
  identify: vi.fn(), reset: vi.fn(),
}));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => mocks.auth }));
vi.mock("~/env", () => ({ env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_test" } }));
vi.mock("~/lib/telemetry/client", () => ({ getPostHog: async () => ({ identify: mocks.identify, reset: mocks.reset }) }));

import { AnalyticsIdentity } from "~/app/_components/analytics-identity";

afterEach(() => vi.clearAllMocks());

it("waits for Clerk, identifies only IDs, and resets before switching users and on sign-out", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  async function render(isLoaded: boolean, userId: string | null) {
    mocks.auth = { isLoaded, userId };
    await act(async () => root.render(createElement(AnalyticsIdentity)));
  }
  try {
    await render(false, "user-1");
    expect(mocks.identify).not.toHaveBeenCalled();
    await render(true, "user-1");
    await render(true, "user-1");
    expect(mocks.identify).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(mocks.reset).not.toHaveBeenCalled();
    await render(true, "user-2");
    expect(mocks.reset).toHaveBeenCalledOnce();
    expect(mocks.reset.mock.invocationCallOrder[0]).toBeLessThan(mocks.identify.mock.invocationCallOrder[1]!);
    expect(mocks.identify).toHaveBeenLastCalledWith("user-2");
    await render(true, null);
    expect(mocks.reset).toHaveBeenCalledTimes(2);
    expect(mocks.identify).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
  }
});
