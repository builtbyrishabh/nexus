import type { UIMessage } from "ai";

/** The assistant/user text of a native AI SDK message. */
export function textOf(message: UIMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}
