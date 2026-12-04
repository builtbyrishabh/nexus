import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Transcript } from "~/server/domain/types";

// ingestSource wiring for metadata: skipped rows repair placeholders with loadMeta alone, a
// concurrent writer wins, and a lookup outage never displaces a known title. The DB,
// contextualize and embed seams are mocked; the update predicate is rendered to real SQL.
const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  returning: vi.fn(),
  upsertReturning: vi.fn(),
  contextualize: vi.fn(async (_doc: { title: string }, chunks: string[]) => chunks.map(() => "ctx")),
  embed: vi.fn(async (texts: string[]) => texts.map(() => [0])),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/db", () => {
  const tx = {
    insert: () => ({
      values: () => ({ onConflictDoUpdate: () => ({ returning: mocks.upsertReturning }), then: undefined }),
    }),
    delete: () => ({ where: async () => undefined }),
  };
  return {
    db: {
      query: { source: { findFirst: mocks.findFirst } },
      update: () => ({
        set: (patch: unknown) => {
          mocks.set(patch);
          return { where: (predicate: SQL) => (mocks.where(predicate), { returning: mocks.returning }) };
        },
      }),
      transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});
vi.mock("~/server/ingest/contextualize", () => ({ contextualizeChunks: mocks.contextualize }));
vi.mock("~/server/ingest/embed", () => ({ embedTexts: mocks.embed }));

const { contentHashOf, ingestSource } = await import("~/server/ingest/pipeline");

const ref = { kind: "youtube_video", externalId: "qsXxckCbci0" } as const;
const transcript: Transcript = { segments: [{ text: "hi" }], provenance: "captions" };
const realMeta = { ...ref, url: "u", title: "Real title", author: "Alex Hormozi" };
const loader = {
  discover: vi.fn(),
  loadTranscript: vi.fn(async () => transcript),
  loadMeta: vi.fn(async () => realMeta),
};
const brokenRow = {
  id: "source-1",
  externalId: ref.externalId,
  title: ref.externalId,
  author: null as string | null,
  contentHash: contentHashOf(transcript),
  metadata: { provenance: "captions" },
};
const sqlOf = (predicate: SQL) => new PgDialect().sqlToQuery(predicate);

describe("ingestSource — skipped rows repair placeholder metadata", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loader.loadMeta.mockResolvedValue(realMeta);
  });

  it("fills missing fields without re-embedding, guarded on both stored values", async () => {
    mocks.findFirst.mockResolvedValueOnce(brokenRow);
    mocks.returning.mockResolvedValueOnce([{ title: "Real title" }]);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ status: "skipped", reason: "unchanged", title: "Real title" });
    expect(mocks.set).toHaveBeenCalledWith({ title: "Real title", author: "Alex Hormozi" });
    const { sql, params } = sqlOf(mocks.where.mock.calls[0]![0]);
    expect(sql).toMatch(/"title" = \$\d/);
    expect(sql).toMatch(/"author" is null/);
    expect(params).toEqual(expect.arrayContaining(["source-1", ref.externalId]));
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it("guards on the stored author value when it is blank rather than null", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...brokenRow, title: "", author: " " });
    mocks.returning.mockResolvedValueOnce([{ title: "Real title" }]);
    await ingestSource(ref, loader);
    const { sql, params } = sqlOf(mocks.where.mock.calls[0]![0]);
    expect(sql).toMatch(/"author" = \$\d/);
    expect(params).toEqual(expect.arrayContaining(["", " "]));
  });

  it("re-reads the title when the guarded write loses a race", async () => {
    mocks.findFirst.mockResolvedValueOnce(brokenRow).mockResolvedValueOnce({ title: "Concurrent title" });
    mocks.returning.mockResolvedValueOnce([]);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ title: "Concurrent title" });
  });

  it("re-reads the title when the lookup finds nothing but another import fixed it", async () => {
    loader.loadMeta.mockResolvedValue({ ...ref, url: "u", title: ref.externalId, author: undefined } as never);
    mocks.findFirst.mockResolvedValueOnce(brokenRow).mockResolvedValueOnce({ title: "Fixed elsewhere" });
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ title: "Fixed elsewhere" });
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it("skips the lookup entirely when the row's metadata is complete", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...brokenRow, title: "Known", author: "Alex Hormozi" });
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ title: "Known" });
    expect(loader.loadMeta).not.toHaveBeenCalled();
  });
});

describe("ingestSource — a lookup outage during a transcript change", () => {
  beforeEach(() => vi.clearAllMocks());

  it("contextualizes with the known title and returns the title the upsert kept", async () => {
    loader.loadMeta.mockResolvedValue({ ...ref, url: "u", title: ref.externalId, author: undefined } as never);
    mocks.findFirst.mockResolvedValueOnce({ ...brokenRow, title: "Known title", author: "Alex Hormozi", contentHash: "old" });
    mocks.upsertReturning.mockResolvedValueOnce([{ id: "source-1", title: "Known title" }]);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ status: "ingested", title: "Known title" });
    expect(mocks.contextualize.mock.calls[0]![0]).toMatchObject({ title: "Known title" });
  });
});
