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
vi.mock("~/server/db", () => {
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: async () => [] }) }) }),
    update: () => ({ set: mocks.set }),
  };
  return { db: { transaction: async (work: (t: typeof tx) => unknown) => {
    const result = await work(tx);
    mocks.committed = true;
    return result;
  } } };
});

import { completeImport } from "~/workflows/channel-import";

it.each([
  ["server", "run-1"],
  ["browser", "browser:import-1"],
] as const)("commits a %s completion before reporting run %s, and SDK failure cannot fail or retry the import", async (inputMode, runId) => {
  mocks.committed = false;
  mocks.set.mockReset().mockReturnValue({ where: () => ({ returning: mocks.returning }) });
  // Each browser upload overwrites workflowRunId, so it must not name the finish event.
  mocks.returning.mockResolvedValue([{ userId: "user-1", inputMode, workflowRunId: "run-of-last-upload" }]);
  mocks.captureImmediate.mockReset().mockImplementation(async () => {
    mocks.committedAtCapture = mocks.committed;
    throw new Error("PostHog offline");
  });
  await expect(completeImport("import-1")).resolves.toBeUndefined();
  expect(mocks.committedAtCapture).toBe(true);
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith({ status: "completed", error: null, finishedAt: expect.any(Date) });
  expect(mocks.captureImmediate).toHaveBeenCalledExactlyOnceWith({
    distinctId: "user-1", event: "import_finished",
    properties: { import_id: "import-1", run_id: runId, outcome: "completed", $process_person_profile: false },
  });
});
