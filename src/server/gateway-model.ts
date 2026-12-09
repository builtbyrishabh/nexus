import { defaultSettingsMiddleware, gateway, wrapLanguageModel } from "ai";

/**
 * Allowed AI Gateway providers per model, cheapest first (gateway pricing, 2026-12-08).
 * The gateway tries them in this order and never routes to a provider outside the list.
 * particle is last: it bills 2x during 09:00–01:30 UTC, which erases its discount most of the day.
 */
const CHEAPEST_PROVIDERS: Record<string, string[]> = {
  "zai/glm-5.3-flash": ["relace", "pareto", "novita", "deepinfra", "particle"],
};

/**
 * A gateway language model restricted to its cheapest providers when we've pinned a list
 * for it. Wrapping the model (not each call) means every user of it — agent turns, memory
 * title generation, ingestion — gets the same routing.
 */
export function gatewayModel(modelId: string) {
  const providers = CHEAPEST_PROVIDERS[modelId];
  if (!providers) return gateway(modelId);
  return wrapLanguageModel({
    model: gateway(modelId),
    middleware: defaultSettingsMiddleware({
      settings: { providerOptions: { gateway: { only: providers, order: providers } } },
    }),
  });
}
