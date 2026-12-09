"use client";

// Either lazy chat chunk can evaluate schemas first.
import "./chat-schema-config";

import type { ChatStatus, UIMessage } from "ai";
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CitedAnswer } from "~/app/_components/answer";
import { ChatTextMessage, textOf } from "~/app/_components/chat-text-message";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
} from "~/components/ai-elements/message";
import { stripCitations } from "~/server/domain/citations";

export function ChatMessageList({
  messages,
  status,
}: {
  messages: UIMessage[];
  status: ChatStatus;
}) {
  const copyTimerRef = useRef<number | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  async function copyAnswer(messageId: string, answer: string) {
    try {
      await navigator.clipboard.writeText(stripCitations(answer));
    } catch {
      return;
    }
    setCopiedId(messageId);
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
                message={message}
                showSources={status !== "streaming" || !isCurrentAssistant}
              />
            </MessageContent>

            {answer && (!isCurrentAssistant || status === "ready") && (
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
    </>
  );
}
