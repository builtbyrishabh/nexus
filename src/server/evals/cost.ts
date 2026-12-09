import { AsyncLocalStorage } from "node:async_hooks";
import { registerTelemetry, type ProviderMetadata } from "ai";

import type { CaseCost } from "~/server/evals/summary";

type Spend = Pick<CaseCost, "costUsd" | "missingCostCalls">;
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** Accumulate the Gateway's billed cost or count the call if its cost is unknown. */
export function recordGatewayCost(spend: Spend, metadata: ProviderMetadata | undefined) {
  const cost = metadata?.gateway?.cost;
  const usd = typeof cost === "string" && decimal.test(cost) ? Number(cost) : NaN;
  if (Number.isFinite(usd) && usd >= 0) {
    spend.costUsd += usd;
  } else {
    spend.missingCostCalls++;
  }
}

const retrievalSpend = new AsyncLocalStorage<Spend>();

/** The spend of the case running this retrieval call, if the call is one we bill to it. */
function retrievalSpendFor(event: object): Spend | undefined {
  const spend = retrievalSpend.getStore();
  return spend &&
    "operationId" in event &&
    (event.operationId === "ai.rerank" || event.operationId === "ai.embed")
    ? spend
    : undefined;
}

// Retrieval calls `rerank` and `embed` deep inside the agent's tool. The AI SDK's telemetry hook
// reports their billed cost, and AsyncLocalStorage credits it to the case that started the call,
// even while cases run in parallel. Each call counts as unknown from its start until its cost
// arrives, so a call that fails and never reports a cost still marks the total partial.
// Registered once, when the eval loads this module.
registerTelemetry({
  onStart(event) {
    const spend = retrievalSpendFor(event);
    if (spend) spend.missingCostCalls++;
  },
  onEnd(event) {
    const spend = retrievalSpendFor(event);
    if (spend && "providerMetadata" in event) {
      spend.missingCostCalls--;
      recordGatewayCost(spend, event.providerMetadata);
    }
  },
});

/** Track billed and unreported costs for rerank and embedding calls made within `fn`. */
export async function withRetrievalSpend<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; spend: Spend }> {
  const spend = { costUsd: 0, missingCostCalls: 0 };
  const result = await retrievalSpend.run(spend, fn);
  return { result, spend };
}
