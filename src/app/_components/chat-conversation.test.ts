import type { UIMessage } from "ai";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";
import { afterEach, expect, it, vi } from "vitest";

import {
  ChatConversation,
  waitingLabel,
} from "~/app/_components/chat-conversation";
import { TooltipProvider } from "~/components/ui/tooltip";

vi.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({}),
    imports: { sources: { useQuery: () => ({ data: { name: "Creator", videos: [{}, {}] } }) } },
  },
}));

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

  const { html, errors } = await render(ChatConversation, messages);

  expect(errors).toEqual([]);

  expect(html.match(/aria-label="Open source 1"/g)).toHaveLength(2);
  expect(html.match(/title="First video"/g)).toHaveLength(1);
  expect(html.match(/title="Second video"/g)).toHaveLength(1);
  expect(html).not.toContain('aria-label="Open source 2"');
  expect(html.match(/\[1\]/g)).toHaveLength(2);
  expect(html).toContain("Answers from 2 videos");
  expect(html).not.toContain("Thinking…");
});

it("shows one Thinking indicator below an unanswered saved question", async () => {
  const { html, errors } = await render(ChatConversation, [{
    id: "question",
    role: "user",
    parts: [{ type: "text", text: "Unanswered question" }],
  }]);

  expect(errors).toEqual([]);
  expect(html).toMatch(/Unanswered question.*From Creator’s videos.*role="status".*Thinking…/);
  expect(html.match(/Thinking…/g)).toHaveLength(1);
});

it("keeps a waiting label up until the reply's first words arrive", () => {
  const question: UIMessage = {
    id: "question",
    role: "user",
    parts: [{ type: "text", text: "How should I price?" }],
  };
  const reply = (...parts: UIMessage["parts"]): UIMessage[] => [
    question,
    { id: "reply", role: "assistant", parts },
  ];
  const search = {
    type: "tool-searchCreatorCatalog",
    toolCallId: "search",
    input: { query: "pricing" },
  } as const;
  const label = (messages: UIMessage[], status: "submitted" | "streaming") =>
    waitingLabel(messages, status, undefined);

  expect(label([question], "submitted")).toBe("Thinking…");
  // The stream opens with an empty assistant message, then the search runs before any text.
  expect(label(reply(), "submitted")).toBe("Thinking…");
  expect(label(reply({ ...search, state: "input-available" }), "streaming")).toBe(
    "Searching sources…",
  );
  expect(
    label(reply({ ...search, state: "output-available", output: { evidence: [] } }), "streaming"),
  ).toBe("Thinking…");
  expect(label(reply({ type: "text", text: "\n\n" }), "streaming")).toBe("Thinking…");
  expect(label(reply({ type: "text", text: "Charge more." }), "streaming")).toBeNull();
});

const plainAnswer: UIMessage[] = [
  {
    id: "answer",
    role: "assistant",
    parts: [{ type: "text", text: "Practice daily [6][9]." }],
  },
];

/** Re-import the conversation with an answer renderer that fails its first `failures` loads. */
async function conversationWithFlakyRenderer(failures: number) {
  vi.resetModules();
  let attempts = 0;
  vi.doMock("~/app/_components/answer", async (importOriginal) => {
    if (attempts++ < failures) throw new Error("ChunkLoadError");
    return importOriginal();
  });
  return (await import("~/app/_components/chat-conversation")).ChatConversation;
}

afterEach(() => {
  vi.doUnmock("~/app/_components/answer");
});

it("shows citation-stripped text while the answer renderer loads", async () => {
  vi.resetModules();
  const { ChatConversation } = await import("~/app/_components/chat-conversation");
  // The synchronous server render takes the Suspense fallback on a cold load.
  const html = renderToStaticMarkup(
    createElement(TooltipProvider, {
      children: createElement(ChatConversation, {
        threadId: "thread-1",
        initialMessages: plainAnswer,
      }),
    }),
  );

  expect(html).not.toContain("data-streamdown");
  expect(html).not.toMatch(/\[6\]|\[9\]/);
  expect(html).toContain("Practice daily.");
});

it("retries a renderer download that fails once", async () => {
  const { html, errors } = await render(await conversationWithFlakyRenderer(1), plainAnswer);

  expect(errors).toEqual([]);
  expect(html).toContain("data-streamdown");
});

it("keeps answers readable as plain text when the renderer keeps failing", async () => {
  const { html, errors } = await render(await conversationWithFlakyRenderer(2), plainAnswer);

  expect(errors).toEqual([]);
  expect(html).not.toContain("data-streamdown");
  expect(html).toContain("Practice daily.");
});

async function render(
  Conversation: typeof ChatConversation,
  initialMessages: UIMessage[],
) {
  const errors: unknown[] = [];
  // Prerendering waits for the lazily loaded answer renderer; a load error lands in `errors`.
  const { prelude } = await prerenderToNodeStream(
    createElement(TooltipProvider, {
      children: createElement(Conversation, { threadId: "thread-1", initialMessages }),
    }),
    { onError: (error) => void errors.push(error) },
  );
  let html = "";
  for await (const chunk of prelude) html += String(chunk);
  return { html, errors };
}
