import { TRPCError } from "@trpc/server";
import SuperJSON from "superjson";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { db } from "~/server/db";
import { ImportRefusedError } from "~/server/domain/channel-import";

const service = vi.hoisted(() => ({
  get: vi.fn(),
  list: vi.fn(),
  retry: vi.fn(),
  start: vi.fn(),
  browserStart: vi.fn(),
  upload: vi.fn(),
  failure: vi.fn(),
}));
const library = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
  admit: vi.fn(),
}));
const quota = vi.hoisted(() => ({ consume: vi.fn() }));

vi.mock("~/server/imports/channel-import", () => ({
  getChannelImport: service.get,
  listChannelImports: service.list,
  retryFailedChannelImport: service.retry,
  startChannelImport: service.start,
  startBrowserImport: service.browserStart,
  uploadBrowserCapture: service.upload,
  reportBrowserCaptureFailure: service.failure,
}));
vi.mock("~/server/domain/source-library", () => ({
  listOwnedSources: library.list,
  admitLibraryVideos: library.admit,
  removeOwnedSource: library.remove,
}));
vi.mock("~/server/usage-quota", () => ({ consumeDailyQuota: quota.consume }));
// The HTTP route serves just this router, as user-a, with telemetry off.
vi.mock("~/server/api/root", async () => ({ appRouter: (await import("~/server/api/routers/imports")).importsRouter }));
vi.mock("~/server/viewer", () => ({ getViewer: async () => viewer("user-a") }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("server-only", () => ({}));

import { POST } from "~/app/api/trpc/[trpc]/route";
import { importsRouter } from "~/server/api/routers/imports";
import { UNEXPECTED_ERROR_MESSAGE } from "~/server/api/trpc";
const jobId = "00000000-0000-4000-8000-000000000032";
const retryableJob = {
  id: jobId,
  status: "failed",
  summary: { failed: 1 },
  items: [{ status: "failed", videoId: "5e37ZT3SQbk" }],
};
const viewer = (userId: string | null) =>
  userId ? { id: userId, isGuest: userId.startsWith("guest_") } : null;
const caller = (userId: string | null) =>
  importsRouter.createCaller({ db, viewer: viewer(userId), headers: new Headers() });

describe("imports router ownership boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    quota.consume.mockResolvedValue(true);
    library.admit.mockResolvedValue({ newIds: [], remaining: 10 });
  });

  it.each([
    "https://www.youtube.com/@creator/videos",
    "UC0123456789abcdefghijkl",
    "UF8uR6Z6KLc",
    "https://youtu.be/UF8uR6Z6KLc?t=65",
  ])("accepts a supported YouTube scope", async (scope) => {
    service.start.mockResolvedValueOnce({ jobId });
    await expect(caller("user-a").start({ scope })).resolves.toEqual({ jobId });
    expect(service.start).toHaveBeenCalledWith("user-a", scope);
    // A video is admitted by ID (an owned one is free); a channel needs one free slot.
    expect(library.admit).toHaveBeenCalledWith("user-a", scope.includes("UF8uR6Z6KLc") ? ["UF8uR6Z6KLc"] : undefined);
  });

  it.each([
    "https://example.com/@creator",
    "https://youtube.com.example.org/@creator",
    "https://example.org@www.youtube.com/@creator",
    "ftp://www.youtube.com/@creator",
    "https://www.youtube.com/watch?v=invalid",
    "https://www.youtube.com/playlist?list=PLxyz",
    "https://www.youtube.com/shorts/too-short",
    `@${"x".repeat(500)}`,
  ])("rejects invalid scopes before import work", async (scope) => {
    const user = caller("user-a");
    await expect(user.start({ scope })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(service.start).not.toHaveBeenCalled();
    expect(quota.consume).not.toHaveBeenCalled();
  });

  it("loads only the authenticated user's jobs and sources", async () => {
    service.list.mockResolvedValue([]);
    library.list.mockResolvedValue([]);

    await expect(caller("user-a").list()).resolves.toEqual([]);
    await expect(caller("user-a").sources()).resolves.toEqual([]);
    expect(service.list).toHaveBeenCalledWith("user-a");
    expect(library.list).toHaveBeenCalledWith("user-a");
  });

  it("removes a source only through the authenticated owner", async () => {
    library.remove.mockResolvedValue(true);

    await expect(
      caller("user-a").removeSource({
        sourceId: "00000000-0000-4000-8000-000000000031",
      }),
    ).resolves.toEqual({ removed: true });
    expect(library.remove).toHaveBeenCalledWith(
      "user-a",
      "00000000-0000-4000-8000-000000000031",
    );
  });

  it("does not expose whether another user's source exists", async () => {
    library.remove.mockResolvedValue(false);

    await expect(
      caller("user-b").removeSource({
        sourceId: "00000000-0000-4000-8000-000000000031",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("takes ownership from the authenticated context", async () => {
    service.start.mockResolvedValue({ jobId });

    await expect(caller("user-a").start({ scope: " @creator " })).resolves.toEqual({
      jobId,
    });
    expect(service.start).toHaveBeenCalledWith("user-a", "@creator");
  });

  it("rejects import work after the daily quota without starting it", async () => {
    quota.consume.mockResolvedValue(false);

    await expect(caller("user-a").start({ scope: "@creator" })).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
    expect(service.start).not.toHaveBeenCalled();
  });

  it("never exposes a job absent from the caller's owned lookup", async () => {
    service.get.mockResolvedValue(undefined);

    await expect(caller("user-b").byId({ jobId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(service.get).toHaveBeenCalledWith("user-b", jobId);
  });

  it("passes the authenticated owner to retries", async () => {
    service.get.mockResolvedValue(retryableJob);
    service.retry.mockResolvedValue({ jobId });

    await expect(caller("user-a").retryFailures({ jobId })).resolves.toEqual({
      jobId,
    });
    expect(service.retry).toHaveBeenCalledWith("user-a", jobId);
    expect(library.admit).toHaveBeenCalledWith("user-a", ["5e37ZT3SQbk"]);
  });

  it("does not retry after the daily import quota is exhausted", async () => {
    service.get.mockResolvedValue(retryableJob);
    quota.consume.mockResolvedValue(false);

    await expect(caller("user-a").retryFailures({ jobId })).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
    expect(service.retry).not.toHaveBeenCalled();
  });

  it("rejects an unowned or active retry without exposing job details", async () => {
    service.get.mockResolvedValue(undefined);

    await expect(caller("user-b").retryFailures({ jobId })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(quota.consume).not.toHaveBeenCalled();
  });

  it("rejects retries while the owned job is active", async () => {
    service.get.mockResolvedValue({
      ...retryableJob,
      status: "processing",
    });

    await expect(caller("user-a").retryFailures({ jobId })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(quota.consume).not.toHaveBeenCalled();
    expect(service.retry).not.toHaveBeenCalled();
  });

  it("refuses a full library before spending a daily allowance", async () => {
    library.admit.mockRejectedValue(new ImportRefusedError("FORBIDDEN", "Library video limit reached"));
    await expect(caller("user-a").start({ scope: "@creator" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(quota.consume).not.toHaveBeenCalled();
    expect(service.start).not.toHaveBeenCalled();
    service.get.mockResolvedValue(retryableJob);
    await expect(caller("user-a").retryFailures({ jobId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    // A server job whose discovery failed has no items: its retry admits like the channel start.
    service.get.mockResolvedValue({ ...retryableJob, scope: "@creator", summary: { failed: 0 }, items: [] });
    await expect(caller("user-a").retryFailures({ jobId })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(library.admit).toHaveBeenLastCalledWith("user-a", undefined);
    expect(quota.consume).not.toHaveBeenCalled();
    expect(service.retry).not.toHaveBeenCalled();
  });

  it("starts a browser batch with only its new videos, and refuses an all-owned batch before quota", async () => {
    const input = {
      scope: "@TED",
      videoIds: ["5e37ZT3SQbk", "UF8uR6Z6KLc"],
      creator: { channelId: "UCAuUUnT6oDeKwE6v1NGQxug", author: "TED" },
    };
    await expect(caller("user-a").startBrowserImport(input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(quota.consume).not.toHaveBeenCalled();
    expect(service.browserStart).not.toHaveBeenCalled();
    library.admit.mockResolvedValueOnce({ newIds: ["UF8uR6Z6KLc"], remaining: 10 });
    service.browserStart.mockResolvedValueOnce({ jobId });
    await expect(caller("user-a").startBrowserImport(input)).resolves.toEqual({ jobId });
    expect(service.browserStart).toHaveBeenCalledExactlyOnceWith("user-a", { ...input, videoIds: ["UF8uR6Z6KLc"] });
    expect(quota.consume).toHaveBeenCalledOnce();
  });

  it("browser Resume cannot spend relaunch quota, while explicit failed recapture can retry active jobs", async () => {
    service.get.mockResolvedValue({ ...retryableJob, inputMode: "browser", status: "processing", summary: { failed: 0 } });
    await expect(caller("user-a").retryFailures({ jobId })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(quota.consume).not.toHaveBeenCalled();
    service.get.mockResolvedValue({ ...retryableJob, inputMode: "browser", status: "processing" });
    service.retry.mockResolvedValue({ jobId });
    await expect(caller("user-a").retryFailures({ jobId })).resolves.toEqual({ jobId });
    expect(quota.consume).toHaveBeenCalledExactlyOnceWith("user-a", "import");
  });

  it("requires authentication", async () => {
    await expect(caller(null).byId({ jobId })).rejects.toBeInstanceOf(TRPCError);
    expect(service.get).not.toHaveBeenCalled();
  });

  it("shows guests the shared catalog but keeps imports for signed-in users", async () => {
    library.list.mockResolvedValue([]);

    await expect(caller("guest_abc").sources()).resolves.toEqual([]);
    expect(library.list).toHaveBeenCalledWith("guest_abc");
    await expect(caller("guest_abc").start({ scope: "@creator" })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(quota.consume).not.toHaveBeenCalled();
    expect(service.start).not.toHaveBeenCalled();
  });

  const dbFailure = new Error('Failed query: update "import_item" set "status" = $1 where "id" = $2\nparams: failed,item-1');
  it.each([
    { thrown: dbFailure, status: 500, message: UNEXPECTED_ERROR_MESSAGE },
    { thrown: new ImportRefusedError("CONFLICT", "This video is not queued"), status: 409, message: "This video is not queued" },
  ])("sends $status with the message a user may see over HTTP", async ({ thrown, status, message }) => {
    service.failure.mockRejectedValue(thrown);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => log.mockRestore());
    const response = await POST(new Request("http://localhost/api/trpc/captureFailed", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(SuperJSON.serialize({ jobId, itemId: "00000000-0000-4000-8000-000000000033", error: "blocked" })),
    }));

    // tRPC adds the stack (and so the original message) only outside production.
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { json: { message } } });
    // Only the unexpected failure is logged, once, with its original error.
    expect(log.mock.calls).toEqual(status === 500 ? [[expect.any(String), dbFailure]] : []);
  });
});
