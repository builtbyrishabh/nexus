// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: { isLoaded: false, userId: null as string | null },
  distinctId: "device-1",
  userState: "anonymous",
  identify: vi.fn(),
  reset: vi.fn(),
  load: vi.fn(),
}));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => mocks.auth }));
vi.mock("~/env", () => ({ env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_test" } }));
vi.mock("~/lib/telemetry/client", () => ({ getPostHog: () => mocks.load() }));

import { AnalyticsIdentity } from "~/app/_components/analytics-identity";

const sdk = () => ({
  identify: mocks.identify,
  reset: mocks.reset,
  get_distinct_id: () => mocks.distinctId,
  get_property: (key: string) => key === "$user_state" ? mocks.userState : undefined,
});
beforeEach(() => {
  mocks.distinctId = "device-1";
  mocks.userState = "anonymous";
  mocks.auth = { isLoaded: false, userId: null };
  mocks.identify.mockImplementation((id: string) => {
    mocks.distinctId = id;
    mocks.userState = "identified";
  });
  mocks.reset.mockImplementation(() => {
    mocks.distinctId = "device-2";
    mocks.userState = "anonymous";
  });
  mocks.load.mockImplementation(async () => sdk());
});
afterEach(() => vi.clearAllMocks());

it("waits for Clerk, identifies once, resets before switching users and on sign-out", async () => {
  const root = createRoot(document.createElement("div"));
  async function render(isLoaded: boolean, userId: string | null) {
    mocks.auth = { isLoaded, userId };
    await act(async () => root.render(createElement(AnalyticsIdentity)));
  }
  try {
    await render(false, "user-1");
    expect(mocks.load).not.toHaveBeenCalled();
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

it.each([
  { userId: "user-A", resets: 0, identifies: 0 },
  { userId: "user-B", resets: 1, identifies: 1 },
  { userId: null, resets: 1, identifies: 0 },
])("reconciles persisted user A with Clerk $userId on reload", async ({ userId, resets, identifies }) => {
  mocks.distinctId = "user-A";
  mocks.userState = "identified";
  mocks.auth = { isLoaded: true, userId };
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(createElement(AnalyticsIdentity)));
    expect(mocks.reset).toHaveBeenCalledTimes(resets);
    expect(mocks.identify).toHaveBeenCalledTimes(identifies);
    if (identifies) {
      expect(mocks.identify).toHaveBeenCalledWith(userId);
      expect(mocks.reset.mock.invocationCallOrder[0]).toBeLessThan(mocks.identify.mock.invocationCallOrder[0]!);
    }
  } finally {
    await act(async () => root.unmount());
  }
});

it("does not identify a user who signed out while the SDK was still loading", async () => {
  let resolve!: (value: ReturnType<typeof sdk>) => void;
  mocks.load.mockReturnValueOnce(new Promise((done) => (resolve = done)));
  const root = createRoot(document.createElement("div"));
  try {
    mocks.auth = { isLoaded: true, userId: "user-A" };
    await act(async () => root.render(createElement(AnalyticsIdentity)));
    mocks.auth = { isLoaded: true, userId: null };
    await act(async () => root.render(createElement(AnalyticsIdentity)));
    await act(async () => resolve(sdk()));
    expect(mocks.identify).not.toHaveBeenCalled();
    expect(mocks.reset).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});
