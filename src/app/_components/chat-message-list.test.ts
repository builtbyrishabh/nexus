import type { UIMessage } from "ai";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { ChatMessageList } from "~/app/_components/chat-message-list";
import { TooltipProvider } from "~/components/ui/tooltip";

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
      children: createElement(ChatMessageList, { messages, status: "ready" }),
    }),
  );

  expect(html.match(/aria-label="Open source 1"/g)).toHaveLength(2);
  expect(html.match(/title="First video"/g)).toHaveLength(1);
  expect(html.match(/title="Second video"/g)).toHaveLength(1);
  expect(html).not.toContain('aria-label="Open source 2"');
  expect(html).not.toContain("[1]");
});
