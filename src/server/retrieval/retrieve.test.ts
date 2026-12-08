import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  transaction: vi.fn(),
  transactionExecute: vi.fn(),
  embedQuery: vi.fn(),
  rerankDocuments: vi.fn(),
}));

vi.mock("~/server/db", () => ({
  db: { execute: mocks.execute, transaction: mocks.transaction },
}));
vi.mock("~/server/ingest/embed", () => ({ embedQuery: mocks.embedQuery }));
vi.mock("~/server/retrieval/rerank", () => ({
  rerankDocuments: mocks.rerankDocuments,
}));

const { retrieve } = await import("~/server/retrieval/retrieve");

describe("retrieval source-library scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.embedQuery.mockResolvedValue([0.1, 0.2]);
    mocks.execute.mockResolvedValue([]);
    mocks.transactionExecute.mockResolvedValue([]);
    mocks.transaction.mockImplementation(
      async (
        callback: (tx: { execute: typeof mocks.transactionExecute }) => Promise<unknown>,
      ) => callback({ execute: mocks.transactionExecute }),
    );
    mocks.rerankDocuments.mockResolvedValue([]);
  });

  it("filters dense and sparse candidates by source membership and creator before ranking", async () => {
    await retrieve("pricing advice", {
      userId: "user-1",
      creatorHandle: "alex",
    });

    const dialect = new PgDialect();
    const queries = [
      ...mocks.execute.mock.calls,
      ...mocks.transactionExecute.mock.calls.slice(1),
    ].map(([query]) => dialect.sqlToQuery(query as SQL));

    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query.sql).toContain('"Nexus_user_source"');
      expect(query.sql).toContain("us.user_id =");
      expect(query.sql).toContain("s.user_id =");
      expect(query.sql).toContain("s.creator_handle =");
      expect(query.params).toContain("user-1");
      expect(query.params).toContain("alex");
      expect(query.params).toContain("alexhormozi");
    }
  });

  it("sets iterative scanning locally before dense search on the same transaction", async () => {
    await retrieve("pricing advice", { userId: "user-1" });

    expect(mocks.transaction).toHaveBeenCalledOnce();
    const queries = mocks.transactionExecute.mock.calls.map(([query]) =>
      new PgDialect().sqlToQuery(query as SQL),
    );
    expect(queries).toHaveLength(2);
    expect(queries[0]?.sql).toContain(
      "set_config('hnsw.iterative_scan', $1, true)",
    );
    expect(queries[0]?.sql).toContain("set_config('hnsw.ef_search', $2, true)");
    expect(queries[0]?.params).toEqual(["strict_order", "100"]);
    expect(queries[1]?.sql).toContain("ORDER BY c.embedding <=>");
    expect(mocks.execute).toHaveBeenCalledOnce();
  });

  it("starts sparse search while the dense transaction is waiting", async () => {
    let releaseSettings = () => {};
    mocks.transactionExecute.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseSettings = () => resolve([]);
        }),
    );

    const retrieval = retrieve("pricing advice", { userId: "user-1" });
    try {
      await vi.waitFor(() => {
        expect(mocks.transactionExecute).toHaveBeenCalledOnce();
      });
      expect(mocks.execute).toHaveBeenCalledOnce();
      const [sparseQuery] = mocks.execute.mock.calls[0] ?? [];
      expect(new PgDialect().sqlToQuery(sparseQuery as SQL).sql).toContain(
        "websearch_to_tsquery",
      );
    } finally {
      releaseSettings();
      await retrieval;
    }
  });
});
