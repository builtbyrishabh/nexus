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

The search tool accepts one input:

```ts
{ query: string }
```

It always searches the full ingested catalog. There is no creator scope, request context, or rerank toggle.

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
  citationId: string; // stable chunk ID
  text: string;       // model-ready context + source text
  rawText?: string;   // exact source text; absent on older persisted payloads
  context?: string;   // generated retrieval context, never presented as a quote
  title: string;
  author?: string | null; // absent only on citation payloads persisted before attribution shipped
  url: string;        // timestamp deep link when available
  startSec?: number;
  timestamp?: string;
};
```

The agent cites a claim as `[cite:<citationId>]`. The React client builds one registry from completed
`searchCreatorCatalog` tool parts across the conversation. Each answer resolves only the IDs it
actually cites, renders compact numbered controls, and shows a deduplicated Sources footer grouped
by video. Selecting either opens the cited moment in an on-demand right drawer on desktop or bottom
sheet on mobile.

The detail view quotes only `rawText`. Generated `context` is labeled separately, and older payloads
without `rawText` show that the transcript excerpt is unavailable instead of presenting combined
model evidence as a quote.

Because tool calls and results are native AI SDK message parts persisted by Mastra, citations use the same path while streaming and after reload. There is no parallel `data-citations` protocol.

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

Unsupported-answer behavior is judged semantically. The eval checks whether the answer declined to make an unsupported catalog claim; it does not compare against a required sentence. Answerable cases must also emit at least one citation marker, and every marker must resolve to evidence returned by the production tool.

## Telemetry

PostHog is the single analytics, error-tracking, and Web Vitals platform. It is optional: without `NEXT_PUBLIC_POSTHOG_KEY` nothing loads and every capture is a no-op.

- **Events.** `src/lib/telemetry/events.ts` is the one registry of product event names and the only properties each may carry; anything else is stripped before sending. Authoritative outcomes (`chat_message_accepted`, `chat_answer_finished`, imports) are captured on the server with `posthog-node`; intent the browser alone sees (copy, stop, retry, citations) goes through `track()`. Events carry opaque IDs (`thread_id`, `turn_id` = the user message ID, `import_id`) and never prompts, answers, transcripts, or tool payloads.
- **Identity.** The person is the opaque Clerk user ID, reset on sign-out. No email or name.
- **Errors.** `instrumentation.ts` reports uncaught server errors, `posthog-js` autocaptures browser exceptions, and both error boundaries report what they catch. Chat stream failures, tRPC 5xx, and import failures are captured where they are handled.
- **Privacy.** Session replay and click autocapture are off, and the browser SDK respects Do Not Track (server events still send under the Clerk ID). App URLs lose their query string before sending, so user text can't ride along in one even though today's URLs carry only opaque IDs. Payloads that Drizzle and the AI SDK embed in error messages are redacted in known formats only.
- **Transport.** The browser sends straight to the PostHog host, not through a rewrite, so Clerk cookies and full page URLs never reach PostHog in request headers. Route Handler errors flush before the hook returns, since `after()` can't keep the function alive there. Every event is tagged with `environment` and `release` (the deployed git SHA).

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
