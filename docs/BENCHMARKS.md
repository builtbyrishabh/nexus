# Benchmarks

How well Nexus answers, what each answer costs, and how to rerun the numbers yourself.

## Setup

- **Corpus:** Alex Hormozi's public YouTube catalog, 47 videos.
- **Golden set:** 36 cases (29 answerable, 7 that must be declined), including near-miss
  refusals, two-video questions and follow-ups. Each answerable case lists the transcript
  moments (±30 s) that contain the answer.
- **Production path:** `zai/glm-5.3-flash` for answers, `openai/text-embedding-3-small` for
  embeddings, `cohere/rerank-v5-fast` for reranking, hybrid retrieval (pgvector + Postgres
  full-text, RRF, rerank).
- **Judge:** `openai/gpt-6-luna` scores faithfulness, answer relevancy and context precision.
  Judge cost is excluded from $/message.

## Results (December 2026)

Full eval, 36 cases, with #63 (eval harness) and #64 (refusals + rerank floor) on rerank v5-fast:

| Metric | Score |
| --- | --- |
| Faithfulness | 94.2% |
| Answer relevancy | 71.6% |
| Context precision | 95.4% |
| Refusal accuracy | 100% |
| Citation accuracy | 100% |
| Recall@5 (first search) | 81.6% |
| Cost per message | $0.0005 |
| Gate | **PASS** |

## How we got here

Each row was measured against the previous production path.

| Change | What moved |
| --- | --- |
| Numbered `[n]` citations (#74), 21 cases | Citation accuracy 88.9% → 100%, faithfulness 84.1% → 92.6%, refusal accuracy 90.5% → 95.2% |
| Plain refusals, rerank floor 0.45 → 0.30 (#64), 36 cases | Refusal accuracy 92.6% → 100%, recall@5 68.9% → 81.6%, gate FAIL → PASS |
| Cheapest GLM providers (#69) | GLM 5.3 Flash billed at $0.04 / $0.08 per 1M tokens instead of $0.15 / $0.50 |
| Rerank v3.5 → v5-fast (#70) | Same quality; rerank $0.0020 → $0.0001 per search; message $0.0045 → $0.0005 |

## Limits

- Runs are single or double, not averages over many seeds. Between-run spread is about ±3 points
  on faithfulness and relevancy (see #63).
- Expected evidence was found with the current retriever, so recall is best used to compare runs,
  not as an absolute score.
- Latency (p50 ≈ 11 s per message on the eval) was measured from a laptop and includes database
  round trips.

## Reproduce

```bash
pnpm eval              # full eval: agent + judge, prints scores, cost and latency per case
pnpm eval --retrieval  # retrieval only (recall@5, MRR), no agent or judge, about $0.05
```

The eval needs a populated database and an `AI_GATEWAY_API_KEY`; see the README's
[Run locally](../README.md#run-locally) section.
