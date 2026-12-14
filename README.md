<div align="center">
  <img src="public/nexus-logo.png" alt="Nexus logo" width="104" />
  <h1>Nexus</h1>
  <p><strong>Ask a creator's entire catalog. Get grounded answers with proof.</strong></p>
  <p>
    Nexus turns long-form YouTube content into a searchable knowledge base, then answers questions
    with citations that deep-link to the exact moment each claim came from.
  </p>
  <p>
    <a href="https://nexus.rishabhjadoun.com"><strong>Live demo</strong></a>
    ·
    <a href="docs/ARCHITECTURE.md">Architecture</a>
    ·
    <a href="docs/DESIGN.md">Product design</a>
    ·
    <a href="docs/BENCHMARKS.md">Benchmarks</a>
    ·
    <a href="CONTRIBUTING.md">Contributing</a>
  </p>
  <p>
    <img alt="Next.js" src="https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white" />
    <img alt="Mastra" src="https://img.shields.io/badge/Agent-Mastra-7C3AED" />
    <img alt="Postgres" src="https://img.shields.io/badge/Postgres-pgvector-4169E1?logo=postgresql&logoColor=white" />
  </p>
</div>

![Nexus answering a creator-catalog question with timestamped citations](docs/assets/issue-39/chat-citations-desktop.png)

## Why Nexus

Creator knowledge is usually trapped inside hours of video. Generic chat tools can summarize a
transcript, but they make it difficult to verify where an answer came from. Nexus is built around
the opposite contract: retrieve first, answer from evidence, and make every citation inspectable.

- **Grounded answers** — claims come from the authenticated user's ingested catalog.
- **Timestamp citations** — each source opens the relevant YouTube moment.
- **Hybrid retrieval** — dense vector search and Postgres full-text search are fused and reranked.
- **Context-aware chunks** — retrieval blurbs preserve the meaning that isolated transcript slices lose.
- **Durable conversations** — Mastra owns memory, tool calls, persistence, and thread titles.
- **Private by default** — Clerk authentication and server-side ownership checks scope data to its user.

## How it works

```text
YouTube channel
  → timestamped transcripts
  → contextual chunks + embeddings
  → Postgres full-text + pgvector search
  → reciprocal-rank fusion + reranking
  → neighboring context
  → Mastra agent
  → streamed answer + exact source moments
```

The web client sends only the newest message and thread ID. The server authenticates the request,
verifies thread ownership, and hands the turn to the Mastra agent. When catalog evidence is needed,
the agent calls one search tool whose output drives both the answer and the citation UI.

## Stack

| Layer | Technology |
| --- | --- |
| App | Next.js 15, React 19, TypeScript, Tailwind CSS |
| AI | Mastra, Vercel AI SDK, AI Gateway |
| Retrieval | pgvector, Postgres full-text search, RRF, cross-encoder reranking |
| Data | Postgres, Drizzle ORM |
| Auth | Clerk |
| Ingestion | YouTube transcripts, AssemblyAI fallback, Workflow DevKit |
| Quality | Vitest, TypeScript, Mastra evals |

## Run locally

### 1. Install

```bash
git clone https://github.com/builtbyrishabh/nexus.git
cd nexus
pnpm install
cp .env.example .env.local
```

### 2. Configure

At minimum, add a Postgres connection, Clerk keys, and an AI Gateway key to `.env.local`. The database
must support the `vector` extension.

```bash
pnpm db:setup
pnpm db:push
```

### 3. Start

```bash
pnpm dev
```

Open [localhost:3000](http://localhost:3000), sign in, open **Sources**, and import a YouTube
channel. Sources imported in the app are attached to the signed-in user's private library. Once the
import completes, open **Chats** and ask a question.

For development or catalog maintenance, the CLI can ingest canonical source data directly:

```bash
pnpm ingest --channel @creator
```

CLI ingestion does not attach sources to a Clerk user, so those sources do not appear in a user's
library unless ownership is assigned separately. Use the Library page (`/sources`) for the normal product flow.

AssemblyAI transcription is an opt-in fallback for videos without captions. Set
`TRANSCRIBE_FALLBACK=true` only when you intend to use it.

For hosted imports, set `SUPADATA_API_KEY` on the server. Nexus requests existing
timestamped captions with Supadata's `mode=native` (one API credit per video);
it does not request Supadata AI transcription. When YouTube's free oEmbed lookup
can't supply a video's title or author (it refuses videos with embedding disabled),
Nexus asks Supadata's metadata endpoint, which costs one more credit for that video.
Without a key, local runs fetch captions and that fallback metadata directly from YouTube. Keep
`TRANSCRIBE_FALLBACK=false` on Vercel while YouTube blocks its audio downloads.

To import from the current Chrome tab, run `pnpm extension:build` and load
`generated/chrome-extension` from Chrome's **Extensions → Developer mode →
Load unpacked** screen. Open a YouTube video or channel, then click **Open in
Nexus**. Sources uses your Nexus web session and confirms the target and account.
For channels, Chrome discovers the latest new videos, skips all videos already
accessible in your library, and lets you choose how many fit in your remaining slots.
The selected list stays fixed: videos without captions are reported without backfilling.

Chrome captures timed captions one video at a time; Nexus acknowledges each upload
only after Workflow durably accepts it. Accepted captions keep indexing if Chrome
closes. Use **Resume capture** for waiting videos or **Retry failed videos** to
recapture failures. Resume costs no daily import allowance; a new batch or explicit
failed-item retry uses one. Missing or outdated extensions ask you to update/reload,
while preserving the saved job. Browser jobs never call a server caption, metadata,
audio or transcription provider. Contextualization and embedding still use your
configured AI providers after acceptance.

Set `NEXUS_EXTENSION_ORIGIN` when building the extension for a local or preview
Nexus deployment (include its port). External messages accept only that exact origin.
Caption acquisition adapts Defuddle's MIT-licensed IOS client and track selection;
the complete notice is retained in the source and built worker. The unofficial
YouTube client may need maintenance when YouTube changes it. Captures are bounded
to 25 seconds and 1 MB of JSON with up to 10,000 timed segments.

Browser copies are private and immutable per uploader. Their real YouTube IDs remain
separate from canonical CLI/server copies and other users' uploads. Removing a source
revokes membership and frees capacity while retaining its uploader identity.

`LIBRARY_VIDEO_LIMIT` defaults to 10 non-shared YouTube videos per user. Raise it in
your self-hosted server environment and restart to allow a larger library. Shared
catalog videos do not consume slots. Both web and browser imports check the limit
before admission and before indexing/attachment; simultaneous in-flight imports can
slightly exceed it. Existing libraries remain readable and removable at the limit.

This schema change needs Postgres 15+ and `pnpm db:push` on **each database before you
deploy the new code**: it adds `uploader_id` and browser `input_mode`, and replaces the old
source identity pair with the single `(kind, external_id, uploader_id) NULLS NOT DISTINCT`
constraint. When it asks whether to truncate `Nexus_source`, answer **No**: existing rows are
already unique. Every later `db:push` drops and re-creates that same constraint (drizzle-kit
cannot read `NULLS NOT DISTINCT` back). That is harmless on small tables, but the constraint
is briefly missing while it is rebuilt, so run later pushes outside imports. The new code
cannot read the old schema; old deployments can still serve chat but cannot import until they
are replaced. Before that first push and deploy, let running imports finish (no queued or
processing jobs): a running import stays on the build that started it, and that build still
writes the old source identity.

## Quality checks

```bash
pnpm typecheck
pnpm test
pnpm build
```

`pnpm eval` runs the production agent against grounded-answer cases and scores faithfulness, answer
relevancy, context precision, refusals, citations, and retrieval recall, next to cost and latency per case.
`pnpm eval --retrieval` scores retrieval alone for about $0.002 a case.
Pull requests that change the answer path run the eval in CI and get the scores as a comment.
Latest results: [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Pre-launch limits

- Each library allows 10 non-shared YouTube videos by default (`LIBRARY_VIDEO_LIMIT`; see [Run locally](#run-locally)).

- Chat requests are limited to 8,000 text characters and the latest 20 messages are sent to the model.
- Signed-out visitors use the public demo: they chat with the shared catalog without an account, at
  20 messages per browser and 1,000 across all guests per UTC day. Importing needs an account.
- Each user may send 100 chat messages and start 3 imports or retries per UTC day. These per-user limits do not
  replace provider budgets or an edge-level global rate limit.
- Imports embed and contextualize transcript chunks, so they can incur AI provider charges even when
  paid transcription fallback is disabled.
- Before deploying, run `pnpm db:setup && pnpm db:push` against the production database, configure
  Clerk and provider credentials, set provider spending limits, and smoke-test one signed-in import
  and cited chat response.

## Architecture

The key design rule is simple: use native library behavior for chat and own custom code only where
the product needs differentiated retrieval or verifiable citations. The full request path, data
contracts, retrieval pipeline, and tradeoffs live in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License

[MIT](LICENSE) © 2026 Rishabh Singh.

Creator images in `public/creators/` belong to their owners and are excluded from the MIT license.
