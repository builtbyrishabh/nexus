"use client";

import { useQueryState } from "nuqs";
import { type ComponentProps, Suspense, useEffect, useState } from "react";

import { ChatConversation, loadCitedAnswer } from "~/app/_components/chat-conversation";
import { ChatLanding } from "~/app/_components/chat-landing";
import { api } from "~/trpc/react";

const newThreadId = () => crypto.randomUUID();

/**
 * The chat SPA. One mounted page holds both the empty "new chat" surface and the live
 * conversation; the active thread lives in `?id=`. Starting or switching a chat is a shallow nuqs
 * flip (no route change, no RSC round-trip, no remount of this page) — instant.
 */
function ChatsHarness() {
  const utils = api.useUtils();
  const [activeId, setActiveId] = useQueryState("id");

  // A thread id minted up front so a brand-new chat has a stable id before its first turn persists.
  const [draftThreadId, setDraftThreadId] = useState(newThreadId);
  const [committedSeed, setCommittedSeed] = useState<{
    threadId: string;
    text: string;
  } | null>(null);

  // Fetch the answer renderer alongside the thread's history, not after it.
  useEffect(() => {
    if (activeId) void loadCitedAnswer().catch(() => undefined);
  }, [activeId]);

  function startChat(text: string) {
    const threadId = draftThreadId;
    // Set the seed synchronously, before the `?id=` flip, so the conversation renders with it on
    // the first frame — no gap.
    setCommittedSeed({ threadId, text });
    const now = new Date();
    utils.chats.list.setData(undefined, (prev) => [
      {
        id: threadId,
        title: text.length > 60 ? `${text.slice(0, 60).trimEnd()}…` : text,
        createdAt: now,
        updatedAt: now,
      },
      ...(prev ?? []),
    ]);

    void setActiveId(threadId); // shallow by default — page stays mounted
    setDraftThreadId(newThreadId());
  }

  if (!activeId) return <ChatLanding onStart={startChat} />;

  const seedForActive =
    committedSeed?.threadId === activeId ? committedSeed.text : null;

  return (
    <ThreadConversation
      key={activeId}
      threadId={activeId}
      seed={seedForActive}
      onSeedSent={() => setCommittedSeed(null)}
    />
  );
}

function ThreadConversation({
  threadId,
  seed,
  onSeedSent,
}: Pick<ComponentProps<typeof ChatConversation>, "threadId" | "seed" | "onSeedSent">) {
  const messagesQuery = api.chats.messages.useQuery(
    { threadId },
    { enabled: !seed, staleTime: 0, retry: false, trpc: { abortOnUnmount: true } },
  );
  const [initialMessages, setInitialMessages] =
    useState<ComponentProps<typeof ChatConversation>["initialMessages"]>();
  const history = initialMessages ?? messagesQuery.data ?? [];

  // useChat reads history only on mount. Wait once per visit, even for a cached thread.
  // A failed or paused fetch can use the cached history, and later refetches keep the chat mounted.
  if (!initialMessages) {
    if (messagesQuery.isFetching) return <ChatSkeleton />;
    setInitialMessages(history);
  }

  return (
    <ChatConversation
      threadId={threadId}
      initialMessages={history}
      seed={seed}
      onSeedSent={onSeedSent}
    />
  );
}

function ChatSkeleton() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-8">
      <div className="h-10 w-2/3 animate-pulse self-end rounded-2xl bg-muted" />
      <div className="h-24 w-4/5 animate-pulse rounded-2xl bg-muted" />
    </div>
  );
}

export default function ChatsPage() {
  return (
    <Suspense fallback={<ChatSkeleton />}>
      <ChatsHarness />
    </Suspense>
  );
}
