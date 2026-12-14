/**
 * Eval aggregation + the tier gate. Pure and dependency-free: given per-case outcomes, it
 * computes the mean of each axis over the *answerable* cases, the refusal accuracy over *all*
 * cases, and whether the run clears the thresholds. "Don't advance a tier until its evals pass"
 * (docs/ARCHITECTURE.md) is exactly `summary.passed`. Kept free of model/DB imports so the gate
 * logic is unit-testable without touching the network.
 */

import type { CatalogEvidence } from "~/server/domain/citations";
import type { RankScores } from "~/server/evals/retrieval";

/** The three Tier-1 eval axes (docs canonical set). Each in [0, 1]. */
export type AxisScores = {
  faithfulness: number;
  answerRelevancy: number;
  contextPrecision: number;
};

/**
 * The axes as data: key (into `AxisScores`/`EvalThresholds`) + display label. One table drives the
 * means, the failure check, and the CLI printers, so adding a fourth axis is a single edit here
 * rather than five scattered spots.
 */
export const AXES = [
  { key: "faithfulness", label: "faithfulness" },
  { key: "answerRelevancy", label: "answer relevancy" },
  { key: "contextPrecision", label: "context precision" },
] as const satisfies readonly { key: keyof AxisScores; label: string }[];

/** Recorded spend, calls without valid cost metadata, and wall-clock time for one case. */
export type CaseCost = { costUsd: number; missingCostCalls: number; latencyMs: number };

/** Production-path usage for one agent run. Judge calls are not part of it. */
type AgentUsage = CaseCost & {
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
};

/**
 * One graded case. `scores` is present for every *answerable* case — real judge scores when the
 * model answered, all-zero when it wrongly refused (a refusal on an answerable case is a failure,
 * not an un-graded case) — and absent for expected-refusal cases, which are graded by the decision
 * alone. `retrieval` scores the agent's first search against the case's expected evidence.
 */
export type CaseResult = {
  id: string;
  expectRefusal: boolean;
  refused: boolean;
  citationsValid: boolean;
  scores?: AxisScores;
  retrieval?: RankScores;
  usage: AgentUsage;
  /** What the model said and what it was shown — for `--verbose` inspection; the gate ignores both. */
  answer?: string;
  citations?: CatalogEvidence[];
};

export type EvalThresholds = AxisScores & {
  refusalAccuracy: number;
  citationAccuracy: number;
};

/** Canonical pass bars. Unsupported-answer behavior is judged semantically. */
export const DEFAULT_THRESHOLDS: EvalThresholds = {
  faithfulness: 0.7,
  answerRelevancy: 0.7,
  contextPrecision: 0.6,
  refusalAccuracy: 0.95,
  citationAccuracy: 0.95,
};

/** Mean recall@K and MRR over the cases that carry expected evidence. */
export type RetrievalSummary = { recall: number; mrr: number; graded: number };

export type CostSummary = {
  totalUsd: number;
  usdPerCase: number;
  missingCostCalls: number;
  p50Ms: number;
  p95Ms: number;
};

export type EvalSummary = {
  means: AxisScores;
  refusalAccuracy: number;
  citationAccuracy: number;
  retrieval: RetrievalSummary;
  cost: CostSummary;
  inputTokensPerCase: number;
  outputTokensPerCase: number;
  toolCallsPerCase: number;
  scored: number; // answerable cases (the denominator of the axis means)
  total: number;
  passed: boolean;
  failures: string[]; // axes and behavioral checks that fell below threshold
};

function mean(values: number[]): number {
  return values.length === 0
    ? 0
    : values.reduce((a, b) => a + b, 0) / values.length;
}

/** Nearest-rank percentile; `p` in (0, 1]. */
function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0;
}

export function summarizeRetrieval(
  results: { retrieval?: RankScores }[],
): RetrievalSummary {
  const graded = results.flatMap((result) =>
    result.retrieval ? [result.retrieval] : [],
  );
  return {
    recall: mean(graded.map((scores) => scores.recall)),
    mrr: mean(graded.map((scores) => scores.reciprocalRank)),
    graded: graded.length,
  };
}

export function summarizeCost(costs: CaseCost[]): CostSummary {
  const totalUsd = costs.reduce((sum, cost) => sum + cost.costUsd, 0);
  const latencies = costs.map((cost) => cost.latencyMs);
  return {
    totalUsd,
    usdPerCase: costs.length === 0 ? 0 : totalUsd / costs.length,
    missingCostCalls: costs.reduce((sum, cost) => sum + cost.missingCostCalls, 0),
    p50Ms: percentile(latencies, 0.5),
    p95Ms: percentile(latencies, 0.95),
  };
}

/**
 * Means are taken over the *answerable* cases (`!expectRefusal`), not "cases the model chose to
 * answer" — otherwise a wrongful refusal silently drops out of the denominator and a model that
 * refuses everything but one lucky case scores 100%. A wrongful refusal on an answerable case
 * carries all-zero scores (see `runCase`), so it drags the mean exactly as a bad answer would.
 *
 * A refusal decision is correct when the model refused exactly on the out-of-corpus cases:
 * `refused === expectRefusal`. This catches both failure modes — answering when it should have
 * refused (hallucination risk) and refusing when the corpus covered it (lost coverage).
 *
 * Citation accuracy covers every case, so a malformed citation fails the run even in a refusal.
 */
export function summarize(
  results: CaseResult[],
  thresholds: EvalThresholds = DEFAULT_THRESHOLDS,
): EvalSummary {
  const answerable = results.filter((r) => !r.expectRefusal);
  const means = Object.fromEntries(
    AXES.map((a) => [a.key, mean(answerable.map((r) => r.scores?.[a.key] ?? 0))]),
  ) as AxisScores;

  const refusalAccuracy =
    results.length === 0
      ? 0
      : results.filter((r) => r.refused === r.expectRefusal).length /
        results.length;
  const citationAccuracy =
    results.length === 0
      ? 0
      : results.filter((result) => result.citationsValid).length /
        results.length;
  const usage = results.map((result) => result.usage);

  const failures: string[] = [];
  for (const a of AXES) {
    if (means[a.key] < thresholds[a.key]) failures.push(a.key);
  }
  if (refusalAccuracy < thresholds.refusalAccuracy) failures.push("refusalAccuracy");
  if (citationAccuracy < thresholds.citationAccuracy) failures.push("citationAccuracy");

  return {
    means,
    refusalAccuracy,
    citationAccuracy,
    retrieval: summarizeRetrieval(results),
    cost: summarizeCost(usage),
    inputTokensPerCase: mean(usage.map((u) => u.inputTokens)),
    outputTokensPerCase: mean(usage.map((u) => u.outputTokens)),
    toolCallsPerCase: mean(usage.map((u) => u.toolCalls)),
    scored: answerable.length,
    total: results.length,
    passed: failures.length === 0,
    failures,
  };
}
