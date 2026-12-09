import postgres from "postgres";
import { expect, it, vi } from "vitest";

const { connectionString, schemaName } = vi.hoisted(() => ({
  connectionString: process.env.CHAT_TEST_DATABASE_URL,
  schemaName: `chat_test_${crypto.randomUUID().replaceAll("-", "")}`,
}));

vi.mock("server-only", () => ({}));
vi.mock("~/server/mastra", async () => {
  const { Memory } = await import("@mastra/memory");
  const { PostgresStore } = await import("@mastra/pg");
  if (!connectionString) throw new Error("CHAT_TEST_DATABASE_URL is required");
  const storage = new PostgresStore({ id: "chat-postgres-test", connectionString, schemaName });
  return { storage, nexusMemory: new Memory({ storage }) };
});

it.skipIf(!connectionString)("isolates two users' messages that share a client ID", async () => {
  if (!connectionString) throw new Error("CHAT_TEST_DATABASE_URL is required");
  const database = new URL(connectionString);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)) {
    throw new Error("Chat persistence tests require a local test database");
  }
  const sql = postgres(connectionString);
  const { storage, nexusMemory } = await import("~/server/mastra");
  const threads = await import("~/server/chat/threads");
  const owners = ["user-a", "user-b"];
  const threadIds = new Map(owners.map((owner) => [owner, crypto.randomUUID()]));

  async function persist(threadId: string, owner: string, text: string) {
    await nexusMemory.createThread({ threadId, resourceId: owner, title: owner });
    await nexusMemory.saveMessages({
      messages: [{
        id: threads.messageStorageId(owner, threadId, "message-1"),
        threadId,
        resourceId: owner,
        role: "user",
        type: "v2",
        createdAt: new Date(),
        content: { format: 2, parts: [{ type: "text", text }] },
      }],
    });
  }

  try {
    await sql`create schema ${sql(schemaName)}`;
    // Both users send the same client message ID; Mastra upserts by message ID alone.
    for (const owner of owners) await persist(threadIds.get(owner)!, owner, owner);
    // A retry resends the same client ID and replaces its own copy instead of duplicating it.
    await persist(threadIds.get("user-a")!, "user-a", "user-a retried");

    const expected = {
      "user-a": [{ id: "message-1", parts: [{ type: "text", text: "user-a retried" }] }],
      "user-b": [{ id: "message-1", parts: [{ type: "text", text: "user-b" }] }],
    };
    for (const owner of owners) {
      const threadId = threadIds.get(owner)!;
      const loaded = await threads.loadThreadMessages(threadId, owner);
      expect(loaded).toHaveLength(1);
      expect(loaded).toMatchObject(expected[owner as keyof typeof expected]);
      const other = owner === "user-a" ? "user-b" : "user-a";
      await expect(threads.loadThreadMessages(threadId, other)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  } finally {
    await storage.close();
    await sql`drop schema if exists ${sql(schemaName)} cascade`;
    await sql.end();
  }
}, 15_000);
