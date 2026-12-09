"use client";

import "./chat-schema-config";

import { useChat } from "@ai-sdk/react";
import { RotateCcw } from "lucide-react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from "react";

import { loadChatMessageList } from "~/app/_components/chat-loaders";
import { takeChatSeed } from "~/app/_components/chat-seed";
import { ChatTextMessage } from "~/app/_components/chat-text-message";
import { PromptBox } from "~/app/_components/prompt-box";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "~/components/ai-elements/conversation";
import { Message, MessageContent } from "~/components/ai-elements/message";
import { CHAT_LENGTH_ERROR, CHAT_QUOTA_ERROR } from "~/lib/chat-limits";
import { api } from "~/trpc/react";

/** The chunk and the saved history can load in parallel. */
export function ChatConversation({
  threadId,
  initialMessages,
  loading,
}: {
  threadId: string;
  initialMessages: UIMessage[] | null;
  loading: ReactNode;
}) {
  if (initialMessages === null) return loading;
  return (
    <LiveChatConversation
      threadId={threadId}
      initialMessages={initialMessages}
      loading={loading}
    />
  );
}

/** One live AI SDK conversation, keyed by its persisted Mastra thread. */
function LiveChatConversation({
  threadId,
  initialMessages,
  loading,
}: {
  threadId: string;
  initialMessages: UIMessage[];
  loading: ReactNode;
}) {
  const utils = api.useUtils();
  const hadHistoryRef = useRef(initialMessages.length > 0);
  const [ChatMessageList] = useState(() => lazy(loadChatMessageList));

  const {
    messages,
    sendMessage,
    status,
    stop,
    error,
    regenerate,
    clearError,
  } = useChat<UIMessage>({
    id: threadId,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages, id, body }) => ({
        body: { message: messages.at(-1), threadId: id, ...body },
      }),
    }),
    onFinish: () => {
      void utils.chats.messages.invalidate({ threadId });
      if (!hadHistoryRef.current) {
        hadHistoryRef.current = true;
        void utils.chats.list.invalidate();
      }
    },
  });

  const knownError = error
    ? [CHAT_QUOTA_ERROR, CHAT_LENGTH_ERROR].find((message) =>
        error.message.includes(message),
      )
    : undefined;
  useEffect(() => {
    const seed = takeChatSeed(threadId);
    if (seed && initialMessages.length === 0) void sendMessage({ text: seed });
  }, [initialMessages.length, sendMessage, threadId]);

  const waiting =
    status === "submitted" && messages.at(-1)?.role === "user";
  const hasAnswer = messages.some((message) => message.role === "assistant");
  const textMessages = messages
    .filter((message) => message.role !== "assistant")
    .map((message) => <ChatTextMessage key={message.id} message={message} />);

  function retryLastResponse() {
    clearError();
    void regenerate();
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Conversation className="min-h-0 min-w-0">
        <ConversationContent className="mx-auto w-full max-w-[52rem] gap-7 px-4 py-8 md:px-6">
          {hasAnswer ? (
            <Suspense fallback={initialMessages.length > 0 ? loading : textMessages}>
              <ChatMessageList messages={messages} status={status} />
            </Suspense>
          ) : textMessages}

          {waiting && (
            <Message from="assistant" className="max-w-full">
              <MessageContent className="text-muted-foreground">
                <span className="animate-pulse">Thinking…</span>
              </MessageContent>
            </Message>
          )}

          {error && (
            <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm">
              <p className="font-medium text-destructive">
                {knownError ?? "Nexus couldn't finish that response."}
              </p>
              {!knownError && (
                <button
                  type="button"
                  onClick={retryLastResponse}
                  className="mt-2 inline-flex items-center gap-1.5 font-medium text-foreground hover:underline"
                >
                  <RotateCcw className="size-3.5" /> Retry response
                </button>
              )}
            </div>
          )}
        </ConversationContent>
        <ConversationScrollButton className="bottom-3 z-10 shadow-sm" />
      </Conversation>

      <div className="shrink-0 bg-background/95 px-4 pb-4 pt-2 backdrop-blur md:px-6">
        <div className="mx-auto w-full max-w-[52rem]">
          <PromptBox
            status={status}
            onStop={stop}
            onSubmit={(text) => void sendMessage({ text })}
          />
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Answers are grounded in your sources. Check citations for important details.
          </p>
        </div>
      </div>
    </div>
  );
}
