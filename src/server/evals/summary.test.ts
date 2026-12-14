import { describe, expect, it } from "vitest";

import { summarize, type CaseResult } from "~/server/evals/summary";

const usage = (costUsd: number, latencyMs: number) => ({
  costUsd,
  missingCostCalls: 0,
  latencyMs,
  inputTokens: 1000,
  outputTokens: 100,
  toolCalls: 1,
});

const answered = (
  id: string,
  faithfulness: number,
  answerRelevancy: number,
  contextPrecision: number,
): CaseResult => ({
  id,
  expectRefusal: false,
  refused: false,
  citationsValid: true,
  scores: { faithfulness, answerRelevancy, contextPrecision },
  usage: usage(0.004, 5000),
});

const refusalCase = (id: string, refused: boolean): CaseResult => ({
  id,
  expectRefusal: true,
  refused,
  citationsValid: true,
  usage: usage(0.006, 8000),
});

const wronglyRefused = (id: string): CaseResult => ({
  id,
  expectRefusal: false,
  refused: true,
  citationsValid: false,
  usage: usage(0.006, 8000),
});

describe("summarize", () => {
  it("averages axes over answerable cases and passes when all bars are cleared", () => {
    const s = summarize([
      answered("a", 0.9, 0.9, 0.8),
      answered("b", 0.7, 0.7, 0.6),
      refusalCase("r", true),
    ]);

    expect(s.means.faithfulness).toBeCloseTo(0.8);
    expect(s.means.answerRelevancy).toBeCloseTo(0.8);
    expect(s.means.contextPrecision).toBeCloseTo(0.7);
    expect(s.scored).toBe(2); // the refusal is not graded
    expect(s.total).toBe(3);
    expect(s.refusalAccuracy).toBe(1);
    expect(s.citationAccuracy).toBe(1);
    expect(s.passed).toBe(true);
    expect(s.failures).toEqual([]);
  });

  it("fails and names the axis when a mean is below threshold", () => {
    const s = summarize([
      answered("a", 0.9, 0.9, 0.3), // context precision drags the mean under 0.6
      answered("b", 0.9, 0.9, 0.3),
      refusalCase("r", true),
    ]);
    expect(s.passed).toBe(false);
    expect(s.failures).toContain("contextPrecision");
    expect(s.failures).not.toContain("faithfulness");
  });

  it("penalizes both refusal failure modes: answering when it should refuse, and vice versa", () => {
    const s = summarize([
      answered("a", 0.9, 0.9, 0.9),
      refusalCase("should-refuse-but-answered", false),
      wronglyRefused("should-answer-but-refused"),
    ]);
    // 1 of 3 refusal decisions correct is below the 95% threshold.
    expect(s.refusalAccuracy).toBeCloseTo(1 / 3);
    expect(s.failures).toContain("refusalAccuracy");
    expect(s.passed).toBe(false);
  });

  it("counts a wrongful refusal on an answerable case as zero, not as un-graded", () => {
    // Without this, a model that answers one case well and refuses the rest scores 100%.
    const s = summarize([
      answered("a", 0.9, 0.9, 0.9),
      wronglyRefused("b"), // answerable, wrongly refused → 0
    ]);
    expect(s.scored).toBe(2); // both answerable cases are in the denominator
    expect(s.means.faithfulness).toBeCloseTo(0.45); // (0.9 + 0) / 2
    expect(s.passed).toBe(false);
    expect(s.failures).toContain("faithfulness");
  });

  it("fails when an answer has missing or unresolved citation markers", () => {
    const result = answered("a", 0.9, 0.9, 0.9);
    result.citationsValid = false;

    const s = summarize([result]);

    expect(s.citationAccuracy).toBe(0);
    expect(s.failures).toContain("citationAccuracy");
    expect(s.passed).toBe(false);
  });

  it("includes refusal cases in citation accuracy", () => {
    const refusal = refusalCase("r", true);
    refusal.citationsValid = false;

    const s = summarize([answered("a", 0.9, 0.9, 0.9), refusal]);

    expect(s.citationAccuracy).toBe(0.5);
    expect(s.failures).toContain("citationAccuracy");
  });

  it("reports retrieval means, cost, and latency percentiles", () => {
    const a = answered("a", 0.9, 0.9, 0.9);
    a.retrieval = { recall: 1, reciprocalRank: 1 };
    const b = answered("b", 0.9, 0.9, 0.9);
    b.retrieval = { recall: 0.5, reciprocalRank: 0.5 };

    const s = summarize([a, b, refusalCase("r", true)]);

    expect(s.retrieval).toEqual({ recall: 0.75, mrr: 0.75, graded: 2 });
    expect(s.cost.totalUsd).toBeCloseTo(0.014);
    expect(s.cost.usdPerCase).toBeCloseTo(0.014 / 3);
    expect(s.cost.p50Ms).toBe(5000);
    expect(s.cost.p95Ms).toBe(8000);
    expect(s.toolCallsPerCase).toBe(1);
  });

  it("does not divide by zero when every case is a refusal", () => {
    const s = summarize([refusalCase("r1", true), refusalCase("r2", true)]);
    expect(s.means).toEqual({
      faithfulness: 0,
      answerRelevancy: 0,
      contextPrecision: 0,
    });
    expect(s.refusalAccuracy).toBe(1);
    expect(s.scored).toBe(0);
  });

  it("passes both accuracy checks at 95% and fails them below 95%", () => {
    const cases = [
      wronglyRefused("miss"),
      ...Array.from({ length: 19 }, (_, i) => answered(`a${i}`, 0.9, 0.9, 0.9)),
    ];

    expect(summarize(cases).passed).toBe(true);
    expect(summarize(cases.slice(0, 19)).failures).toEqual([
      "refusalAccuracy",
      "citationAccuracy",
    ]);
  });
});
