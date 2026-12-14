# Nexus architecture

Nexus is an authenticated React chatbot for asking grounded questions about an ingested creator catalog. It uses Mastra for the agent loop and conversation memory, AI SDK for the browser transport, and Postgres for content and vectors.

The rule for this architecture is simple: use native library behavior for chat, and own code only where the product needs custom retrieval or timestamp citations.

## Request path

```text
React useChat
    -> POST /api/chat
    -> Clerk auth + request validation + thread ownership
    -> Mastra handleChatStream
    -> nexusAgent
       -> native Memory (recall and persistence)
       -> searchCreatorCatalog when catalog evidence is needed
          -> hybrid retrieve -> RRF -> strict rerank -> neighbors
    -> AI SDK UIMessage stream
    -> React citation renderer
```

The client sends the newest `UIMessage` and a client-minted UUID thread ID. The server accepts only its text content and ID, stripping client metadata and rejecting tool parts before forwarding a native `UIMessage`. It never accepts a user ID from the browser: the authenticated resource ID comes from Clerk, and existing thread ownership is verified before the agent runs.

The route does not recall history, assemble model messages, control tool phases, translate stream events, or persist turns. Mastra memory and `handleChatStream` own those responsibilities.

## Agent behavior

`nexusAgent` owns one system prompt, one model, one `Memory`, and one search tool.

- Search is optional. Greetings and ordinary conversation can be answered directly.
- The 30-step native loop remains available. Creator-catalog questions start with one focused
  search, and the agent may make additional focused searches when they materially improve coverage
  or resolve ambiguity. Ordinary conversation does not require search.
- Catalog claims must come from returned evidence.
- Answers lead with a concise synthesis by default instead of walking through evidence chunks.
- Stored source author and title metadata let the model attribute a view without guessing or
  imitating the creator; a missing author is never inferred from the title or question.
- Missing evidence is handled by the system prompt. There is no exact refusal sentence in code.
- Memory sends the latest 20 messages to the model, bounding context cost while the full thread remains persisted.
- Mastra generates thread titles natively from the first turn.

## Retrieval

The search tool accepts:

```ts
{ query: string; creatorHandle?: string }
```

Retrieval filters candidates to the user's library and the public creator catalog, with an optional
creator filter. Dense search requires pgvector 0.8+ and uses transaction-local HNSW settings
(`iterative_scan = strict_order`, `ef_search = 100`) to continue past inaccessible chunks while
preserving distance order. Sparse search runs concurrently with dense search.

The fixed retrieval pipeline is:

```text
dense top-20 + sparse top-20
    -> reciprocal rank fusion (k=60)
    -> cross-encoder rerank
    -> top-5
    -> adjacent chunk expansion
```

Reranking is strict: provider failure fails the search instead of silently changing retrieval behavior.

## Citations

Search returns structured tool output:

```ts
type CatalogEvidence = {
  n: number;          // unique within the answer, from 1 to 999
  citationId: string; // stable chunk ID
  text: string;       // model-ready context + source text
  rawText: string;    // exact source text
  context?: string;   // generated retrieval context, never presented as a quote
  title: string;
  author: string | null;
  url: string;        // timestamp deep link when available
  startSec?: number;
  timestamp?: string;
};
```

The model receives numbered evidence with its title, author, timestamp, and text. Mastra filters
earlier search results from the provider prompt and strips citation markers from recalled assistant
text. It keeps the original tool output and answer text in memory.

The model cites claims inline as `[2]` or `[2][5]`. Each assistant message resolves numbers against its
own completed search results. Chips use first-mention order and omit unresolved markers. Selecting
a chip snapshots the answer’s cited evidence for the current thread. The desktop panel groups
moments by video and supports inline YouTube playback. The phone sheet links out. Both quote
`rawText` verbatim. Generated `context` stays in the tool output. Native AI SDK tool parts carry
the same evidence during streaming and after reload.

## Ingestion

Ingestion remains an offline pipeline:

```text
YouTube source
    -> transcript or AssemblyAI fallback
    -> timestamped chunks
    -> contextual retrieval blurbs
    -> embeddings + tsvector
    -> Postgres upsert
```

The query path never performs ingestion work. Transcript provenance and content hashes make repeated ingestion safe and avoid repeating paid work.

## Evals

`pnpm eval` calls the registered production agent with the same tool and 30-step limit used by chat. It reads evidence from the agent's structured tool results and runs Mastra's faithfulness, answer relevancy, and context precision scorers.

The eval judges whether the answer declined to make an unsupported catalog claim. Only an uncited answer can count as a refusal. Answerable cases must emit at least one citation marker. Every marker must resolve to evidence returned by the production tool. In every case, including refusals, a bracketed integer or integer list in prose fails validation unless it is a single marker from `[1]` to `[999]`. A lone number of four or more digits, such as `[2023]`, reads as prose. The eval and the answer UI walk the same GFM Markdown tree that Streamdown renders, so markers in Markdown code, links, autolinks, HTML blocks, and footnotes are never citations, and the UI turns exactly the markers the eval counted into chips. The metric checks citation validity (syntax and source resolution), not whether the cited source supports the claim; faithfulness covers that.

Each answerable case lists the transcript moments that hold its answer. The eval scores the agent's first search against them (recall@5 and MRR, ±30 s), and `pnpm eval --retrieval` scores `retrieve()` alone on the golden queries, with no agent and no judge. Every case also reports the billed production cost (agent steps from `providerMetadata.gateway.cost`, plus rerank and embedding through AI SDK telemetry), tokens, searches, and latency. Judge calls are not included. Latency includes database round trips, so compare it only between runs from the same machine.

In CI, `.github/workflows/eval.yml` runs `pnpm eval` when a pull request touches retrieval, the agent, the evals, citations or model routing, and comments the scores on the pull request. Answers come from the production model. The judge runs on the CI ChatGPT subscription login (the one PR screenshots use, see `docs/pr-screenshots.md`): `EVAL_CODEX_BASE_URL` points it at `codex-credential-proxy.py`, and without it the judge goes through the AI Gateway as before. It also needs the repository secrets `EVAL_DATABASE_URL` (a database holding the eval user's library), `EVAL_USER_ID` and `AI_GATEWAY_API_KEY`. It is not a required check.

## Custom code we keep

1. Transcript loading, timestamped chunking, and ingestion skip gates.
2. Contextual retrieval blurbs.
3. Hybrid retrieval, RRF, strict reranking, and neighbor expansion.
4. Stable chunk-ID citation parsing and rendering.
5. Authentication and thread ownership at the HTTP boundary.

Agent looping, memory, title generation, streaming, tool persistence, and UI message transport remain library-native.

## References

- [Mastra agents and memory](https://mastra.ai/docs/agents/overview)
- [Mastra AI SDK integration](https://mastra.ai/docs/frameworks/agentic-uis/ai-sdk)
- [Vercel AI SDK chatbot guide](https://ai-sdk.dev/docs/ai-sdk-ui/chatbot)
- [Anthropic Contextual Retrieval](https://www.anthropic.com/engineering/contextual-retrieval)

## Observability

PostHog is optional: without `NEXT_PUBLIC_POSTHOG_KEY`, nothing is sent and the browser SDK never loads; server modules may still load. The browser sends directly to `NEXT_PUBLIC_POSTHOG_HOST` using localStorage persistence for stable device and user IDs, with no cookies or person properties. The documented `module.no-external` entry bundles only exception autocapture and Web Vitals; no remote scripts load. Pageviews follow history changes. Clicks, replay, console errors, surveys, site apps and feature flags are disabled. Clerk identity contains only the user ID. Identity synchronization reads the SDK’s persisted state, avoids repeated identification of the same user across reloads, and resets on sign-out or an account switch.

One Zod registry allows six application events: accepted/finished chat turns, started/finished imports, answer copies and opened citations. It strips unknown properties. Chat callbacks use Mastra's lifecycle and the original request abort signal, with no telemetry deadline. Import events follow Workflow acceptance or committed terminal status; reporting failures cannot retry paid work. Environment and release tags come from Vercel's public system variables when available.

Both SDKs share a fail-closed property allowlist in `before_send` for every event: schema-owned application fields, required transport identity, basic browser/device and page analytics, Web Vitals metrics, and anonymous identity linking. Unknown keys, campaign and search properties (including `$session_entry_*` and `$initial_*`), and all `$set`/`$set_once` person properties are dropped. Every event sets `$geoip_disable` so PostHog does not derive location from the client IP. For identified users, PostHog still copies the allowed browser, device and scrubbed URL fields onto the person profile at ingestion. Allowed URLs are scrubbed recursively to remove credentials, query strings and fragments. Exceptions keep only types, stack frames without source context, fixed source/code, digest and basic SDK properties; messages, values, causes and arbitrary metadata are dropped. Do not add prompts, answers, transcripts, user profiles or raw error text to events. CSP remains report-only with the ingestion host added to `connect-src`; CSP reports are not sent to PostHog because they bypass this filter.

A module-scoped node client sends immediately with a 2-second request timeout and no retries. Request handlers schedule delivery with Next's `after()`; durable Workflow steps await delivery. `onRequestError` awaits delivery directly without request-scoped APIs. During a PostHog outage, server error responses and the final import step wait at most that 2-second request timeout. This wait is deliberate: Vercel can freeze functions before an un-awaited send finishes. Next 15.5 may not await page-render error hooks on Vercel, so server delivery can be lost; the client recovery boundary also reports these failures. Source maps and LLM tracing are follow-up work.
