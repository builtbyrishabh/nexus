import { handleChatStream } from "@mastra/ai-sdk";
import { toAISdkMessages } from "@mastra/ai-sdk/ui";
import { Mastra } from "@mastra/core";
import { Agent } from "@mastra/core/agent";
import { InMemoryStore } from "@mastra/core/storage";
import { Memory } from "@mastra/memory";
import { readUIMessageStream } from "ai";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { citationRegistry, textOf } from "~/app/_components/answer";
import {
  createNexusRequestContext,
  nexusRequestContextSchema,
} from "~/server/domain/source-library";
import type { Evidence } from "~/server/domain/types";
import { catalogInputProcessors } from "~/server/mastra/citation-processors";

const mocks = vi.hoisted(() => ({ retrieve: vi.fn() }));

vi.mock("~/server/retrieval/retrieve", () => ({ retrieve: mocks.retrieve }));

const { searchCreatorCatalog } = await import("~/server/mastra/search-tool");

const evidence: Evidence[] = [
  {
    chunkId: "chunk-1",
    sourceId: "source-1",
    text: "Expanded transcript context.",
    excerpt: "The transcript text.",
    context: "Creator Name explains the idea.",
    score: 0.9,
    locator: { startSec: 65, endSec: 90 },
    source: {
      title: "Example video",
      url: "https://youtu.be/abc",
      author: "Creator Name",
    },
  },
  {
    chunkId: "chunk-2",
    sourceId: "source-2",
    text: "A book passage.",
    excerpt: "A book passage.",
    score: 0.8,
    source: {
      title: "Example book",
      url: "https://example.com/book",
      author: null,
    },
  },
];

function executionContext(
  allowedCreators = [{ handle: "creator", displayName: "Creator Name" }],
  hasSources = true,
) {
  const requestContext = createNexusRequestContext("user-1", { hasSources, allowedCreators });
  return { requestContext } as Parameters<NonNullable<typeof searchCreatorCatalog.execute>>[1];
}

describe("searchCreatorCatalog", () => {
  it("rejects queries longer than 500 characters", () => {
    const schema = searchCreatorCatalog.inputSchema as unknown as z.ZodTypeAny;

    expect(schema.safeParse({ query: "x".repeat(501) }).success).toBe(false);
  });

  it("searches the user's full library when no creator is requested", async () => {
    mocks.retrieve.mockResolvedValue(evidence);
    const execute = searchCreatorCatalog.execute;
    if (!execute) throw new Error("search tool has no executor");

    const result = await execute({ query: "pricing advice" }, executionContext());

    expect(mocks.retrieve).toHaveBeenCalledWith("pricing advice", {
      userId: "user-1",
      topK: 5,
    });
    expect(result).toEqual({
      evidence: [
        {
          n: 1,
          citationId: "chunk-1",
          text: "Context: Creator Name explains the idea.\nExpanded transcript context.",
          rawText: "The transcript text.",
          context: "Creator Name explains the idea.",
          title: "Example video",
          author: "Creator Name",
          url: "https://youtu.be/abc?t=65",
          startSec: 65,
          timestamp: "1:05",
        },
        {
          n: 2,
          citationId: "chunk-2",
          text: "A book passage.",
          rawText: "A book passage.",
          title: "Example book",
          author: null,
          url: "https://example.com/book",
        },
      ],
    });
  });

  it("narrows an allowed creator without broadening source ownership", async () => {
    mocks.retrieve.mockResolvedValue([]);
    const execute = searchCreatorCatalog.execute;
    if (!execute) throw new Error("search tool has no executor");

    await execute(
      { query: "pricing advice", creatorHandle: "creator" },
      executionContext(),
    );

    expect(mocks.retrieve).toHaveBeenCalledWith("pricing advice", {
      userId: "user-1",
      creatorHandle: "creator",
      topK: 5,
    });
  });

  it("rejects a creator outside the user's library without searching", async () => {
    const execute = searchCreatorCatalog.execute;
    if (!execute) throw new Error("search tool has no executor");

    const result = await execute(
      { query: "pricing advice", creatorHandle: "someone-else" },
      executionContext(),
    );

    expect(mocks.retrieve).not.toHaveBeenCalled();
    expect(result).toEqual({
      evidence: [],
      message: "The creator 'someone-else' is not in your source library.",
    });
  });

  it("does not broaden an empty library into a global search", async () => {
    const execute = searchCreatorCatalog.execute;
    if (!execute) throw new Error("search tool has no executor");

    const result = await execute(
      { query: "pricing advice" },
      executionContext([], false),
    );

    expect(mocks.retrieve).not.toHaveBeenCalled();
    expect(result).toEqual({
      evidence: [],
      message: "Your source library is empty. Add a creator before searching it.",
    });
    expect(searchCreatorCatalog.toModelOutput?.({
      evidence: [],
      message: "Your source library is empty. Add a creator before searching it.",
    })).toEqual({
      type: "text",
      value: "Your source library is empty. Add a creator before searching it.",
    });
  });

  it("searches untagged member sources when no creator is requested", async () => {
    mocks.retrieve.mockResolvedValue([]);
    const execute = searchCreatorCatalog.execute;
    if (!execute) throw new Error("search tool has no executor");

    const result = await execute(
      { query: "pricing advice" },
      executionContext([], true),
    );

    expect(mocks.retrieve).toHaveBeenCalledWith("pricing advice", {
      userId: "user-1",
      topK: 5,
    });
    expect(result).toEqual({ evidence: [] });
  });
});

type ModelStream = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"];
type ModelChunk = ModelStream extends ReadableStream<infer Chunk> ? Chunk : never;

/** Simulate one real provider step with optional text and parallel search calls. */
function modelStep({ text, searches = [] }: { text?: string; searches?: string[] }) {
  const chunks: ModelChunk[] = [{ type: "stream-start", warnings: [] }];
  if (text) {
    chunks.push(
      { type: "text-start", id: "text" },
      { type: "text-delta", id: "text", delta: text },
      { type: "text-end", id: "text" },
    );
  }
  for (const query of searches) {
    chunks.push({
      type: "tool-call",
      toolCallId: query,
      toolName: "searchCreatorCatalog",
      input: JSON.stringify({ query }),
    });
  }
  chunks.push({
    type: "finish",
    finishReason: { unified: searches.length ? "tool-calls" : "stop", raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
  });
  return { stream: simulateReadableStream({ chunks, chunkDelayInMs: null }) };
}

it("streams numbered evidence across parallel and sequential searches and filters recalled citations", async () => {
  let releaseLeft = () => {};
  const rightStarted = new Promise<void>((resolve) => {
    releaseLeft = resolve;
  });
  mocks.retrieve.mockImplementation(async (query: string) => {
    if (query === "left") await rightStarted;
    if (query === "right") releaseLeft();
    return query === "historical"
      ? evidence.map((item) => ({ ...item, text: "Historical retrieval transcript." }))
      : evidence;
  });

  const model = new MockLanguageModelV3({
    doStream: [
      modelStep({ searches: ["historical"] }),
      modelStep({ text: "Historical answer [1]." }),
      modelStep({ searches: ["left", "right"] }),
      modelStep({ text: "Current working claim [2].", searches: ["follow-up"] }),
      modelStep({ text: "Current answer [5][1]." }),
    ],
  });
  const storage = new InMemoryStore();
  const memory = new Memory({ storage, options: { lastMessages: 20 } });
  const agent = new Agent({
    id: "citation-test",
    name: "Citation test",
    instructions: "Search the catalog and cite evidence.",
    model,
    memory,
    tools: { searchCreatorCatalog },
    requestContextSchema: nexusRequestContextSchema,
    inputProcessors: catalogInputProcessors,
  });
  const mastra = new Mastra({ agents: { agent }, storage });
  const threadId = "citation-thread";
  const userId = "user-1";

  async function chat(id: string, text: string) {
    const stream = await handleChatStream({
      mastra,
      agentId: agent.id,
      version: "v7",
      params: {
        messages: [{ id, role: "user", parts: [{ type: "text", text }] }],
        memory: { thread: threadId, resource: userId },
        requestContext: createNexusRequestContext(userId, {
          hasSources: true,
          allowedCreators: [],
        }),
        maxSteps: 3,
      },
    });
    let answer;
    for await (const message of readUIMessageStream({ stream, terminateOnError: true })) {
      answer = message;
    }
    if (!answer) throw new Error("Expected a streamed assistant message");
    return answer;
  }

  const historical = await chat("first", "First question");
  expect([...citationRegistry(historical).keys()]).toEqual([1, 2]);

  const current = await chat("second", "Second question [7]");
  const currentEvidence = citationRegistry(current);
  expect([...currentEvidence.keys()].sort((left, right) => left - right))
    .toEqual([1, 2, 3, 4, 5, 6]);
  expect(currentEvidence.get(5)).toMatchObject({
    citationId: "chunk-1",
    rawText: "The transcript text.",
    url: "https://youtu.be/abc?t=65",
  });
  expect(textOf(current)).toContain("Current answer [5][1].");

  expect(model.doStreamCalls).toHaveLength(5);
  const finalPrompt = model.doStreamCalls.at(-1)?.prompt ?? [];
  const providerPayload = JSON.stringify(finalPrompt);
  expect(providerPayload).toContain("Historical answer.");
  expect(providerPayload).not.toContain("Historical answer [1]");
  expect(providerPayload).not.toContain("Historical retrieval transcript");
  expect(providerPayload).not.toContain('"toolCallId":"historical"');
  expect(providerPayload).toContain("Second question [7]");
  expect(providerPayload).toContain("Current working claim [2].");
  expect(providerPayload).not.toContain("chunk-1");
  expect(providerPayload).not.toContain("https://youtu.be/");
  expect(providerPayload).not.toContain("The transcript text.");

  const toolOutputs = Object.fromEntries(finalPrompt.flatMap((message) =>
    message.role === "tool"
      ? message.content.flatMap((part) =>
          part.type === "tool-result" ? [[part.toolCallId, part.output]] : [],
        )
      : [],
  ));
  const projection = (n: number) => ({
    type: "text",
    value: [
      `[${n}] Example video — Creator Name, 1:05`,
      "Context: Creator Name explains the idea.",
      "Expanded transcript context.",
      "",
      `[${n + 1}] Example book`,
      "A book passage.",
    ].join("\n"),
  });
  expect(toolOutputs).toEqual({
    left: projection(3),
    right: projection(1),
    "follow-up": projection(5),
  });

  const stored = await memory.recall({ threadId, resourceId: userId, perPage: false });
  const history = toAISdkMessages(stored.messages, { version: "v7" });
  const historicalAnswer = history.find((message) => textOf(message).includes("Historical answer [1]."));
  const currentAnswer = history.find((message) => textOf(message).includes("Current answer [5][1]."));
  expect(historicalAnswer && citationRegistry(historicalAnswer).get(1)?.text)
    .toContain("Historical retrieval transcript.");
  expect(currentAnswer && citationRegistry(currentAnswer)).toEqual(currentEvidence);
});
