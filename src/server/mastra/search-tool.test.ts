import { Agent } from "@mastra/core/agent";
import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  createNexusRequestContext,
  nexusRequestContextSchema,
} from "~/server/mastra/request-context";
import { evidence } from "~/server/mastra/search-evidence.fixture";

const mocks = vi.hoisted(() => ({ retrieve: vi.fn() }));

vi.mock("~/server/retrieval/retrieve", () => ({ retrieve: mocks.retrieve }));

const { searchCreatorCatalog } = await import("~/server/mastra/search-tool");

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

  it("returns invalid input to the model as an error so the agent can retry", async () => {
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    };
    const model = new MockLanguageModelV3({
      doGenerate: [
        {
          content: [
            {
              type: "tool-call",
              toolCallId: "call-1",
              toolName: "searchCreatorCatalog",
              input: JSON.stringify({ query: "" }),
            },
          ],
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
          warnings: [],
        },
        {
          content: [{ type: "text", text: "Let me try a real query." }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        },
      ],
    });
    const agent = new Agent({
      id: "search-tool-test",
      name: "Search tool test",
      instructions: "Search the catalog.",
      model,
      tools: { searchCreatorCatalog },
      requestContextSchema: nexusRequestContextSchema,
    });

    await agent.generate("What did they say?", {
      requestContext: executionContext().requestContext,
      maxSteps: 2,
    });

    expect(mocks.retrieve).not.toHaveBeenCalled();
    const toolResult = model.doGenerateCalls[1]?.prompt
      .flatMap((message) => (message.role === "tool" ? message.content : []))
      .find((part) => part.type === "tool-result");
    expect(toolResult?.output).toMatchObject({
      type: "error-text",
      value: expect.stringContaining("Tool input validation failed for searchCreatorCatalog"),
    });
  });
});
