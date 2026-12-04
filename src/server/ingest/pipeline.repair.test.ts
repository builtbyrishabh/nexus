import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Transcript } from "~/server/domain/types";

// ingestSource wiring for skipped rows: placeholder metadata is repaired with loadMeta alone,
// and a concurrent writer wins. The DB, contextualize and embed seams are mocked.
const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  set: vi.fn(),
  returning: vi.fn(),
  contextualize: vi.fn(),
  embed: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/db", () => ({
  db: {
    query: { source: { findFirst: mocks.findFirst } },
    update: () => ({
      set: (patch: unknown) => {
        mocks.set(patch);
        return { where: () => ({ returning: mocks.returning }) };
      },
    }),
  },
}));
vi.mock("~/server/ingest/contextualize", () => ({ contextualizeChunks: mocks.contextualize }));
vi.mock("~/server/ingest/embed", () => ({ embedTexts: mocks.embed }));

const { contentHashOf, ingestSource } = await import("~/server/ingest/pipeline");

const ref = { kind: "youtube_video", externalId: "qsXxckCbci0" } as const;
const transcript: Transcript = { segments: [{ text: "hi" }], provenance: "captions" };
const loader = {
  discover: vi.fn(),
  loadTranscript: vi.fn(async () => transcript),
  loadMeta: vi.fn(async () => ({ ...ref, url: "u", title: "Real title", author: "Alex Hormozi" })),
};
const brokenRow = {
  id: "source-1",
  externalId: ref.externalId,
  title: ref.externalId,
  author: null,
  contentHash: contentHashOf(transcript),
  metadata: { provenance: "captions" },
};

describe("ingestSource — skipped rows repair placeholder metadata", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fills the missing fields without re-embedding and returns the saved title", async () => {
    mocks.findFirst.mockResolvedValueOnce(brokenRow);
    mocks.returning.mockResolvedValueOnce([{ title: "Real title" }]);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ status: "skipped", reason: "unchanged", title: "Real title" });
    expect(mocks.set).toHaveBeenCalledWith({ title: "Real title", author: "Alex Hormozi" });
    expect(mocks.contextualize).not.toHaveBeenCalled();
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it("lets a concurrent writer win and reports the current title", async () => {
    mocks.findFirst.mockResolvedValueOnce(brokenRow).mockResolvedValueOnce({ title: "Concurrent title" });
    mocks.returning.mockResolvedValueOnce([]);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ title: "Concurrent title" });
  });

  it("skips the lookup entirely when the row's metadata is complete", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...brokenRow, title: "Known", author: "Alex Hormozi" });
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ title: "Known" });
    expect(loader.loadMeta).not.toHaveBeenCalled();
  });
});
