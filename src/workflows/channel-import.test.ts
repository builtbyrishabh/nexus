vi.mock("server-only", () => ({}));
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FatalError } from "workflow";
import { IMPORT_RETRY_MESSAGE, ImportRefusedError } from "~/server/domain/channel-import";

const mockEnv = vi.hoisted(() => ({ SUPADATA_API_KEY: undefined as string | undefined }));
vi.mock("~/env", () => ({ env: mockEnv }));

const workflow = vi.hoisted(() => {
  const dispose = vi.fn();
  const getConflict = vi.fn();
  return {
    createHook: vi.fn(() => ({
      getConflict,
      [Symbol.dispose]: dispose,
    })),
    dispose,
    getConflict,
  };
});

vi.mock("workflow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("workflow")>()),
  createHook: workflow.createHook,
}));

const persistence = vi.hoisted(() => ({
  findJob: vi.fn(),
  set: vi.fn(),
  values: vi.fn(),
  insertedItems: vi.fn(),
  updatedRows: vi.fn(),
}));
const library = vi.hoisted(() => ({ admit: vi.fn(), reuse: vi.fn() }));
vi.mock("~/server/domain/source-library", () => ({
  admitLibraryVideos: library.admit, reusableLibraryVideo: library.reuse,
  attachSourceToUser: vi.fn(),
}));
const providers = vi.hoisted(() => ({
  discoverChannel: vi.fn(),
  ingestSource: vi.fn(),
}));

vi.mock("~/server/db", () => {
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ for: async () => [] }) }) }),
    insert: () => ({
      values: (rows: unknown) => {
        persistence.values(rows);
        return {
          onConflictDoNothing: () => ({ returning: persistence.insertedItems }),
        };
      },
    }),
    update: () => ({
      set: (patch: unknown) => {
        persistence.set(patch);
        return { where: () => ({ returning: persistence.updatedRows }) };
      },
    }),
  };
  return {
    db: {
      ...tx,
      query: {
        channelImport: { findFirst: persistence.findJob },
        channelImportItem: { findFirst: async () => undefined },
      },
      select: () => ({
        from: () => ({ where: () => ({ orderBy: async () => [] }) }),
      }),
      transaction: async (work: (executor: typeof tx) => unknown) => work(tx),
    },
  };
});
vi.mock("~/server/ingest/youtube-loader", () => ({
  discoverYoutubeChannel: providers.discoverChannel,
  youtubeLoader: {},
}));
vi.mock("~/server/ingest/pipeline", () => ({ ingestSource: providers.ingestSource }));

import { IN_FLIGHT } from "~/server/ingest/channel";
import {
  runChannelImport,
  runBrowserItem,
  settleImportItems,
} from "~/workflows/channel-import";

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `item-${index}`,
    externalId: `video-${index}`,
  }));

describe("channel import orchestration", () => {
  it("leaves an import to the active workflow when the same job is launched twice", async () => {
    workflow.getConflict.mockResolvedValueOnce({ runId: "active-run" });

    await expect(runChannelImport("job-1")).resolves.toBeUndefined();

    expect(workflow.createHook).toHaveBeenCalledWith({
      token: "channel-import:job-1",
    });
    expect(workflow.dispose).toHaveBeenCalledOnce();
  });

  it("keeps at most three videos in flight", async () => {
    let running = 0;
    let peak = 0;

    await settleImportItems(items(8), {
      process: async () => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running--;
      },
      fail: vi.fn(),
    });

    expect(peak).toBe(IN_FLIGHT);
  });

  it("processes one video at a time with Supadata's rate limit", async () => {
    mockEnv.SUPADATA_API_KEY = "test-key";
    let running = 0;
    let peak = 0;
    try {
      await settleImportItems(items(4), {
        process: async () => {
          running++;
          peak = Math.max(peak, running);
          await new Promise((resolve) => setTimeout(resolve, 5));
          running--;
        },
        fail: vi.fn(),
      });
      expect(peak).toBe(1);
    } finally {
      mockEnv.SUPADATA_API_KEY = undefined;
    }
  });

  it("records one failure and continues later batches", async () => {
    const processed: string[] = [];
    const fail = vi.fn();

    await settleImportItems(items(5), {
      process: async (item) => {
        processed.push(item.id);
        // How the Workflow runtime hands a failed step back: a FatalError carrying the raw message.
        if (item.id === "item-1") throw new FatalError('Failed query: select "id" from "Nexus_channel_import"');
      },
      fail,
    });

    expect(processed).toEqual(items(5).map((item) => item.id));
    expect(fail).toHaveBeenCalledWith("item-1", IMPORT_RETRY_MESSAGE);
  });

  it("waits for every started video before surfacing a failure-recording error", async () => {
    let siblingFinished = false;

    const result = settleImportItems(items(2), {
      process: async (item) => {
        if (item.id === "item-0") throw new Error("private video");
        await new Promise((resolve) => setTimeout(resolve, 5));
        siblingFinished = true;
      },
      fail: async () => {
        throw new Error("could not record failure");
      },
    });

    await expect(result).rejects.toThrow("could not record failure");
    expect(siblingFinished).toBe(true);
  });
});

describe("new YouTube import jobs", () => {
  const job = { id: "job-1", userId: "user-1", creatorHandle: null, startedAt: null };

  beforeEach(() => {
    vi.clearAllMocks();
    persistence.updatedRows.mockResolvedValue([]);
    library.admit.mockResolvedValue({ newIds: [], remaining: 10, skipIds: [] });
    library.reuse.mockResolvedValue(undefined);
  });

  it("indexes just the requested video without discovering its channel", async () => {
    const externalId = "5e37ZT3SQbk";
    const ref = { kind: "youtube_video", externalId };
    persistence.findJob.mockResolvedValue({ ...job, scope: `https://youtu.be/${externalId}` });
    persistence.insertedItems.mockResolvedValueOnce([{ id: "item-1", externalId }]);
    persistence.updatedRows.mockResolvedValueOnce([{ jobId: job.id }]);
    providers.ingestSource.mockResolvedValueOnce({
      status: "ingested", ref, title: "TED talk", sourceId: "source-1", chunks: 1,
    });

    await runChannelImport(job.id);

    expect(providers.discoverChannel).not.toHaveBeenCalled();
    expect(persistence.values).toHaveBeenCalledWith([{ jobId: job.id, externalId, position: 0 }]);
    expect(persistence.set).toHaveBeenCalledWith({ status: "processing", creatorHandle: null });
    expect(providers.ingestSource).toHaveBeenCalledExactlyOnceWith(
      ref, expect.any(Object), { intent: "library-import", creatorHandle: undefined },
    );

  });

  it("browser jobs bypass batch discovery/finalization and use a capture-only loader after one claim", async () => {
    // A capture carries no creator URL; the creator comes from the job saved at start.
    const capture = { videoId: "5e37ZT3SQbk", title: "TED", author: "TED", channelId: "UCAuUUnT6oDeKwE6v1NGQxug", durationSec: 984, segments: [{ text: "caption", startSec: 1, endSec: 2 }] };
    persistence.findJob.mockResolvedValue({ ...job, inputMode: "browser", creatorHandle: "ted" });
    await runChannelImport(job.id);
    expect(persistence.set).not.toHaveBeenCalled();
    expect(providers.discoverChannel).not.toHaveBeenCalled();
    persistence.updatedRows.mockResolvedValueOnce([{ jobId: job.id }]);
    providers.ingestSource.mockImplementationOnce(async (_ref, loader) => {
      expect(await loader.loadTranscript()).toEqual({ provenance: "captions", segments: capture.segments });
      expect(await loader.loadMeta()).toMatchObject({ title: "TED", externalId: capture.videoId });
      await expect(loader.discover().next()).rejects.toThrow("cannot discover");
      return { status: "ingested", sourceId: "source-1", title: "TED" };
    });
    await runBrowserItem(job.id, "item-1", capture);
    expect(providers.ingestSource).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ creatorHandle: "ted", browserImport: { uploaderId: job.userId } }));
    expect(providers.discoverChannel).not.toHaveBeenCalled();
    await runBrowserItem(job.id, "item-1", capture);
    expect(providers.ingestSource).toHaveBeenCalledOnce();
    // A database error never reaches Sources: the item keeps one safe retry message.
    persistence.updatedRows.mockRejectedValueOnce(new Error('Failed query: update "Nexus_channel_import_item" set "status" = $1\nparams: processing'));
    await runBrowserItem(job.id, "item-2", capture);
    expect(persistence.set).toHaveBeenCalledWith({ status: "failed", error: IMPORT_RETRY_MESSAGE });
  });

  it("spends the last free slots on new uploads and refuses indexing when the library fills", async () => {
    const [owned, externalId, later] = ["UF8uR6Z6KLc", "5e37ZT3SQbk", "dQw4w9WgXcQ"];
    persistence.findJob.mockResolvedValue({ ...job, inputMode: "server", scope: "@TED" });
    const full = new ImportRefusedError("FORBIDDEN", "Library video limit reached");
    library.admit.mockResolvedValueOnce({ newIds: [], remaining: 1, skipIds: [owned] }).mockRejectedValue(full);
    providers.discoverChannel.mockResolvedValue({ refs: [{ externalId: owned }, { externalId }, { externalId: later }], creatorHandle: "TED" });
    persistence.insertedItems.mockResolvedValueOnce([{ id: "item-1", externalId }]);
    persistence.updatedRows.mockResolvedValueOnce([{ jobId: job.id }]);
    await runChannelImport(job.id);
    // The owned upload is free, so the one remaining slot goes to the newest new upload.
    expect(providers.discoverChannel).toHaveBeenCalledWith("@TED", 3);
    expect(persistence.values).toHaveBeenCalledWith([
      { jobId: job.id, externalId: owned, position: 0 },
      { jobId: job.id, externalId, position: 1 },
    ]);
    expect(providers.ingestSource).not.toHaveBeenCalled();
    expect(persistence.set).toHaveBeenCalledWith({ status: "failed", error: "Library video limit reached" });
  });

  it("fails a malformed saved scope without discovering or indexing anything", async () => {
    persistence.findJob.mockResolvedValue({ ...job, scope: "https://example.com/video" });

    await expect(runChannelImport(job.id)).resolves.toBeUndefined();
    expect(persistence.set).toHaveBeenCalledWith(expect.objectContaining({
      status: "failed", error: "The import has an invalid YouTube source",
    }));
    expect(persistence.values).not.toHaveBeenCalled();
    expect(providers.discoverChannel).not.toHaveBeenCalled();
    expect(providers.ingestSource).not.toHaveBeenCalled();
  });
});
