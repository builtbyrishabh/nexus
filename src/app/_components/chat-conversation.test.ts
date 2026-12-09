import type { UIMessage } from "ai";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { ChatConversation } from "~/app/_components/chat-conversation";
import { TooltipProvider } from "~/components/ui/tooltip";

vi.mock("~/trpc/react", () => ({ api: { useUtils: () => ({}) } }));

it("renders each answer using only its own completed searches", () => {
  const messages: UIMessage[] = [
    {
      id: "first-answer",
      role: "assistant",
      parts: [
        {
          type: "tool-searchCreatorCatalog",
          toolCallId: "first-search",
          state: "output-available",
          input: { query: "first" },
          output: { evidence: [{
            n: 1,
            citationId: "first-chunk",
            title: "First video",
            text: "First transcript.",
            rawText: "First transcript.",
            author: null,
            url: "https://example.com/first",
          }] },
        },
        { type: "text", text: "First answer [1]." },
      ],
    },
    {
      id: "follow-up-question",
      role: "user",
      parts: [{ type: "text", text: "Follow-up question" }],
    },
    {
      id: "follow-up-answer",
      role: "assistant",
      parts: [
        {
          type: "tool-searchCreatorCatalog",
          toolCallId: "second-search",
          state: "output-available",
          input: { query: "second" },
          output: { evidence: [{
            n: 2,
            citationId: "second-chunk",
            title: "Second video",
            text: "Second transcript.",
            rawText: "Second transcript.",
            author: null,
            url: "https://example.com/second",
          }] },
        },
        { type: "text", text: "Follow-up answer [1][2]." },
      ],
    },
  ];

  const html = renderToStaticMarkup(
    createElement(TooltipProvider, {
      children: createElement(ChatConversation, {
        threadId: "thread-1",
        initialMessages: messages,
      }),
    }),
  );

  expect(html.match(/aria-label="Open source 1"/g)).toHaveLength(2);
  expect(html.match(/title="First video"/g)).toHaveLength(1);
  expect(html.match(/title="Second video"/g)).toHaveLength(1);
  expect(html).not.toContain('aria-label="Open source 2"');
  expect(html).not.toContain("[1]");
});
