import type { UIMessage } from "ai";
import { createElement } from "react";
import { prerenderToNodeStream } from "react-dom/static";
import { expect, it, vi } from "vitest";

import { ChatConversation } from "~/app/_components/chat-conversation";
import { TooltipProvider } from "~/components/ui/tooltip";

vi.mock("~/trpc/react", () => ({ api: { useUtils: () => ({}) } }));

it("renders each answer using only its own completed searches", async () => {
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

  const html = await render(ChatConversation, messages);

  expect(html.match(/aria-label="Open source 1"/g)).toHaveLength(2);
  expect(html.match(/title="First video"/g)).toHaveLength(1);
  expect(html.match(/title="Second video"/g)).toHaveLength(1);
  expect(html).not.toContain('aria-label="Open source 2"');
  expect(html).not.toContain("[1]");
});

it("keeps answers readable as plain text when the renderer fails to load", async () => {
  vi.resetModules();
  vi.doMock("~/app/_components/answer", () => {
    throw new Error("ChunkLoadError");
  });
  const { ChatConversation: Conversation } = await import(
    "~/app/_components/chat-conversation"
  );

  const html = await render(Conversation, [
    {
      id: "answer",
      role: "assistant",
      parts: [{ type: "text", text: "Practice daily [1]." }],
    },
  ]);

  expect(html).toContain("Practice daily.");
  vi.doUnmock("~/app/_components/answer");
});

async function render(
  Conversation: typeof ChatConversation,
  initialMessages: UIMessage[],
) {
  // Prerendering waits for the lazily loaded answer renderer.
  const { prelude } = await prerenderToNodeStream(
    createElement(TooltipProvider, {
      children: createElement(Conversation, { threadId: "thread-1", initialMessages }),
    }),
  );
  let html = "";
  for await (const chunk of prelude) html += String(chunk);
  return html;
}
