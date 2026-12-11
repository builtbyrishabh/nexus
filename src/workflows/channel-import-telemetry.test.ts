import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  captureImmediate: vi.fn(), committed: false, committedAtCapture: undefined as boolean | undefined,
  returning: vi.fn(), set: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("~/env", () => ({ env: { NEXT_PUBLIC_POSTHOG_KEY: "phc_test" } }));
vi.mock("posthog-node", () => ({ PostHog: class { captureImmediate = mocks.captureImmediate; } }));
vi.mock("workflow", async (original) => ({
  ...(await original<typeof import("workflow")>()),
  getWorkflowMetadata: () => ({ workflowRunId: "run-1" }),
}));
vi.mock("~/server/db", () => ({ db: {
  update: () => ({ set: mocks.set }),
} }));

import { completeImport } from "~/workflows/channel-import";

it("commits completion before reporting, and SDK failure cannot fail or retry the import", async () => {
  mocks.set.mockReturnValue({ where: () => ({ returning: mocks.returning }) });
  mocks.returning.mockImplementation(async () => {
    mocks.committed = true;
    return [{ userId: "user-1", workflowRunId: "run-1" }];
  });
  mocks.captureImmediate.mockImplementation(async () => {
    mocks.committedAtCapture = mocks.committed;
    throw new Error("PostHog offline");
  });
  await expect(completeImport("import-1")).resolves.toBeUndefined();
  expect(mocks.committedAtCapture).toBe(true);
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith({ status: "completed", error: null, finishedAt: expect.any(Date) });
  expect(mocks.captureImmediate).toHaveBeenCalledExactlyOnceWith({
    distinctId: "user-1", event: "import_finished",
    properties: { import_id: "import-1", run_id: "run-1", outcome: "completed", $process_person_profile: false },
  });
});
