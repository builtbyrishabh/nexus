import { APICallError, embed } from "ai";
import { MockEmbeddingModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";

import { withRetrievalSpend } from "~/server/evals/cost";

/** An embedding model whose first `failures` attempts fail with a retryable error. */
function embeddingModel(failures: number, cost = "0.25") {
  return new MockEmbeddingModelV4({
    doEmbed: async () => {
      if (failures-- > 0) {
        throw new APICallError({
          message: "provider unavailable",
          url: "https://gateway.test",
          requestBodyValues: {},
          isRetryable: true,
        });
      }
      return {
        embeddings: [[1]],
        providerMetadata: { gateway: { cost } },
        warnings: [],
      };
    },
  });
}

describe("withRetrievalSpend", () => {
  it("bills reported costs and counts failed attempts as unknown, including retries", async () => {
    const { spend } = await withRetrievalSpend(async () => {
      await embed({ model: embeddingModel(1), value: "q", maxRetries: 0 }).catch(() => undefined);
      await embed({ model: embeddingModel(1), value: "q", maxRetries: 1 });
      await embed({ model: embeddingModel(0), value: "q" });
    });

    expect(spend).toEqual({ costUsd: 0.5, missingCostCalls: 2 });
  });
});
