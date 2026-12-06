import "server-only";

import { createHash } from "node:crypto";
import { toAISdkMessages } from "@mastra/ai-sdk/ui";
import { TRPCError } from "@trpc/server";
import type { UIMessage } from "ai";

import { nexusMemory } from "~/server/mastra";

// Scope new threads before Mastra's upsert and keep a UUID that older releases can open.
function scopedThreadUuid(userId: string, draftId: string): string {
  const hash = createHash("sha256").update(JSON.stringify([userId, draftId])).digest("hex");
  const variant = ((Number.parseInt(hash.slice(16, 17), 16) & 3) | 8).toString(16);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

// Mastra also upserts messages by ID. Scope client IDs to the owning user's thread.
export function messageStorageId(userId: string, threadId: string, messageId: string) {
  return `nexus:${userId}:${threadId}:${messageId}`;
}

export type ThreadSummary = {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
};

export async function listUserThreads(userId: string): Promise<ThreadSummary[]> {
  const { threads } = await nexusMemory.listThreads({
    filter: { resourceId: userId },
    orderBy: { field: "updatedAt", direction: "DESC" },
    perPage: 100,
  });
  return threads.map((thread) => ({
    id: thread.id,
    title: thread.title?.trim() ? thread.title : "New chat",
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
  }));
}

/** Accept an owned persisted ID or resolve a draft UUID in the caller's namespace. */
async function findOwnedThread(threadId: string, userId: string) {
  const thread =
    (await nexusMemory.getThreadById({ threadId })) ??
    (await nexusMemory.getThreadById({ threadId: scopedThreadUuid(userId, threadId) }));
  if (!thread) return null;
  if (thread.resourceId !== userId) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }
  return thread;
}

/** Reuse an owned thread or derive a storage UUID for the draft's first turn. */
export async function resolveChatThreadId(threadId: string, userId: string): Promise<string> {
  return (await findOwnedThread(threadId, userId))?.id ?? scopedThreadUuid(userId, threadId);
}

/** Load the native persisted message parts used by AI SDK `useChat`. */
export async function loadThreadMessages(
  threadId: string,
  userId: string,
): Promise<UIMessage[]> {
  const thread = await findOwnedThread(threadId, userId);
  if (!thread) return [];

  const { messages } = await nexusMemory.recall({
    threadId: thread.id,
    resourceId: userId,
    perPage: false,
  });

  const prefix = messageStorageId(userId, thread.id, "");
  return toAISdkMessages(messages, { version: "v7" })
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) =>
      message.role === "user" && message.id.startsWith(prefix)
        ? { ...message, id: message.id.slice(prefix.length) }
        : message,
    );
}

export async function renameThread(
  threadId: string,
  userId: string,
  title: string,
) {
  const thread = await findOwnedThread(threadId, userId);
  if (!thread) throw new TRPCError({ code: "NOT_FOUND" });
  await nexusMemory.updateThread({ id: thread.id, title: title.trim() });
}

export async function deleteThread(threadId: string, userId: string) {
  const thread = await findOwnedThread(threadId, userId);
  if (thread) await nexusMemory.deleteThread(thread.id);
}
