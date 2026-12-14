import "./_env";

import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";

import { env } from "~/env";
import { GOLDEN_SET } from "~/server/evals/golden";
import { runEvalSuite, runRetrievalSuite } from "~/server/evals/run";
import type { RankScores } from "~/server/evals/retrieval";
import { questionWithHistory } from "~/server/evals/score";
import {
  AXES,
  type CaseCost,
  type CaseResult,
  type CostSummary,
  type EvalSummary,
  type RetrievalSummary,
} from "~/server/evals/summary";
import { ANSWER_TOP_K } from "~/server/mastra/search-tool";

const LABEL_WIDTH = 17;
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const usd = (value: number) => `$${value.toFixed(4)}`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const row = (label: string, value: string) =>
  console.log(`  ${label.padEnd(LABEL_WIDTH)} ${value}`);

function printRetrieval(retrieval: RetrievalSummary): void {
  row(`recall@${ANSWER_TOP_K}`, `${pct(retrieval.recall)} (${retrieval.graded} cases)`);
  row("MRR", retrieval.mrr.toFixed(3));
}

function printCost(cost: CostSummary): void {
  const spend = cost.missingCostCalls > 0
    ? `${usd(cost.usdPerCase)} partial (total ${usd(cost.totalUsd)} partial, ${cost.missingCostCalls} calls without valid cost)`
    : `${usd(cost.usdPerCase)} (total ${usd(cost.totalUsd)})`;
  row("$/case", spend);
  row("latency p50/p95", `${secs(cost.p50Ms)} / ${secs(cost.p95Ms)}`);
}

function printSummary(summary: EvalSummary): void {
  for (const axis of AXES) row(axis.label, pct(summary.means[axis.key]));
  row("refusal accuracy", pct(summary.refusalAccuracy));
  row("citation accuracy", pct(summary.citationAccuracy));
  printRetrieval(summary.retrieval);
  printCost(summary.cost);
  row(
    "tokens/case",
    `${Math.round(summary.inputTokensPerCase)} in · ${Math.round(summary.outputTokensPerCase)} out`,
  );
  row("searches/case", summary.toolCallsPerCase.toFixed(2));
  console.log("  (cost is the production path: agent, rerank, embedding; judges excluded)");
  console.log(
    `  graded ${summary.scored}/${summary.total} · ${summary.passed ? "PASS ✓" : `FAIL ✗ (${summary.failures.join(", ")})`}`,
  );
}

/** One line per case: what it cost, how long it took, and what it retrieved. */
function caseLine(
  result: CaseCost & { id: string; retrieval?: RankScores },
  details = "",
): string {
  const retrieval = result.retrieval
    ? ` recall=${result.retrieval.recall.toFixed(2)} rr=${result.retrieval.reciprocalRank.toFixed(2)}`
    : "";
  const partial = result.missingCostCalls > 0 ? " (partial)" : "";
  return `▸ ${result.id} · ${usd(result.costUsd)}${partial} ${secs(result.latencyMs)}${details}${retrieval}`;
}

function printCases(results: CaseResult[], verbose: boolean): void {
  for (const result of results) {
    const decision = result.expectRefusal
      ? result.refused
        ? "refused ✓"
        : "ANSWERED ✗ (expected refusal)"
      : result.refused
        ? "REFUSED ✗ (expected answer)"
        : "answered ✓";
    const citations = result.citationsValid ? "" : " CITATIONS ✗";
    const scores = result.scores;
    const grades = scores
      ? ` ${AXES.map(
          (axis) =>
            `${axis.label.split(" ").pop()}=${scores[axis.key].toFixed(2)}`,
        ).join(" ")}`
      : "";
    const { inputTokens, outputTokens, toolCalls } = result.usage;
    console.log(
      caseLine(
        { ...result, ...result.usage },
        ` ${inputTokens}+${outputTokens} tok ${toolCalls} search · ${decision}${citations}${grades}`,
      ),
    );
    if (!verbose) continue;
    for (const citation of result.citations ?? []) {
      console.log(`    [${citation.n}] ${citation.title} (${citation.timestamp ?? "—"})`);
    }
    console.log(`  ${(result.answer ?? "").replace(/\n+/g, "\n  ")}\n`);
  }
}

/** Export the same answers and passages for a second scorer without regenerating them. */
async function writeReport(path: string, results: CaseResult[]) {
  const byId = new Map(results.map((result) => [result.id, result]));
  const cases = GOLDEN_SET.filter((item) => !item.expectRefusal).map((item) => {
    const result = byId.get(item.id);
    if (result?.answer === undefined || !result.citations || !item.note) {
      throw new Error(`Incomplete eval report case: ${item.id}`);
    }
    return {
      id: item.id,
      question: questionWithHistory(item),
      answer: result.answer,
      reference: item.note,
      passages: result.citations.map((citation) => citation.text),
    };
  });

  await writeFile(path, JSON.stringify({ judgeModel: env.EVAL_MODEL, cases }), {
    mode: 0o600,
  });
}

async function main() {
  if (!env.EVAL_USER_ID) {
    throw new Error("EVAL_USER_ID is not set");
  }
  const { values } = parseArgs({
    options: {
      verbose: { type: "boolean" },
      retrieval: { type: "boolean" },
      report: { type: "string" },
    },
  });

  if (values.retrieval) {
    if (values.report) throw new Error("--report requires a full eval");
    console.log("Running retrieval-only golden set (no agent, no judge)…");
    const { results, summary } = await runRetrievalSuite({ userId: env.EVAL_USER_ID });
    for (const result of results) console.log(caseLine(result));
    printRetrieval(summary);
    printCost(summary.cost);
    process.exit(0);
  }

  console.log("Running golden set…");
  const { results, summary } = await runEvalSuite({ userId: env.EVAL_USER_ID });
  if (values.report) await writeReport(values.report, results);
  printCases(results, values.verbose ?? false);
  printSummary(summary);
  process.exit(summary.passed ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
