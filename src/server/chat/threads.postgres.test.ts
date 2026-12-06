import postgres from "postgres";
import { expect, it, vi } from "vitest";
import { z } from "zod";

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

it.skipIf(!connectionString)("persists isolated chats with UUIDs readable by the previous release", async () => {
  if (!connectionString) throw new Error("CHAT_TEST_DATABASE_URL is required");
  const database = new URL(connectionString);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(database.hostname)) {
    throw new Error("Chat persistence tests require a local test database");
  }
  const sql = postgres(connectionString);
  const { storage, nexusMemory } = await import("~/server/mastra");
  const threads = await import("~/server/chat/threads");
  const draftId = crypto.randomUUID();
  const legacyId = crypto.randomUUID();
  const owners = ["user-a", "user-b"];

  async function persist(threadId: string, owner: string, messageId: string, text: string) {
    await nexusMemory.createThread({ threadId, resourceId: owner, title: text });
    await nexusMemory.saveMessages({
      messages: [{
        id: messageId,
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
    await Promise.all(owners.map(async (owner) => {
      const threadId = await threads.resolveChatThreadId(draftId, owner);
      await persist(threadId, owner, threads.messageStorageId(owner, threadId, "message-1"), owner);
    }));
    await persist(legacyId, "user-a", "legacy-message", "Legacy chat");

    for (const owner of owners) {
      const listed = await threads.listUserThreads(owner);
      const id = z.string().uuid().parse(listed.find((thread) => thread.title === owner)?.id);
      expect(id).not.toBe(draftId);
      expect(await nexusMemory.getThreadById({ threadId: id })).toMatchObject({ resourceId: owner });
      const { messages } = await nexusMemory.recall({ threadId: id, resourceId: owner });
      expect(messages).toHaveLength(1);
      const expected = [{ id: "message-1", parts: [{ type: "text", text: owner }] }];
      await expect(threads.loadThreadMessages(id, owner)).resolves.toMatchObject(expected);
      await expect(threads.loadThreadMessages(draftId, owner)).resolves.toMatchObject(expected);
      const other = owner === "user-a" ? "user-b" : "user-a";
      await expect(threads.loadThreadMessages(id, other)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }

    await expect(threads.resolveChatThreadId(legacyId, "user-a")).resolves.toBe(legacyId);
    await expect(threads.loadThreadMessages(legacyId, "user-a")).resolves.toMatchObject([
      { id: "legacy-message", parts: [{ type: "text", text: "Legacy chat" }] },
    ]);
    await expect(threads.loadThreadMessages(legacyId, "user-b")).rejects.toMatchObject({ code: "NOT_FOUND" });
  } finally {
    await storage.close();
    await sql`drop schema if exists ${sql(schemaName)} cascade`;
    await sql.end();
  }
}, 15_000);
