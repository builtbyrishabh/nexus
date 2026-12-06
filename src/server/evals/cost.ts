import { AsyncLocalStorage } from "node:async_hooks";
import { registerTelemetry, type ProviderMetadata } from "ai";

/** USD the AI Gateway billed for one call, reported as a decimal string in its provider metadata. */
export function gatewayCost(metadata: ProviderMetadata | undefined): number {
  return Number(metadata?.gateway?.cost ?? 0);
}

const retrievalSpend = new AsyncLocalStorage<{ usd: number }>();

// Retrieval calls `rerank` and `embed` deep inside the agent's tool. The AI SDK's telemetry hook
// reports their billed cost, and AsyncLocalStorage credits it to the case that started the call,
// even while cases run in parallel. Registered once, when the eval loads this module.
registerTelemetry({
  onEnd(event) {
    const spend = retrievalSpend.getStore();
    if (
      spend &&
      "operationId" in event &&
      (event.operationId === "ai.rerank" || event.operationId === "ai.embed")
    ) {
      spend.usd += gatewayCost(event.providerMetadata);
    }
  },
});

/** Run `fn` and report the rerank and embedding spend it caused. */
export async function withRetrievalSpend<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; retrievalUsd: number }> {
  const spend = { usd: 0 };
  const result = await retrievalSpend.run(spend, fn);
  return { result, retrievalUsd: spend.usd };
}
