import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { PUBLIC_CREATOR_HANDLE, privateSourceMetadata } from "~/server/domain/source-access";

const { connectionString } = vi.hoisted(() => ({
  connectionString: process.env.CHAT_TEST_DATABASE_URL,
}));

// One pooled connection, so the session's temp tables shadow any real tables for every query.
vi.mock("~/server/db", async () => {
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { default: postgres } = await import("postgres");
  if (!connectionString) throw new Error("CHAT_TEST_DATABASE_URL is required");
  return { db: drizzle(postgres(connectionString, { max: 1, onnotice: () => {} })) };
});

// Only the columns the source-library queries touch; dropped when the connection ends.
const fixtureTables = `
  create temp table "Nexus_source" (
    id uuid primary key, user_id text, title text not null, url text not null, author text,
    creator_handle text, published_at timestamptz, metadata jsonb default '{}',
    created_at timestamptz not null default now(), updated_at timestamptz
  );
  create temp table "Nexus_user_source" (
    user_id text not null, source_id uuid not null references "Nexus_source" on delete cascade,
    created_at timestamptz not null default now(), primary key (user_id, source_id)
  );
  create temp table "Nexus_channel_import" (
    id uuid primary key, user_id text not null, creator_handle text, created_at timestamptz not null
  );
  create temp table "Nexus_channel_import_item" (
    job_id uuid not null references "Nexus_channel_import",
    source_id uuid references "Nexus_source" on delete set null, status text not null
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
      expect(await library.loadSourceLibrary("outsider")).toEqual({
        hasSources: true,
        allowedCreators: [{ handle: PUBLIC_CREATOR_HANDLE, displayName: "Public Creator" }],
      });
    } finally {
      await sql`delete from "Nexus_source" where id in ${sql([shared, privateCopy])}`;
    }
  });
});
