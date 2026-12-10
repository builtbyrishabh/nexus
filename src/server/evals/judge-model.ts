import { createOpenAI } from "@ai-sdk/openai";
import { gateway } from "ai";

import { env } from "~/env";

/**
 * The Codex backend behind a ChatGPT subscription speaks the Responses API, but only stateless
 * and streamed. Force both, and fold a stream the SDK didn't ask for back into the final
 * `response.completed` payload, which is the plain JSON response it expects.
 */
export const codexFetch: typeof fetch = async (input, init) => {
  const body = JSON.parse(String(init?.body)) as { stream?: boolean };
  const wantsStream = body.stream === true;
  const response = await fetch(input, {
    ...init,
    body: JSON.stringify({ ...body, store: false, stream: true }),
  });
  if (wantsStream || !response.ok) return response;

  const completed = (await response.text())
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice(6)) as { type?: string; response?: unknown })
    .find((event) => event.type === "response.completed");
  if (!completed) throw new Error("Codex stream ended without response.completed");
  return Response.json(completed.response);
};

/**
 * The eval judge. With EVAL_CODEX_BASE_URL set (CI, through codex-credential-proxy.py) it runs
 * on the ChatGPT subscription; otherwise through the AI Gateway. Never the production path.
 */
export function judgeModel() {
  if (!env.EVAL_CODEX_BASE_URL) return gateway(env.EVAL_MODEL);
  // The proxy adds the subscription login; the key only satisfies the provider.
  const codex = createOpenAI({
    baseURL: env.EVAL_CODEX_BASE_URL,
    apiKey: "codex-proxy",
    fetch: codexFetch,
  });
  return codex.responses(env.EVAL_MODEL.replace(/^openai\//, ""));
}
