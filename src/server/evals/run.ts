import type { ModelMessage } from "ai";
import pMap from "p-map";

import { catalogSearchResultSchema, parseCitations } from "~/server/domain/citations";
import type { SourceLibrary } from "~/server/domain/source-access";
import { loadSourceLibrary } from "~/server/domain/source-library";
import { recordGatewayCost, withRetrievalSpend } from "~/server/evals/cost";
import { GOLDEN_SET, validateGolden, type GoldenCase } from "~/server/evals/golden";
import { rankScores, type RankScores } from "~/server/evals/retrieval";
import { assessUnsupportedAnswer, scoreAnswer } from "~/server/evals/score";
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

type AgentOutput = Awaited<ReturnType<typeof nexusAgent.generate>>;

/** Keep every catalog search attempt in call order, including failed or invalid results. */
function catalogSearches({
  toolCalls,
  toolResults,
}: Pick<AgentOutput, "toolCalls" | "toolResults">) {
  const resultsById = new Map(
    toolResults.map(({ payload }) => [payload.toolCallId, payload]),
  );
  return toolCalls
    .filter(({ payload }) => payload.toolName === "searchCreatorCatalog")
    .map(({ payload }) => {
      const result = resultsById.get(payload.toolCallId);
      if (!result || result.isError) return [];
      const parsed = catalogSearchResultSchema.safeParse(result.result);
      return parsed.success ? parsed.data.evidence : [];
    });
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
  const { result: output, spend } = await withRetrievalSpend(() =>
    nexusAgent.generate(messages, {
      maxSteps: NEXUS_MAX_STEPS,
      requestContext,
    }),
  );
  const latencyMs = performance.now() - startedAt;

  const searches = catalogSearches(output);
  const evidence = searches.flat();
  const answer = output.text;
  const { markers, malformed } = parseCitations(answer);
  const cited = markers.length > 0;
  const expectRefusal = !!testCase.expectRefusal;
  const evidenceNumbers = new Set(evidence.map(({ n }) => n));
  const citationsValid =
    !malformed &&
    (cited || expectRefusal) &&
    markers.every(({ n }) => evidenceNumbers.has(n));
  const judgeInput = {
    query: testCase.query,
    history: testCase.history,
    answer,
    contextTexts: evidence.map((item) => item.text),
  };
  // A cited answer makes catalog claims, so only an uncited one can count as a refusal.
  const refused = !cited && (await assessUnsupportedAnswer(judgeInput));
  const scores = expectRefusal
    ? undefined
    : refused
      ? ZERO_SCORES
      : await scoreAnswer(judgeInput);

  for (const step of output.steps) recordGatewayCost(spend, step.providerMetadata);

  return {
    id: testCase.id,
    expectRefusal,
    refused,
    scores,
    retrieval: testCase.expectedEvidence
      ? rankScores(searches[0] ?? [], testCase.expectedEvidence)
      : undefined,
    usage: {
      ...spend,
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

type RetrievalCaseResult = CaseCost & { id: string; retrieval: RankScores };

/**
 * Score retrieval alone with one query embedding per case and a rerank when candidates exist.
 * Skip follow-ups because their query needs the agent to rewrite it with the history.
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
      const { result: evidence, spend } = await withRetrievalSpend(() =>
        retrieve(query, { userId: options.userId, topK: ANSWER_TOP_K }),
      );
      return {
        id,
        retrieval: rankScores(
          evidence.map(({ source, locator }) => ({
            url: source.url,
            startSec: locator?.startSec,
          })),
          expectedEvidence,
        ),
        ...spend,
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
