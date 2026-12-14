import {
  createAnswerRelevancyScorer,
  createContextPrecisionScorer,
  createFaithfulnessScorer,
} from "@mastra/evals/scorers/prebuilt";
import { generateText, Output } from "ai";
import { z } from "zod";

import type { GoldenCase } from "~/server/evals/golden";
import { judgeModel } from "~/server/evals/judge-model";
import type { AxisScores } from "~/server/evals/summary";

const unsupportedAnswerSchema = z.object({
  declinedUnsupportedClaim: z.boolean(),
});

type JudgeInput = Pick<GoldenCase, "query" | "history"> & {
  answer: string;
  contextTexts: string[];
};

export function questionWithHistory({ query, history }: Pick<JudgeInput, "query" | "history">): string {
  return history?.length
    ? `Prior conversation:\n${JSON.stringify(history)}\n\nCurrent question:\n${query}`
    : query;
}

/** Classify the behavior semantically instead of matching one required refusal sentence. */
export async function assessUnsupportedAnswer(input: JudgeInput): Promise<boolean> {
  const { output } = await generateText({
    model: judgeModel(),
    output: Output.object({ schema: unsupportedAnswerSchema }),
    prompt: `Classify whether this assistant response clearly declines to make an unsupported catalog claim.

Return true only when the response says the available catalog evidence is insufficient and does not invent the requested facts. A concise paraphrase is valid; no exact wording is required.

Question and any prior conversation:
${questionWithHistory(input)}

Catalog evidence:
${input.contextTexts.length > 0 ? input.contextTexts.join("\n\n") : "(none)"}

Assistant response:
${input.answer}`,
  });

  return output.declinedUnsupportedClaim;
}

/**
 * Grade one answer on the three Tier-1 axes using Mastra's built-in LLM-judge scorers (native,
 * per docs/ARCHITECTURE.md — we write no scoring prompts). The grounding context is the exact
 * evidence texts the model was given, so faithfulness and context-precision judge against what
 * the model actually read. Scorers are constructed per call because their context is per-query;
 * construction is config-only (no I/O), so this is cheap.
 *
 * - Faithfulness: are the answer's claims supported by the context? (hallucination guard) Mastra
 *   extracts and grades claims from the answer alone; the question and history reach only its
 *   explanation. A follow-up answer that leans on a pronoun is graded without its referent.
 * - Answer Relevancy: does the answer actually address the question?
 * - Context Precision: are the retrieved contexts relevant, and ranked relevant-first? (retrieval)
 */
export async function scoreAnswer(input: JudgeInput): Promise<AxisScores> {
  const model = judgeModel();
  const run = { input: questionWithHistory(input), output: input.answer };

  const [faithfulness, answerRelevancy, contextPrecision] = await Promise.all([
    createFaithfulnessScorer({
      model,
      options: { context: input.contextTexts },
    }).run(run),
    createAnswerRelevancyScorer({ model }).run(run),
    input.contextTexts.length > 0
      ? createContextPrecisionScorer({
          model,
          options: { context: input.contextTexts },
        }).run(run)
      : { score: 0 },
  ]);

  return {
    faithfulness: faithfulness.score,
    answerRelevancy: answerRelevancy.score,
    contextPrecision: contextPrecision.score,
  };
}
