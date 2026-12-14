"use client";

import "./chat-schema-config";

import { useChat } from "@ai-sdk/react";
import { Check, Copy, RotateCcw } from "lucide-react";
import {
  type ChatStatus,
  DefaultChatTransport,
  isToolUIPart,
  type UIMessage,
} from "ai";
import {
  type ComponentProps,
  type ComponentType,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";

import type { CitedAnswer as RenderedAnswer } from "~/app/_components/answer";
import {
  CreatorAvatar,
  CreatorDisclaimer,
  type LibraryCreator,
  useLibraryCreator,
} from "~/app/_components/creator";
import { SourcePanelProvider, useSourcePanel } from "~/app/_components/source-panel";
import { countLabel } from "~/app/_components/source-view";
import { captureEvent } from "~/lib/telemetry/client";
import { textOf } from "~/app/_components/message-text";
import { PromptBox } from "~/app/_components/prompt-box";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "~/components/ai-elements/conversation";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
} from "~/components/ai-elements/message";
import { Shimmer } from "~/components/ai-elements/shimmer";
import {
  CHAT_LENGTH_ERROR,
  CHAT_QUOTA_ERROR,
  GUEST_QUOTA_ERROR,
} from "~/lib/chat-limits";
import { stripCitations } from "~/server/domain/citations";
import { api } from "~/trpc/react";

/** Downloads the Markdown answer renderer, the heaviest part of the chat. Safe to call repeatedly. */
export const loadCitedAnswer = () => import("~/app/_components/answer");

// Answers render through Streamdown, so they load in their own chunk instead of with the page.
// React keeps whatever this resolves to for the session, so a transient failure gets one retry;
// after that, answers stay readable as plain text rather than crashing the conversation.
type CitedAnswerProps = ComponentProps<typeof RenderedAnswer>;
const CitedAnswer = lazy<ComponentType<CitedAnswerProps>>(() =>
  loadCitedAnswer().catch(loadCitedAnswer).then(
    (module) => ({ default: module.CitedAnswer }),
    () => ({ default: PlainAnswer }),
  ),
);

function PlainText({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>;
}

/** An answer before Markdown formatting; citation markers are UI metadata, not prose. */
function PlainAnswer({ message }: CitedAnswerProps) {
  return <PlainText text={stripCitations(textOf(message))} />;
}

/**
 * The label shown while a reply has no words yet, or null once it does. The stream opens with
 * the source search's tool calls before any answer text, so an assistant message can exist
 * long before there is anything to read.
 */
export function waitingLabel(
  messages: UIMessage[],
  status: ChatStatus,
  savedTailId: string | undefined,
): "Thinking…" | "Searching sources…" | null {
  const last = messages.at(-1);
  if (last?.role === "user") {
    // A question just sent, or a saved one whose answer is still running elsewhere.
    const pending =
      status === "submitted" || (status === "ready" && last.id === savedTailId);
    return pending ? "Thinking…" : null;
  }
  const replying = status === "submitted" || status === "streaming";
  // Models can stream leading whitespace ("\n\n") before the first word.
  if (last?.role !== "assistant" || !replying || textOf(last).trim()) return null;
  // The agent's only tool is the source search; name it while it runs.
  const searching = last.parts.some(
    (part) =>
      isToolUIPart(part) &&
      (part.state === "input-streaming" || part.state === "input-available"),
  );
  return searching ? "Searching sources…" : "Thinking…";
}

function AssistantLabel({ creator }: { creator: LibraryCreator }) {
  return (
    <div className="flex items-center gap-2.5 text-sm font-semibold wrap-anywhere">
      <CreatorAvatar creator={creator} className="size-6.5 text-2xl" />
      {`From ${creator.name}’s videos`}
    </div>
  );
}

function RetryResponse({ message, onRetry }: { message?: UIMessage; onRetry: () => void }) {
  const { actions } = useSourcePanel();
  return (
    <button
      type="button"
      onClick={() => {
        if (message?.role === "assistant") actions.discard(message.id);
        onRetry();
      }}
      className="mt-2 inline-flex items-center gap-1.5 font-medium text-foreground hover:underline"
    >
      <RotateCcw aria-hidden="true" className="size-3.5" /> Retry response
    </button>
  );
}

/** One live AI SDK conversation, keyed by its persisted Mastra thread. */
export function ChatConversation({
  threadId,
  initialMessages,
  seed,
  onSeedSent,
}: {
  threadId: string;
  initialMessages: UIMessage[];
  seed?: string | null;
  /** Lets the owner drop the seed so a remount of this thread never sends it again. */
  onSeedSent?: () => void;
}) {
  const utils = api.useUtils();
  const { data: creator } = useLibraryCreator();
  const hadHistoryRef = useRef(initialMessages.length > 0);
  const copyTimerRef = useRef<number | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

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

  const sentSeedRef = useRef(false);
  const knownError = error
    ? [GUEST_QUOTA_ERROR, CHAT_QUOTA_ERROR, CHAT_LENGTH_ERROR].find((message) =>
        error.message.includes(message),
      )
    : undefined;
  useEffect(() => {
    if (sentSeedRef.current || !seed || initialMessages.length > 0) return;
    sentSeedRef.current = true;
    onSeedSent?.();
    void sendMessage({ text: seed });
    // The seed belongs to this mounted thread and must be sent once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const lastMessage = messages.at(-1);
  const waiting = error
    ? null
    : waitingLabel(messages, status, initialMessages.at(-1)?.id);

  async function copyAnswer(messageId: string, answer: string) {
    try {
      await navigator.clipboard.writeText(stripCitations(answer));
    } catch {
      return;
    }
    void captureEvent({
      event: "answer_copied",
      properties: { thread_id: threadId, message_id: messageId },
    });
    setCopiedId(messageId);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1_500);
  }

  function retryLastResponse() {
    clearError();
    void regenerate();
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <SourcePanelProvider threadId={threadId}>
        <div className="mx-auto flex min-h-0 min-w-0 max-w-[47.5rem] flex-1 flex-col px-4 md:px-10">
          {creator && (
            <header className="flex items-center gap-3 border-b py-2 md:pt-2.5 md:pb-4">
              <CreatorAvatar creator={creator} className="size-9 text-4xl md:size-10" />
              <div className="min-w-0">
                <h1 className="truncate font-semibold tracking-tight">{creator.name}</h1>
                <p className="text-[0.8125rem] font-medium text-muted-foreground">
                  {`Answers from ${countLabel(creator.videos.length, "video")}`}
                </p>
              </div>
            </header>
          )}
          <Conversation className="min-h-0 min-w-0">
            <ConversationContent className="gap-7 px-0 py-7">
              {messages.map((message) => {
                const answer = textOf(message);
                // A reply without words yet shows as the waiting label below instead.
                if (message.role === "assistant" && !answer.trim()) return null;
                const isCurrentAssistant =
                  message.role === "assistant" && message.id === lastMessage?.id;

                return (
                  <Message
                    key={message.id}
                    from={message.role}
                    className={message.role === "user" ? "max-w-[85%]" : "min-w-0 max-w-full"}
                  >
                    {message.role === "assistant" && creator && (
                      <AssistantLabel creator={creator} />
                    )}
                    <MessageContent
                      className={
                        message.role === "assistant"
                          ? "w-full min-w-0 overflow-visible text-base"
                          : "text-[0.9375rem] font-medium group-[.is-user]:rounded-2xl group-[.is-user]:rounded-br-sm"
                      }
                    >
                      {message.role === "assistant" ? (
                        <Suspense fallback={<PlainAnswer message={message} />}>
                          <CitedAnswer
                            message={message}
                            streaming={status === "streaming" && isCurrentAssistant}
                          />
                        </Suspense>
                      ) : (
                        <PlainText text={answer} />
                      )}
                    </MessageContent>

                    {message.role === "assistant" &&
                      (!isCurrentAssistant || status === "ready") && (
                        <MessageActions>
                          <MessageAction
                            tooltip={copiedId === message.id ? "Copied" : "Copy answer"}
                            onClick={() => void copyAnswer(message.id, answer)}
                          >
                            {copiedId === message.id ? <Check /> : <Copy />}
                          </MessageAction>
                        </MessageActions>
                      )}
                  </Message>
                );
              })}

              {waiting && (
                <Message from="assistant" className="max-w-full">
                  {creator && <AssistantLabel creator={creator} />}
                  <MessageContent>
                    <span role="status">
                      <Shimmer as="span">{waiting}</Shimmer>
                    </span>
                  </MessageContent>
                </Message>
              )}

              {error && (
                <div className="rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm">
                  <p className="font-medium text-destructive">
                    {knownError ?? "Nexus couldn't finish that response."}
                  </p>
                  {!knownError && (
                    <RetryResponse message={lastMessage} onRetry={retryLastResponse} />
                  )}
                </div>
              )}
            </ConversationContent>
            <ConversationScrollButton className="bottom-3 z-10 shadow-sm" />
          </Conversation>

          <div className="shrink-0 pt-3 pb-[env(safe-area-inset-bottom)]">
            <PromptBox
              placeholder="Ask a follow-up…"
              status={status}
              onStop={stop}
              onSubmit={(text) => void sendMessage({ text })}
            />
            {creator && <CreatorDisclaimer name={creator.name} />}
          </div>
        </div>
      </SourcePanelProvider>
    </div>
  );
}
