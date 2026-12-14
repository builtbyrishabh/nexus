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
  insertValues: vi.fn(),
  insertReturning: vi.fn(),
  onConflict: vi.fn(),
  deleteChunks: vi.fn(async () => undefined),
  findInsertWinner: vi.fn(),
  contextualize: vi.fn(async (_doc: { title: string }, chunks: string[]) => chunks.map(() => "ctx")),
  embed: vi.fn(async (texts: string[]) => texts.map(() => [0])),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/db", () => {
  const tx = {
    query: { source: { findFirst: mocks.findInsertWinner } },
    insert: () => ({
      values: (values: unknown) => {
        mocks.insertValues(values);
        return {
          onConflictDoNothing: () => ({ returning: mocks.insertReturning }),
          onConflictDoUpdate: (config: unknown) => {
            mocks.onConflict(config);
            return { returning: mocks.insertReturning };
          },
        };
      },
    }),
    delete: () => ({ where: mocks.deleteChunks }),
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
    expect(sqlOf(mocks.where.mock.calls[0]![0])).toMatchObject({
      sql: '("Nexus_source"."id" = $1 and "Nexus_source"."title" = $2 and "Nexus_source"."author" is null)',
      params: ["source-1", ref.externalId],
    });
    expect(mocks.embed).not.toHaveBeenCalled();
  });

  it("guards on the stored author value when it is blank rather than null", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...brokenRow, title: "", author: " " });
    mocks.returning.mockResolvedValueOnce([{ title: "Real title" }]);
    await ingestSource(ref, loader);
    expect(sqlOf(mocks.where.mock.calls[0]![0])).toMatchObject({
      sql: '("Nexus_source"."id" = $1 and "Nexus_source"."title" = $2 and "Nexus_source"."author" = $3)',
      params: ["source-1", "", " "],
    });
  });

  it("after losing a race, adds what the other writer left missing (two partial lookups both land)", async () => {
    loader.loadMeta.mockResolvedValue({ ...ref, url: "u", title: "Real title", author: "Alex Hormozi" });
    mocks.findFirst
      .mockResolvedValueOnce(brokenRow)
      .mockResolvedValueOnce({ ...brokenRow, title: "Their title", author: null });
    mocks.returning.mockResolvedValueOnce([]).mockResolvedValueOnce([{ title: "Their title" }]);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ title: "Their title" });
    expect(mocks.set).toHaveBeenLastCalledWith({ author: "Alex Hormozi" });
    expect(sqlOf(mocks.where.mock.calls[1]![0]).params).toEqual(["source-1", "Their title"]);
  });

  it("stops after a lost race when the other writer already completed the row", async () => {
    mocks.findFirst
      .mockResolvedValueOnce(brokenRow)
      .mockResolvedValueOnce({ ...brokenRow, title: "Concurrent title", author: "Someone" });
    mocks.returning.mockResolvedValueOnce([]);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ title: "Concurrent title" });
    expect(mocks.set).toHaveBeenCalledTimes(1);
  });

  it("returns the stored title when the lookup finds nothing to add", async () => {
    loader.loadMeta.mockResolvedValue({ ...ref, url: "u", title: ref.externalId, author: undefined } as never);
    mocks.findFirst.mockResolvedValueOnce(brokenRow);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ title: ref.externalId });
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
    mocks.insertReturning.mockResolvedValueOnce([{ id: "source-1", title: "Known title" }]);
    await expect(ingestSource(ref, loader)).resolves.toMatchObject({ status: "ingested", title: "Known title" });
    expect(mocks.contextualize.mock.calls[0]![0]).toMatchObject({ title: "Known title" });
    const { set } = mocks.onConflict.mock.calls[0]![0] as { set: { title: SQL; author: SQL } };
    expect(sqlOf(set.title).sql).toBe(
      'case when excluded.title = excluded.external_id then "Nexus_source"."title" else excluded.title end',
    );
    expect(sqlOf(set.author).sql).toBe('coalesce(excluded.author, "Nexus_source"."author")');
  });
});

describe("ingestSource — library imports", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loader.loadMeta.mockResolvedValue(realMeta);
  });

  it("reuses an indexed source without rewriting its content or metadata", async () => {
    mocks.findFirst.mockResolvedValueOnce({ ...brokenRow, title: "Shared title" });

    await expect(ingestSource(ref, loader, { intent: "library-import" })).resolves.toMatchObject({
      status: "skipped",
      reason: "already-indexed",
      sourceId: "source-1",
      title: "Shared title",
    });
    expect(loader.loadTranscript).not.toHaveBeenCalled();
    expect(loader.loadMeta).not.toHaveBeenCalled();
    expect(mocks.set).not.toHaveBeenCalled();
    const identity = mocks.findFirst.mock.calls[0]?.[0] as { where: SQL };
    expect(sqlOf(identity.where).sql).toContain('"uploader_id" is null');
  });

  it("stores newly indexed library content as private even for a shared creator", async () => {
    mocks.findFirst.mockResolvedValueOnce(undefined);
    mocks.insertReturning.mockResolvedValueOnce([{ id: "source-1", title: realMeta.title }]);

    await expect(ingestSource(ref, loader, {
      intent: "library-import",
      creatorHandle: "alexhormozi",
      browserImport: { uploaderId: "user-a" },
    })).resolves.toMatchObject({ status: "ingested", sourceId: "source-1", chunks: 1 });
    expect(mocks.insertValues).toHaveBeenCalledWith(expect.objectContaining({
      externalId: ref.externalId,
      uploaderId: "user-a",
      creatorHandle: "alexhormozi",
      metadata: { provenance: "captions", visibility: "private" },
    }));
  });

  it("reuses the winner of a concurrent insert without touching its chunks", async () => {
    mocks.findFirst.mockResolvedValueOnce(undefined);
    mocks.insertReturning.mockResolvedValueOnce([]);
    mocks.findInsertWinner.mockResolvedValueOnce({ id: "winner", title: "Winning title" });

    await expect(ingestSource(ref, loader, { intent: "library-import" })).resolves.toMatchObject({
      status: "skipped",
      reason: "already-indexed",
      sourceId: "winner",
      title: "Winning title",
    });
    expect(mocks.insertValues).toHaveBeenCalledOnce();
    expect(mocks.onConflict).not.toHaveBeenCalled();
    expect(mocks.deleteChunks).not.toHaveBeenCalled();
  });
});
