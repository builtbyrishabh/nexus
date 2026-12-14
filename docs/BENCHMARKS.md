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

One full run on [`852a2b2`](https://github.com/builtbyrishabh/nexus/commit/852a2b2) using numbered citations. Mastra and DeepEval 4.3.7 graded the same 29 answerable outputs with GPT-6 Luna. DeepEval used the golden-set notes as short references for contextual precision.

| Metric | Nexus eval | DeepEval |
| --- | ---: | ---: |
| Faithfulness | 95.3% | 98.4% |
| Answer relevancy | 73.9% | 89.4% |
| Context precision | 97.8% | 94.5% |
| Refusal accuracy | 97.2% (35/36) | — |
| Citation accuracy | 100% (36/36) | — |
| Recall@5 (first search) | 78.2% | — |
| Cost per message | $0.00044 | — |
| Gate at the current thresholds | **Pass** | Advisory |

The Nexus gate requires 70% faithfulness, 70% answer relevancy, 60% context precision, 95% refusal accuracy, and 95% citation accuracy. The one refusal miss in this run concerned advice about when to hire a CFO.

The scorers apply different rubrics. Their scores are most useful when comparing changes within the same rubric. [Mastra's rubric](https://mastra.ai/reference/evals/answer-relevancy) · [DeepEval's rubric](https://deepeval.com/docs/metrics-answer-relevancy)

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
pnpm eval              # agent and Mastra judge, with per-case scores, cost and latency
pnpm eval --retrieval  # retrieval only, with recall@5 and MRR
```

To reproduce the DeepEval comparison locally, export `AI_GATEWAY_API_KEY` and use a temporary directory for the answers and Python environment.

```bash
eval_dir=$(mktemp -d)
pnpm eval --report "$eval_dir/cases.json"
python3 -m venv "$eval_dir/venv"
"$eval_dir/venv/bin/python" -m pip install -r scripts/deepeval-requirements.txt
repo_dir=$PWD
(cd "$eval_dir" && DEEPEVAL_TELEMETRY_OPT_OUT=1 \
  "$eval_dir/venv/bin/python" "$repo_dir/scripts/score-deepeval.py" cases.json deepeval.md)
cat "$eval_dir/deepeval.md"
```

The [GitHub Eval workflow](https://github.com/builtbyrishabh/nexus/actions/workflows/eval.yml) runs both scorers on relevant pull requests and publishes their aggregate scores. The eval needs a populated database and a gateway key. See [Run locally](https://github.com/builtbyrishabh/nexus#run-locally) for setup.
