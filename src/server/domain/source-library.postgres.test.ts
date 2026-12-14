import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { SourceLoader } from "~/server/domain/types";
import { PUBLIC_CREATOR_HANDLE, privateSourceMetadata } from "~/server/domain/source-access";

const { connectionString } = vi.hoisted(() => ({
  connectionString: process.env.CHAT_TEST_DATABASE_URL,
}));

// One pooled connection, so the session's temp tables shadow any real tables for every query.
vi.mock("~/server/db", async () => {
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { default: postgres } = await import("postgres");
  if (!connectionString) throw new Error("CHAT_TEST_DATABASE_URL is required");
  const schema = await import("~/server/db/schema");
  return { db: drizzle(postgres(connectionString, { max: 1, onnotice: () => {} }), { schema }) };
});

vi.mock("server-only", () => ({}));
vi.mock("~/env", () => ({ env: { LIBRARY_VIDEO_LIMIT: 10 } }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => task() }));
const providers = vi.hoisted(() => ({ start: vi.fn(), events: vi.fn(), contextualize: vi.fn(async (_doc: unknown, chunks: string[]) => chunks.map(() => "ctx")), embed: vi.fn(async (texts: string[]) => texts.map(() => [0])) }));
vi.mock("workflow/api", () => ({ start: providers.start }));
vi.mock("~/server/telemetry", () => ({ captureEvent: providers.events }));
vi.mock("~/server/ingest/contextualize", () => ({ contextualizeChunks: providers.contextualize }));
vi.mock("~/server/ingest/embed", () => ({ embedTexts: providers.embed }));

// Disposable temp tables exercise actual identity, membership, quota and item-state SQL.
const fixtureTables = `
  create temp table "Nexus_source" (
    id uuid primary key default gen_random_uuid(), user_id text, kind text not null default 'youtube_video',
    external_id text not null default gen_random_uuid()::text, uploader_id text, content_hash text not null default '', title text not null, url text not null, author text,
    creator_handle text, published_at timestamptz, metadata jsonb default '{}',
    created_at timestamptz not null default now(), updated_at timestamptz,
    unique nulls not distinct (kind, external_id, uploader_id)
  );
  create temp table "Nexus_user_source" (
    user_id text not null, source_id uuid not null references "Nexus_source" on delete cascade,
    created_at timestamptz not null default now(), primary key (user_id, source_id)
  );
  create temp table "Nexus_channel_import" (
    id uuid primary key default gen_random_uuid(), user_id text not null, creator_handle text,
    scope text not null default '@creator', input_mode text not null default 'server',
    status text not null default 'queued', workflow_run_id text, error text,
    started_at timestamptz, finished_at timestamptz, updated_at timestamptz, created_at timestamptz not null default now()
  );
  create temp table "Nexus_channel_import_item" (
    id uuid primary key default gen_random_uuid(), job_id uuid not null references "Nexus_channel_import",
    external_id text not null default gen_random_uuid()::text, position integer not null default 0,
    attempts integer not null default 0, title text, skip_reason text, error text,
    source_id uuid references "Nexus_source" on delete set null, status text not null default 'queued',
    created_at timestamptz not null default now(), updated_at timestamptz
  );
  create temp table "Nexus_chunk" (
    id uuid primary key default gen_random_uuid(), source_id uuid not null references "Nexus_source" on delete cascade,
    chunk_index integer not null, text text not null, context_text text not null, embedding text not null,
    start_sec integer, end_sec integer, token_count integer, metadata jsonb default '{}', created_at timestamptz default now()
  );
  create temp table "Nexus_daily_usage" (
    user_id text not null, day date not null, action text not null, count integer not null,
    primary key (user_id, day, action)
  );
`;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const member = "member";
const sourceIds = {
  noMatch: uuid(1),
  single: uuid(2),
  newestSuccess: uuid(3),
  newerFailure: uuid(4),
  otherAccount: uuid(5),
  otherSource: uuid(6),
  canonical: uuid(7),
  tie: uuid(8),
  removed: uuid(9),
  unlisted: uuid(10),
};
type SourceKey = keyof typeof sourceIds;
const sourceKeys = new Map(Object.entries(sourceIds).map(([key, id]) => [id, key]));

type ImportFixture = {
  id: number;
  source: SourceKey;
  handle: string | null;
  day: number;
  status: "ingested" | "skipped" | "failed";
  userId?: string;
};
// Each import job lists one video; `day` orders the jobs' created_at.
const imports: ImportFixture[] = [
  { id: 101, source: "single", handle: "single", day: 1, status: "ingested" },
  { id: 102, source: "newestSuccess", handle: "older", day: 1, status: "ingested" },
  { id: 103, source: "newestSuccess", handle: "newer", day: 2, status: "skipped" },
  { id: 104, source: "newerFailure", handle: "succeeded", day: 1, status: "skipped" },
  { id: 105, source: "newerFailure", handle: "failed", day: 2, status: "failed" },
  { id: 106, source: "otherAccount", handle: "mine", day: 1, status: "ingested" },
  { id: 107, source: "otherAccount", handle: "theirs", day: 2, status: "ingested", userId: "other" },
  { id: 108, source: "otherSource", handle: "own", day: 1, status: "ingested" },
  { id: 109, source: "unlisted", handle: "elsewhere", day: 9, status: "ingested" },
  { id: 110, source: "canonical", handle: "imported", day: 2, status: "ingested" },
  // Same created_at: the higher job id wins.
  { id: 111, source: "tie", handle: "tie-low", day: 3, status: "ingested" },
  { id: 112, source: "tie", handle: "tie-high", day: 3, status: "skipped" },
  { id: 113, source: "removed", handle: "history", day: 1, status: "ingested" },
];

const otherMember = "other";

describe.skipIf(!connectionString)("source library in Postgres", () => {
  let sql: (typeof import("~/server/db"))["db"]["$client"];
  let library: typeof import("~/server/domain/source-library");

  beforeAll(async () => {
    if (!connectionString) throw new Error("CHAT_TEST_DATABASE_URL is required");
    if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(connectionString).hostname)) {
      throw new Error("Source library tests require a local test database");
    }
    sql = (await import("~/server/db")).db.$client;
    library = await import("~/server/domain/source-library");
    await sql.unsafe(fixtureTables);
    await sql`insert into "Nexus_source" ${sql(
      Object.entries(sourceIds).map(([key, id]) => ({
        id,
        title: key,
        url: `https://youtu.be/${key}`,
        creator_handle: key === "canonical" ? "canonical" : null,
      })),
    )}`;
    // The member belongs to every source except the one only another job touched.
    await sql`insert into "Nexus_user_source" ${sql(
      Object.entries(sourceIds)
        .filter(([key]) => key !== "unlisted")
        .map(([, id]) => ({ user_id: member, source_id: id })),
    )}`;
    await sql`insert into "Nexus_channel_import" ${sql(
      imports.map((job) => ({
        id: uuid(job.id),
        user_id: job.userId ?? member,
        creator_handle: job.handle,
        created_at: new Date(Date.UTC(2026, 0, job.day)).toISOString(),
      })),
    )}`;
    await sql`insert into "Nexus_channel_import_item" ${sql(
      imports.map((job) => ({ job_id: uuid(job.id), source_id: sourceIds[job.source], status: job.status })),
    )}`;
  });

  afterAll(async () => {
    await sql.end();
  });

  async function attributions() {
    const rows = await library.listOwnedSources(member);
    return Object.fromEntries(rows.map((row) => [sourceKeys.get(row.id), row.creatorHandle]));
  }

  it("attributes each library source to the member's latest successful import", async () => {
    expect(await attributions()).toEqual({
      noMatch: null,
      single: "single",
      newestSuccess: "newer",
      newerFailure: "succeeded",
      otherAccount: "mine",
      otherSource: "own",
      canonical: "canonical",
      tie: "tie-high",
      removed: "history",
    });
    expect((await library.loadSourceLibrary(member)).allowedCreators.map((c) => c.handle)).toEqual([
      "canonical", "history", "mine", "newer", "own", "single", "succeeded", "tie-high",
    ]);
  });

  it("removes one membership and keeps history, other members, and the user's other sources", async () => {
    await library.attachSourceToUser(otherMember, sourceIds.removed);
    const memberships = async () =>
      (await sql<{ user_id: string; source_id: string }[]>`
        select user_id, source_id from "Nexus_user_source" order by user_id, source_id
      `).map((row) => `${row.user_id}:${sourceKeys.get(row.source_id)}`);
    const before = await memberships();

    await expect(library.removeOwnedSource(member, sourceIds.removed)).resolves.toBe(true);
    expect(await memberships()).toEqual(before.filter((row) => row !== `${member}:removed`));
    expect(await attributions()).not.toHaveProperty("removed");

    // Re-adding restores the attribution from the kept import history.
    await library.attachSourceToUser(member, sourceIds.removed);
    expect((await attributions()).removed).toBe("history");
  });

  it("loads empty and single-source libraries", async () => {
    const soloSource = uuid(20);
    await sql`insert into "Nexus_source" ${sql({
      id: soloSource, title: "solo", url: "https://youtu.be/solo", author: "Solo Creator", creator_handle: "solo",
    })}`;
    try {
      await library.attachSourceToUser("solo-member", soloSource);
      expect(await library.loadSourceLibrary("empty-member")).toEqual({ hasSources: false, allowedCreators: [] });
      expect(await library.loadSourceLibrary("solo-member")).toEqual({
        hasSources: true,
        allowedCreators: [{ handle: "solo", displayName: "Solo Creator" }],
      });
    } finally {
      await sql`delete from "Nexus_source" where id = ${soloSource}`;
    }
  });

  it("shares the public creator's catalog but keeps its private imports to members", async () => {
    const shared = uuid(30);
    const privateCopy = uuid(31);
    await sql`insert into "Nexus_source" ${sql([
      { id: shared, title: "shared", url: "https://youtu.be/shared", author: "Public Creator", creator_handle: PUBLIC_CREATOR_HANDLE, metadata: "{}" },
      { id: privateCopy, title: "private", url: "https://youtu.be/private", author: "Public Creator", creator_handle: PUBLIC_CREATOR_HANDLE, metadata: JSON.stringify(privateSourceMetadata) },
    ])}`;
    try {
      await library.attachSourceToUser("private-member", privateCopy);
      const visibility = async (userId: string) =>
        Object.fromEntries((await library.listOwnedSources(userId)).map((row) => [row.title, row.isPublic]));

      expect(await visibility("outsider")).toEqual({ shared: true });
      expect(await visibility("private-member")).toEqual({ shared: true, private: false });
      const capacity = await library.libraryVideoCapacity("private-member");
      expect(capacity).toMatchObject({ used: 1, remaining: 9 });
      expect(capacity.skipIds).toHaveLength(2);
      expect(await library.loadSourceLibrary("outsider")).toEqual({
        hasSources: true,
        allowedCreators: [{ handle: PUBLIC_CREATOR_HANDLE, displayName: "Public Creator" }],
      });
    } finally {
      await sql`delete from "Nexus_source" where id in ${sql([shared, privateCopy])}`;
    }
  });
  it("canonical upserts and immutable private uploader identities coexist for the same video", async () => {
    const { ingestSource } = await import("~/server/ingest/pipeline");
    const ref = { kind: "youtube_video" as const, externalId: "5e37ZT3SQbk" };
    let text = "Canonical first";
    const loader: SourceLoader = {
      async *discover() { yield ref; },
      async loadMeta() { return { ...ref, title: text, author: "TED", url: `https://www.youtube.com/watch?v=${ref.externalId}` }; },
      async loadTranscript() { return { provenance: "captions", segments: [{ text, startSec: 1, endSec: 2 }] }; },
    };
    // A web library import saves the canonical row first, private; catalog ingest then publishes it,
    // even with an unchanged transcript.
    const canonical = await ingestSource(ref, loader, { intent: "library-import" });
    expect(await ingestSource(ref, loader, { creatorHandle: PUBLIC_CREATOR_HANDLE })).toMatchObject({ sourceId: canonical.sourceId, status: "skipped" });
    expect(await sql`select creator_handle, metadata->>'visibility' as visibility from "Nexus_source" where id = ${canonical.sourceId}`)
      .toEqual([{ creator_handle: PUBLIC_CREATOR_HANDLE, visibility: null }]);
    expect((await library.loadSourceLibrary("guest_catalog")).allowedCreators).toEqual([{ handle: PUBLIC_CREATOR_HANDLE, displayName: "TED" }]);
    // Untag it so the rest of this suite counts this video as private library content.
    await sql`update "Nexus_source" set creator_handle = null where id = ${canonical.sourceId}`;
    text = "Canonical updated";
    expect((await ingestSource(ref, loader)).sourceId).toBe(canonical.sourceId);
    text = "Uploader A private";
    const a = await ingestSource(ref, loader, { intent: "library-import", browserImport: { uploaderId: "uploader-a" } });
    text = "Uploader B private";
    const b = await ingestSource(ref, loader, { intent: "library-import", browserImport: { uploaderId: "uploader-b" } });
    text = "Must never replace A";
    const repeated = await ingestSource(ref, loader, { intent: "library-import", browserImport: { uploaderId: "uploader-a" } });
    expect(repeated).toMatchObject({ sourceId: a.sourceId, status: "skipped" });
    expect(new Set([canonical.sourceId, a.sourceId, b.sourceId]).size).toBe(3);
    expect(await sql`select uploader_id, title from "Nexus_source" where external_id = ${ref.externalId} order by uploader_id nulls first`).toEqual([
      { uploader_id: null, title: "Canonical updated" }, { uploader_id: "uploader-a", title: "Uploader A private" }, { uploader_id: "uploader-b", title: "Uploader B private" },
    ]);
    expect(await sql`select s.uploader_id, c.text from "Nexus_source" s join "Nexus_chunk" c on c.source_id = s.id where s.external_id = ${ref.externalId} order by s.uploader_id nulls first`).toEqual([
      { uploader_id: null, text: "Canonical updated" }, { uploader_id: "uploader-a", text: "Uploader A private" }, { uploader_id: "uploader-b", text: "Uploader B private" },
    ]);
    expect((await sql`select uploader_id, metadata->>'visibility' as visibility from "Nexus_source" where external_id = ${ref.externalId} order by uploader_id nulls first`).map((row) => row.visibility)).toEqual([null, "private", "private"]);
    await library.attachSourceToUser("uploader-a", a.sourceId);
    expect(await library.libraryVideoCapacity("uploader-a")).toMatchObject({ used: 1, remaining: 9, skipIds: [ref.externalId] });
    // At the limit, owned videos are still admitted for free; a new one is refused.
    await sql`with filled as (insert into "Nexus_source" (title, url) select 'filler', 'https://youtu.be/x' from generate_series(1, 9) returning id)
      insert into "Nexus_user_source" (user_id, source_id) select 'uploader-a', id from filled`;
    await expect(library.admitLibraryVideos("uploader-a", [ref.externalId, ref.externalId])).resolves.toMatchObject({ newIds: [], remaining: 0 });
    await expect(library.admitLibraryVideos("uploader-a", [ref.externalId, "UF8uR6Z6KLc"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(library.admitLibraryVideos("uploader-a")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await sql`delete from "Nexus_user_source" where user_id = 'uploader-a' and source_id <> ${a.sourceId}`;
    await library.removeOwnedSource("uploader-a", a.sourceId);
    expect(await library.libraryVideoCapacity("uploader-a")).toMatchObject({ used: 0, remaining: 10, skipIds: [] });
    expect((await sql`select uploader_id from "Nexus_source" where id = ${a.sourceId}`)[0]?.uploader_id).toBe("uploader-a");
  });

  it("enforces the browser count bound and durably launches only selected owned queued items", async () => {
    const service = await import("~/server/imports/channel-import");
    const { runBrowserItem, completeImport } = await import("~/workflows/channel-import");
    // Shaped like the extension's resolve/discovery: YouTube's own channel URL, as oEmbed and ownerUrls send it.
    const creator = { channelId: "UCAuUUnT6oDeKwE6v1NGQxug", author: "TED", channelUrl: "http://www.youtube.com/@TED" };
    const videoIds = ["5e37ZT3SQbk", "fAo8NndhFTU", "oVWem9yjsLY", "oTupgrHS4GU", "K3XG7ndEq74", "qzcpdqdxeKo", "Wv9wTfGidXQ", "Gswo90kocHU", "SzNTvqvxswM", "UF8uR6Z6KLc", "qsXxckCbci0"];
    await expect(library.admitLibraryVideos("browser-owner", videoIds)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const { jobId } = await service.startBrowserImport("browser-owner", { scope: "@TED", creator, videoIds: videoIds.slice(0, 2) });
    const job = await service.getChannelImport("browser-owner", jobId);
    if (!job) throw new Error("Job missing");
    expect((await sql`select creator_handle from "Nexus_channel_import" where id = ${jobId}`)[0]?.creator_handle).toBe("ted");
    const item = job.items[0]!;
    const capture = { channelId: creator.channelId, author: creator.author, videoId: item.videoId, title: "A browser capture", durationSec: 984, segments: [{ text: "Captions", startSec: 3.96, endSec: 8.52 }] };
    providers.start.mockResolvedValue({ runId: "browser-run" });
    await expect(service.uploadBrowserCapture("other", jobId, item.id, capture)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(service.uploadBrowserCapture("browser-owner", jobId, item.id, { ...capture, videoId: "UF8uR6Z6KLc" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    providers.start.mockRejectedValueOnce(new Error("enqueue unavailable"));
    await expect(service.uploadBrowserCapture("browser-owner", jobId, item.id, capture)).rejects.toThrow("enqueue unavailable");
    expect((await service.getChannelImport("browser-owner", jobId))?.items[0]?.status).toBe("queued");
    await service.uploadBrowserCapture("browser-owner", jobId, item.id, capture);
    expect(providers.start).toHaveBeenLastCalledWith(runBrowserItem, [jobId, item.id, capture]);
    // The accepted run indexes a private copy under the job's creator, as one `ted` creator.
    await runBrowserItem(jobId, item.id, capture);
    expect(await sql`select creator_handle, metadata->>'visibility' as visibility from "Nexus_source" where id = (select source_id from "Nexus_channel_import_item" where id = ${item.id})`)
      .toEqual([{ creator_handle: "ted", visibility: "private" }]);
    expect((await library.loadSourceLibrary("browser-owner")).allowedCreators).toEqual([{ handle: "ted", displayName: "TED" }]);
    expect((await library.loadSourceLibrary(otherMember)).allowedCreators).not.toContainEqual(expect.objectContaining({ handle: "ted" }));
    await sql`update "Nexus_channel_import_item" set status = 'processing' where id = ${item.id}`;
    expect(await service.uploadBrowserCapture("browser-owner", jobId, item.id, capture)).toEqual({ status: "processing" });
    await service.reportBrowserCaptureFailure("browser-owner", jobId, item.id, "blocked");
    expect((await service.getChannelImport("browser-owner", jobId))?.items[0]?.status).toBe("processing");
    expect(providers.start).toHaveBeenCalledTimes(2);
    await sql`update "Nexus_channel_import_item" set status = 'queued' where id = ${item.id}`;
    await completeImport(jobId);
    expect((await service.getChannelImport("browser-owner", jobId))?.status).toBe("processing");
    await service.reportBrowserCaptureFailure("browser-owner", jobId, item.id, "missing-captions");
    await service.retryFailedChannelImport("browser-owner", jobId);
    expect(providers.start).toHaveBeenCalledTimes(2);
    for (const row of job.items) await service.reportBrowserCaptureFailure("browser-owner", jobId, row.id, "blocked");
    expect((await service.getChannelImport("browser-owner", jobId))?.status).toBe("completed");
    const events = providers.events.mock.calls.filter(([, event]) => event.event === "import_finished" && event.properties.import_id === jobId);
    await completeImport(jobId);
    expect(providers.events.mock.calls.filter(([, event]) => event.event === "import_finished" && event.properties.import_id === jobId)).toHaveLength(events.length);
    expect(events).toHaveLength(1);
  });

});
