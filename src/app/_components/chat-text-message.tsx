import type { UIMessage } from "ai";

import { Message, MessageContent } from "~/components/ai-elements/message";

/** The assistant/user text of a native AI SDK message. */
export function textOf(message: UIMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

export function ChatTextMessage({ message }: { message: UIMessage }) {
  return (
    <Message
      from={message.role}
      className={message.role === "user" ? "max-w-[85%]" : "min-w-0 max-w-full"}
    >
      <MessageContent>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          {textOf(message)}
        </p>
      </MessageContent>
    </Message>
  );
}
