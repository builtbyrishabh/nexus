import "server-only";

import { toAISdkMessages } from "@mastra/ai-sdk/ui";
import { TRPCError } from "@trpc/server";
import type { UIMessage } from "ai";

import { nexusMemory } from "~/server/mastra";

const threadPrefix = (userId: string) => `nexus:${userId}:`;

// Mastra upserts threads by ID, so concurrent first turns must use separate storage keys per user.
function threadStorageId(userId: string, threadId: string) {
  return `${threadPrefix(userId)}${threadId}`;
}

// Mastra also upserts messages by ID. Scope client IDs to the owning user's thread.
export function messageStorageId(userId: string, threadId: string, messageId: string) {
  return `${threadStorageId(userId, threadId)}:${messageId}`;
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
  const prefix = threadPrefix(userId);
  return threads.map((thread) => ({
    id: thread.id.startsWith(prefix) ? thread.id.slice(prefix.length) : thread.id,
    title: thread.title?.trim() ? thread.title : "New chat",
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
  }));
}

/** Reject an existing thread owned by another user; a new client-minted thread is allowed. */
async function findOwnedThread(threadId: string, userId: string) {
  const thread =
    (await nexusMemory.getThreadById({
      threadId: threadStorageId(userId, threadId),
    })) ?? (await nexusMemory.getThreadById({ threadId })); // Existing chats used bare UUIDs.
  if (!thread) return null;
  if (thread.resourceId !== userId) {
    throw new TRPCError({ code: "NOT_FOUND" });
  }
  return thread;
}

export async function resolveChatThreadId(threadId: string, userId: string) {
  return (await findOwnedThread(threadId, userId))?.id ?? threadStorageId(userId, threadId);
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

  const prefix = messageStorageId(userId, threadId, "");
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
