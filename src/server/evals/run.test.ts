import { beforeEach, describe, expect, it, vi } from "vitest";

const id = "459bbd2d-98ab-4682-acd9-a33ae1a702f8";
const citation = {
  n: 1,
  citationId: id,
  text: "Catalog evidence",
  rawText: "Catalog evidence",
  title: "Example video",
  author: null,
  url: "https://www.youtube.com/watch?v=abc&t=15",
  startSec: 15,
  timestamp: "0:15",
};
const expectedEvidence = [{ videoId: "abc", startSec: 15 }];

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  retrieve: vi.fn(),
  loadSourceLibrary: vi.fn(),
  scoreAnswer: vi.fn(),
  assessUnsupportedAnswer: vi.fn(),
}));

vi.mock("~/server/mastra", () => ({
  nexusAgent: { generate: mocks.generate },
  NEXUS_MAX_STEPS: 30,
}));
vi.mock("~/server/mastra/search-tool", () => ({ ANSWER_TOP_K: 5 }));
vi.mock("~/server/retrieval/retrieve", () => ({ retrieve: mocks.retrieve }));
vi.mock("~/server/evals/score", () => ({
  scoreAnswer: mocks.scoreAnswer,
  assessUnsupportedAnswer: mocks.assessUnsupportedAnswer,
}));
vi.mock("~/server/domain/source-library", () => ({
  loadSourceLibrary: mocks.loadSourceLibrary,
}));

const { citationsMatchEvidence, runEvalSuite, runRetrievalSuite } = await import(
  "~/server/evals/run"
);

/** A Mastra `generate` result with one search and two billed model steps. */
function agentOutput(text: string) {
  return {
    text,
    toolResults: [
      {
        payload: {
          toolName: "searchCreatorCatalog",
          result: { evidence: [citation] },
        },
      },
    ],
    toolCalls: [{ payload: { toolName: "searchCreatorCatalog" } }],
    steps: [
      { providerMetadata: { gateway: { cost: "0.001" } } },
      { providerMetadata: { gateway: { cost: "0.0005" } } },
    ],
    totalUsage: { inputTokens: 7000, outputTokens: 700 },
  };
}

describe("runEvalSuite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadSourceLibrary.mockResolvedValue({
      hasSources: true,
      allowedCreators: [{ handle: "alex", displayName: "Alex Hormozi" }],
    });
    mocks.generate.mockImplementation(
      async (messages: Array<{ content: string }>) =>
        agentOutput(
          messages.at(-1)?.content === "unsupported"
            ? "The catalog does not provide enough evidence."
            : "A grounded answer [1].",
        ),
    );
    mocks.assessUnsupportedAnswer.mockImplementation(
      async ({ answer }: { answer: string }) => answer.startsWith("The catalog"),
    );
    mocks.scoreAnswer.mockResolvedValue({
      faithfulness: 0.9,
      answerRelevancy: 0.9,
      contextPrecision: 0.9,
    });
  });

  it("runs the production agent and records its evidence, cost, and retrieval scores", async () => {
    const history = [{ role: "user" as const, content: "earlier context" }];
    const { results, summary } = await runEvalSuite({
      userId: "eval-user",
      concurrency: 1,
      cases: [
        { id: "answer", query: "answerable", history, expectedEvidence },
        { id: "refusal", query: "unsupported", expectRefusal: true },
      ],
    });

    expect(mocks.generate).toHaveBeenCalledWith(
      [...history, { role: "user", content: "answerable" }],
      { maxSteps: 30, requestContext: expect.anything() },
    );
    const requestContext = mocks.generate.mock.calls[0]![1].requestContext;
    expect(requestContext.get("userId")).toBe("eval-user");
    expect(results[0]).toMatchObject({
      citations: [citation],
      citationsValid: true,
      refused: false,
      retrieval: { recall: 1, reciprocalRank: 1 },
      usage: { inputTokens: 7000, outputTokens: 700, toolCalls: 1 },
    });
    expect(results[0]!.usage.costUsd).toBeCloseTo(0.0015);
    expect(results[1]!.refused).toBe(true);
    expect(summary.passed).toBe(true);
  });

  it("never counts a cited answer as a refusal", async () => {
    mocks.assessUnsupportedAnswer.mockResolvedValue(true);

    const { results, summary } = await runEvalSuite({
      userId: "eval-user",
      cases: [
        { id: "answer", query: "answerable", expectedEvidence },
        { id: "refusal", query: "also answered", expectRefusal: true },
      ],
    });

    expect(results.map((result) => result.refused)).toEqual([false, false]);
    expect(mocks.assessUnsupportedAnswer).not.toHaveBeenCalled();
    expect(summary.failures).toContain("refusalAccuracy");
  });

  it("fails the run on a citation number the searches never returned", async () => {
    mocks.generate.mockResolvedValueOnce(agentOutput("Grounded-sounding [1][7]."));
    mocks.generate.mockResolvedValueOnce(agentOutput("The catalog does not cover it [9]."));

    const { results, summary } = await runEvalSuite({
      userId: "eval-user",
      concurrency: 1,
      cases: [
        { id: "bad-citation", query: "answerable", expectedEvidence },
        { id: "refusal", query: "unsupported", expectRefusal: true },
      ],
    });

    expect(results.map((result) => result.citationsValid)).toEqual([false, false]);
    expect(summary.failures).toContain("citationAccuracy");
    expect(summary.passed).toBe(false);
  });
});

describe("runRetrievalSuite", () => {
  it("scores single-turn retrieval without the agent or a judge", async () => {
    mocks.loadSourceLibrary.mockResolvedValue({ hasSources: true, allowedCreators: [] });
    mocks.retrieve.mockResolvedValue([
      {
        chunkId: id,
        sourceId: "source-1",
        excerpt: "Catalog evidence",
        text: "Catalog evidence",
        score: 0.9,
        locator: { startSec: 20, endSec: 60 },
        source: { title: "Example video", url: "https://www.youtube.com/watch?v=abc" },
      },
    ]);

    const { results, summary } = await runRetrievalSuite({
      userId: "eval-user",
      cases: [
        { id: "single", query: "answerable", expectedEvidence },
        {
          id: "follow-up",
          query: "and then?",
          history: [{ role: "user", content: "earlier" }],
          expectedEvidence,
        },
        { id: "refusal", query: "unsupported", expectRefusal: true },
      ],
    });

    expect(mocks.retrieve).toHaveBeenCalledWith("answerable", {
      userId: "eval-user",
      topK: 5,
    });
    expect(results.map((result) => result.id)).toEqual(["single"]);
    expect(summary).toMatchObject({ recall: 1, mrr: 1, graded: 1 });
  });
});

describe("citationsMatchEvidence", () => {
  it("requires every numbered marker to resolve to returned evidence", () => {
    expect(citationsMatchEvidence("Grounded [1].", [citation])).toBe(true);
    expect(citationsMatchEvidence("No citation.", [citation])).toBe(true);
    expect(citationsMatchEvidence("Mixed [1][2].", [citation])).toBe(false);
  });
});
