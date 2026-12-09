import { embed } from "ai";
import { MockEmbeddingModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";

import { withRetrievalSpend } from "~/server/evals/cost";

function embeddingModel(cost?: string) {
  return new MockEmbeddingModelV4({
    doEmbed: async () => {
      if (cost === undefined) throw new Error("provider unavailable");
      return {
        embeddings: [[1]],
        providerMetadata: { gateway: { cost } },
        warnings: [],
      };
    },
  });
}

describe("withRetrievalSpend", () => {
  it("bills reported costs and counts a failed call as unknown", async () => {
    const { spend } = await withRetrievalSpend(async () => {
      await embed({ model: embeddingModel(), value: "q", maxRetries: 0 }).catch(() => undefined);
      await embed({ model: embeddingModel("0.25"), value: "q" });
    });

    expect(spend).toEqual({ costUsd: 0.25, missingCostCalls: 1 });
  });
});
