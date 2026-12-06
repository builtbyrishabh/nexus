"use client";

import type { ChatStatus, UIMessage } from "ai";
import { Check, Copy } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  CitedAnswer,
  citationRegistry,
  copyableAnswerText,
} from "~/app/_components/answer";
import { ChatTextMessage, textOf } from "~/app/_components/chat-text-message";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
} from "~/components/ai-elements/message";

export function ChatMessageList({
  messages,
  status,
}: {
  messages: UIMessage[];
  status: ChatStatus;
}) {
  const copyTimerRef = useRef<number | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const citations = useMemo(() => citationRegistry(messages), [messages]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  async function copyAnswer(message: UIMessage) {
    try {
      await navigator.clipboard.writeText(copyableAnswerText(textOf(message)));
    } catch {
      return;
    }
    setCopiedId(message.id);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1_500);
  }

  return (
    <>
      {messages.map((message) => {
        if (message.role !== "assistant") {
          return <ChatTextMessage key={message.id} message={message} />;
        }

        const answer = textOf(message);
        const isCurrentAssistant = message.id === messages.at(-1)?.id;

        return (
          <Message key={message.id} from={message.role} className="min-w-0 max-w-full">
            <MessageContent className="w-full min-w-0 overflow-visible text-base">
              <CitedAnswer
                text={answer}
                citations={citations}
                showSources={status !== "streaming" || !isCurrentAssistant}
              />
            </MessageContent>

            {answer && (!isCurrentAssistant || status === "ready") && (
              <MessageActions>
                <MessageAction
                  tooltip={copiedId === message.id ? "Copied" : "Copy answer"}
                  onClick={() => void copyAnswer(message)}
                >
                  {copiedId === message.id ? <Check /> : <Copy />}
                </MessageAction>
              </MessageActions>
            )}
          </Message>
        );
      })}
    </>
  );
}
