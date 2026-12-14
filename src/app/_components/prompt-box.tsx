"use client";

import { type ChatStatus } from "ai";
import { ArrowUp } from "lucide-react";
import { type Ref, useState } from "react";

import { InputGroupAddon } from "~/components/ui/input-group";
import { MAX_CHAT_TEXT_LENGTH } from "~/lib/chat-limits";

import {
  PromptInput,
  PromptInputSubmit,
  PromptInputTextarea,
} from "~/components/ai-elements/prompt-input";

/** Shared AI Elements composer for the empty and active conversation surfaces. */
export function PromptBox({
  ref,
  onSubmit,
  onStop,
  status = "ready",
  placeholder = "Ask a question…",
}: {
  ref?: Ref<HTMLTextAreaElement>;
  onSubmit: (text: string) => void;
  onStop?: () => void;
  status?: ChatStatus;
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const busy = status === "submitted" || status === "streaming";

  return (
    <PromptInput
      className="rounded-xl bg-card shadow-md shadow-foreground/5 [&>[data-slot=input-group]]:rounded-xl"
      onSubmit={({ text: submitted }) => {
        const value = submitted.trim();
        if (!value || busy) return;
        onSubmit(value);
        setText("");
      }}
    >
      <PromptInputTextarea
        aria-label={placeholder}
        autoComplete="off"
        readOnly={busy}
        ref={ref}
        value={text}
        onChange={(event) => setText(event.currentTarget.value)}
        placeholder={placeholder}
        className="min-h-14 px-4 py-4 text-base md:text-base"
        maxLength={MAX_CHAT_TEXT_LENGTH}
      />
      <InputGroupAddon align="inline-end" className="self-end pr-3">
        {busy && onStop ? (
          <PromptInputSubmit
            className="size-10.5 rounded-lg"
            type="button"
            status={status}
            onClick={onStop}
            aria-label="Stop generating"
          />
        ) : (
          <PromptInputSubmit
            className="size-10.5 rounded-lg"
            status="ready"
            disabled={!text.trim()}
            aria-label="Send message"
          >
            <ArrowUp aria-hidden="true" className="size-5" />
          </PromptInputSubmit>
        )}
      </InputGroupAddon>
    </PromptInput>
  );
}
