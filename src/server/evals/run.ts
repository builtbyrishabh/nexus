import type { ModelMessage } from "ai";
import pMap from "p-map";

import {
  catalogSearchResultSchema,
  parseCitations,
  toCatalogEvidence,
  type CatalogEvidence,
} from "~/server/domain/citations";
import type { SourceLibrary } from "~/server/domain/source-access";
import { loadSourceLibrary } from "~/server/domain/source-library";
import { gatewayCost, withRetrievalSpend } from "~/server/evals/cost";
import { GOLDEN_SET, validateGolden, type GoldenCase } from "~/server/evals/golden";
import { rankScores, type RankScores } from "~/server/evals/retrieval";
import {
  assessUnsupportedAnswer,
  scoreAnswer,
} from "~/server/evals/score";
import {
  summarize,
  summarizeCost,
  summarizeRetrieval,
  type CaseCost,
  type CaseResult,
  type CostSummary,
  type EvalSummary,
  type RetrievalSummary,
} from "~/server/evals/summary";
import { nexusAgent, NEXUS_MAX_STEPS } from "~/server/mastra";
import { createNexusRequestContext } from "~/server/mastra/request-context";
import { ANSWER_TOP_K } from "~/server/mastra/search-tool";
import { retrieve } from "~/server/retrieval/retrieve";

const CASE_CONCURRENCY = 3;

const ZERO_SCORES = {
  faithfulness: 0,
  answerRelevancy: 0,
  contextPrecision: 0,
} as const;

type ToolResult = {
  payload: { toolName: string; result: unknown };
};

/** The evidence list of each catalog search, in call order. */
function catalogSearches(toolResults: ToolResult[]): CatalogEvidence[][] {
  return toolResults.flatMap((toolResult) => {
    if (toolResult.payload.toolName !== "searchCreatorCatalog") return [];
    const parsed = catalogSearchResultSchema.safeParse(toolResult.payload.result);
    return parsed.success ? [parsed.data.evidence] : [];
  });
}

/** Every numbered marker resolves to evidence the production tool returned in this run. */
export function citationsMatchEvidence(
  answer: string,
  evidence: CatalogEvidence[],
): boolean {
  const evidenceNumbers = new Set(evidence.map((item) => item.n));
  return parseCitations(answer).every(({ n }) => evidenceNumbers.has(n));
}

/** Run one golden case through the registered production agent and its real tool loop. */
async function runCase(
  testCase: GoldenCase,
  userId: string,
  library: SourceLibrary,
): Promise<CaseResult> {
  const messages: ModelMessage[] = [
    ...(testCase.history ?? []),
    { role: "user", content: testCase.query },
  ];
  const requestContext = createNexusRequestContext(userId, library);
  const startedAt = performance.now();
  const { result: output, retrievalUsd } = await withRetrievalSpend(() =>
    nexusAgent.generate(messages, {
      maxSteps: NEXUS_MAX_STEPS,
      requestContext,
    }),
  );
  const latencyMs = performance.now() - startedAt;

  const searches = catalogSearches(output.toolResults);
  const evidence = searches.flat();
  const answer = output.text;
  const cited = parseCitations(answer).length > 0;
  const citationsValid =
    citationsMatchEvidence(answer, evidence) &&
    (cited || !!testCase.expectRefusal);
  // A cited answer makes catalog claims, so only an uncited one can count as a refusal.
  const refused =
    !cited &&
    (await assessUnsupportedAnswer({
      query: testCase.query,
      answer,
      contextTexts: evidence.map((item) => item.text),
    }));
  const scores = testCase.expectRefusal
    ? undefined
    : refused
      ? ZERO_SCORES
      : await scoreAnswer({
          query: testCase.query,
          answer,
          contextTexts: evidence.map((item) => item.text),
        });

  return {
    id: testCase.id,
    expectRefusal: !!testCase.expectRefusal,
    refused,
    scores,
    retrieval: testCase.expectedEvidence
      ? rankScores(searches[0] ?? [], testCase.expectedEvidence)
      : undefined,
    usage: {
      costUsd: output.steps.reduce(
        (sum, step) => sum + gatewayCost(step.providerMetadata),
        retrievalUsd,
      ),
      latencyMs,
      inputTokens: output.totalUsage.inputTokens ?? 0,
      outputTokens: output.totalUsage.outputTokens ?? 0,
      toolCalls: output.toolCalls.length,
    },
    answer,
    citations: evidence,
    citationsValid,
  };
}

export async function runEvalSuite(options: {
  userId: string;
  cases?: GoldenCase[];
  concurrency?: number;
}): Promise<{ results: CaseResult[]; summary: EvalSummary }> {
  const cases = options.cases ?? GOLDEN_SET;
  validateGolden(cases);
  const library = await loadSourceLibrary(options.userId);

  const results = await pMap(cases, (testCase) => runCase(testCase, options.userId, library), {
    concurrency: options.concurrency ?? CASE_CONCURRENCY,
  });
  return { results, summary: summarize(results) };
}

export type RetrievalCaseResult = CaseCost & { id: string; retrieval: RankScores };

/**
 * Score retrieval alone: each single-turn answerable query goes straight to `retrieve`, with no
 * agent and no judge, so a run costs one rerank per case and has no LLM noise. Follow-ups are
 * skipped because their query only makes sense once the agent rewrites it with the history.
 */
export async function runRetrievalSuite(options: {
  userId: string;
  cases?: GoldenCase[];
  concurrency?: number;
}): Promise<{
  results: RetrievalCaseResult[];
  summary: RetrievalSummary & { cost: CostSummary };
}> {
  const cases = options.cases ?? GOLDEN_SET;
  validateGolden(cases);
  const results = await pMap(
    cases.flatMap(({ id, query, expectedEvidence, history }) =>
      expectedEvidence && !history ? [{ id, query, expectedEvidence }] : [],
    ),
    async ({ id, query, expectedEvidence }) => {
      const startedAt = performance.now();
      const { result: evidence, retrievalUsd } = await withRetrievalSpend(() =>
        retrieve(query, { userId: options.userId, topK: ANSWER_TOP_K }),
      );
      return {
        id,
        retrieval: rankScores(
          evidence.map((item, index) => toCatalogEvidence(item, index + 1)),
          expectedEvidence,
        ),
        costUsd: retrievalUsd,
        latencyMs: performance.now() - startedAt,
      };
    },
    { concurrency: options.concurrency ?? CASE_CONCURRENCY },
  );
  return {
    results,
    summary: { ...summarizeRetrieval(results), cost: summarizeCost(results) },
  };
}
