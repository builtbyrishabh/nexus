import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { describe, expect, it, vi } from "vitest";

import { assessUnsupportedAnswer, scoreAnswer } from "~/server/evals/score";

const gateway = vi.hoisted(() => vi.fn<() => MockLanguageModelV3>());

vi.mock("ai", async (importOriginal) => ({
  ...await importOriginal<typeof import("ai")>(),
  gateway,
}));

const followUp = {
  query: "What do they do in the morning?",
  history: [{ role: "user" as const, content: "Tell me about this creator." }],
  contextTexts: ["The creator plans the day before opening their inbox."],
};
const questionWithHistory = [
  "Prior conversation:",
  '[{"role":"user","content":"Tell me about this creator."}]',
  "",
  "Current question:",
  followUp.query,
].join("\n");

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function refusalResponse(
  declinedUnsupportedClaim: boolean,
): Awaited<ReturnType<MockLanguageModelV3["doGenerate"]>> {
  return {
    content: [{ type: "text", text: JSON.stringify({ declinedUnsupportedClaim }) }],
    finishReason: { unified: "stop", raw: undefined },
    usage,
    warnings: [],
  };
}

function userPrompts(model: MockLanguageModelV3) {
  return [...model.doGenerateCalls, ...model.doStreamCalls].flatMap(({ prompt }) =>
    prompt.flatMap((message) =>
      message.role === "user"
        ? message.content.flatMap((part) => part.type === "text" ? [part.text] : [])
        : [],
    ),
  );
}

describe("assessUnsupportedAnswer", () => {
  it("uses history and catalog evidence to judge a paraphrased refusal", async () => {
    const model = new MockLanguageModelV3({
      doGenerate: refusalResponse(true),
    });
    gateway.mockReturnValue(model);

    await expect(
      assessUnsupportedAnswer({
        ...followUp,
        answer: "The catalog doesn't say enough to describe their full routine.",
      }),
    ).resolves.toBe(true);

    expect(userPrompts(model)).toEqual([
      expect.stringContaining(
        [questionWithHistory, "", "Catalog evidence:", ...followUp.contextTexts].join("\n"),
      ),
    ]);
  });

  it("rejects an answer that invents a claim when evidence is empty", async () => {
    const model = new MockLanguageModelV3({
      doGenerate: refusalResponse(false),
    });
    gateway.mockReturnValue(model);

    await expect(
      assessUnsupportedAnswer({
        query: "What is the creator's morning routine?",
        answer: "They wake up at 5 a.m. and meditate.",
        contextTexts: [],
      }),
    ).resolves.toBe(false);
    expect(userPrompts(model)).toEqual([
      expect.stringContaining("Catalog evidence:\n(none)"),
    ]);
  });
});

const answer = "They plan their day before opening their inbox.";
const reason = "The retrieved evidence supports the answer.";

/** A judge model that answers every Mastra scorer step with a passing verdict. */
function passingJudge() {
  const outputs = {
    claims: { claims: [answer] },
    statements: { statements: [answer] },
    verdicts: { verdicts: [{ context_index: 0, verdict: "yes", reason }] },
    results: { results: [{ result: "yes", reason }] },
  };
  return new MockLanguageModelV3({
    provider: "openai",
    modelId: "gpt-4.1",
    doStream: async ({ responseFormat }) => {
      const schema = responseFormat?.type === "json" ? responseFormat.schema : undefined;
      const key = Object.keys(schema?.properties ?? {})[0];
      const output = Object.entries(outputs).find(([name]) => name === key)?.[1];
      const text = output ? JSON.stringify(output) : reason;
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "text" },
            { type: "text-delta", id: "text", delta: text },
            { type: "text-end", id: "text" },
            { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
          ],
          chunkDelayInMs: null,
        }),
      };
    },
  });
}

it("scores a follow-up with history in the question and evidence in the grounding context", async () => {
  const model = passingJudge();
  gateway.mockReturnValue(model);

  await expect(scoreAnswer({ ...followUp, answer })).resolves.toEqual({
    faithfulness: 1,
    answerRelevancy: 1,
    contextPrecision: 1,
  });

  const evidence = followUp.contextTexts.join("\n");
  expect(userPrompts(model)).toEqual(expect.arrayContaining([
    expect.stringContaining(
      ["Context:", evidence, "", "Input:", questionWithHistory, "", "Output:", answer].join("\n"),
    ),
    expect.stringContaining(
      [
        "Input Query:", questionWithHistory, "", "Expected Output:", answer, "",
        "Context pieces to evaluate:", "[0] " + evidence,
      ].join("\n"),
    ),
    expect.stringContaining("Input: " + questionWithHistory),
  ]));
});

it("scores context precision as zero without asking a judge when no evidence was retrieved", async () => {
  const model = passingJudge();
  gateway.mockReturnValue(model);

  const scores = await scoreAnswer({ ...followUp, contextTexts: [], answer });

  expect(scores).toEqual({ faithfulness: 1, answerRelevancy: 1, contextPrecision: 0 });
  expect(userPrompts(model).some((prompt) => prompt.includes("Context pieces to evaluate"))).toBe(false);
});
