"use client";

import Link from "next/link";
import { useQueryState } from "nuqs";
import { lazy, type ReactNode, Suspense, useState } from "react";

import { queueChatSeed } from "~/app/_components/chat-seed";
import { PromptBox } from "~/app/_components/prompt-box";
import { firstCreatorName } from "~/app/_components/source-view";
import { api } from "~/trpc/react";

const importChatConversation = () =>
  import("./chat-conversation").then((m) => ({ default: m.ChatConversation }));

let conversationModule: ReturnType<typeof importChatConversation> | undefined;

function loadChatConversation() {
  if (!conversationModule) {
    conversationModule = importChatConversation();
    conversationModule.catch(() => {
      // An intent preload can fail before the conversation renders. Let the next load retry.
      conversationModule = undefined;
    });
  }
  return conversationModule;
}

const newThreadId = () => crypto.randomUUID();

/**
 * The chat SPA. One mounted page holds both the empty "new chat" surface and the live
 * conversation; the active thread lives in `?id=`. Starting or switching a chat is a shallow nuqs
 * flip. A carried `?q=` prompt seeds the composer once.
 */
export function ChatsHarness({
  children,
  loading,
}: {
  children: ReactNode;
  loading: ReactNode;
}) {
  const utils = api.useUtils();
  const [activeId, setActiveId] = useQueryState("id");
  const [seedPrompt, setSeedPrompt] = useQueryState("q");

  // A thread id minted up front so a brand-new chat has a stable id before its first turn persists.
  const [draftThreadId, setDraftThreadId] = useState(newThreadId);
  // The route's error boundary remounts this lazy component on retry.
  const [ChatConversation] = useState(() => lazy(loadChatConversation));

  const messagesQuery = api.chats.messages.useQuery(
    { threadId: activeId ?? "" },
    { enabled: Boolean(activeId) },
  );
  const sourcesQuery = api.imports.sources.useQuery();

  function startChat(text: string) {
    const threadId = draftThreadId;
    loadChatConversation();
    queueChatSeed(threadId, text);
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
    if (seedPrompt !== null) void setSeedPrompt(null);
    setDraftThreadId(newThreadId());
  }

  if (!activeId) {
    const firstCreator = firstCreatorName(sourcesQuery.data ?? []);
    const suggestions = firstCreator
      ? [
          `What are ${firstCreator}'s most important ideas?`,
          `What advice does ${firstCreator} repeat most often?`,
          `Summarize ${firstCreator}'s approach in practical steps.`,
        ]
      : [];

    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-4">
        <div className="w-full max-w-2xl" onInput={loadChatConversation}>
          {children}
          <PromptBox
            autoFocus
            defaultValue={seedPrompt ?? undefined}
            placeholder="Ask a question…"
            onSubmit={startChat}
          />
          {sourcesQuery.data?.length === 0 ? (
            <div className="mt-5 text-center text-sm text-muted-foreground">
              Your library is empty.{" "}
              <Link href="/sources" className="font-medium text-primary hover:underline">
                Add your first source
              </Link>{" "}
              to get grounded answers.
            </div>
          ) : suggestions.length > 0 ? (
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onPointerEnter={loadChatConversation}
                  onFocus={loadChatConversation}
                  onClick={() => startChat(suggestion)}
                  className="rounded-full border bg-card px-3 py-1.5 text-sm text-muted-foreground transition hover:border-primary/30 hover:text-foreground"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <Suspense fallback={loading}>
      <ChatConversation
        key={activeId}
        threadId={activeId}
        initialMessages={messagesQuery.isLoading ? null : messagesQuery.data ?? []}
        loading={loading}
      />
    </Suspense>
  );
}
