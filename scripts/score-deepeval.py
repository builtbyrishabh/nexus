"""Score the exported Nexus answers and write an aggregate Markdown report."""

from argparse import ArgumentParser
import json
import os
from pathlib import Path
from statistics import mean

from deepeval import evaluate
from deepeval.evaluate import AsyncConfig, CacheConfig, DisplayConfig
from deepeval.metrics import (
    AnswerRelevancyMetric,
    ContextualPrecisionMetric,
    FaithfulnessMetric,
)
from deepeval.models import LocalModel
from deepeval.test_case import LLMTestCase


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    parser.add_argument("summary", type=Path)
    args = parser.parse_args()
    report = json.loads(args.report.read_text(encoding="utf-8"))

    model = LocalModel(
        model=report["judgeModel"],
        api_key=os.environ["AI_GATEWAY_API_KEY"],
        base_url="https://ai-gateway.vercel.sh/v1",
        temperature=1,
        timeout=60,
        generation_kwargs={"reasoning_effort": "low", "response_format": {"type": "json_object"}},
    )
    metrics = [
        FaithfulnessMetric(model=model, include_reason=False),
        AnswerRelevancyMetric(model=model, include_reason=False),
        ContextualPrecisionMetric(model=model, include_reason=False),
    ]
    cases = [
        LLMTestCase(
            name=case["id"],
            input=case["question"],
            actual_output=case["answer"],
            expected_output=case["reference"],
            retrieval_context=case["passages"],
        )
        for case in report["cases"]
    ]
    result = evaluate(
        test_cases=cases,
        metrics=metrics,
        async_config=AsyncConfig(max_concurrent=4),
        cache_config=CacheConfig(use_cache=False, write_cache=False),
        display_config=DisplayConfig(print_results=False, show_indicator=False),
    )

    rows = [
        "### DeepEval",
        "",
        f"{len(cases)} answerable cases · advisory scores",
        "",
        "| Metric | Mean | Cases meeting cutoff | Cutoff |",
        "| --- | ---: | ---: | ---: |",
    ]
    for metric in metrics:
        scores = [
            grade.score
            for case in result.test_results
            for grade in case.metrics_data or []
            if grade.name == metric.__name__ and grade.score is not None
        ]
        if not scores or len(scores) != len(cases):
            raise RuntimeError(f"Incomplete DeepEval scores for {metric.__name__}")
        passed = sum(score >= metric.threshold for score in scores)
        rows.append(
            f"| {metric.__name__} | {mean(scores):.1%} | {passed}/{len(scores)} | {metric.threshold:.0%} |"
        )

    args.summary.write_text("\n".join(rows) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
