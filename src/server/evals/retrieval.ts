import type { CatalogEvidence } from "~/server/domain/citations";

/** A transcript moment a good answer should draw on: a YouTube video and a chunk start time. */
export type ExpectedEvidence = { videoId: string; startSec: number };

/** How far a retrieved chunk may start from an expected moment and still count as a hit. */
const EVIDENCE_TOLERANCE_SEC = 30;

export type RankScores = {
  /** Share of expected moments found anywhere in the ranking. */
  recall: number;
  /** 1 / rank of the first hit, or 0 when nothing expected was retrieved. */
  reciprocalRank: number;
};

function isHit(
  evidence: Pick<CatalogEvidence, "url" | "startSec">,
  moment: ExpectedEvidence,
): boolean {
  return (
    evidence.startSec !== undefined &&
    new URL(evidence.url).searchParams.get("v") === moment.videoId &&
    Math.abs(evidence.startSec - moment.startSec) <= EVIDENCE_TOLERANCE_SEC
  );
}

/** Score one ranked evidence list against the moments a case expects. */
export function rankScores(
  ranked: readonly Pick<CatalogEvidence, "url" | "startSec">[],
  expected: ExpectedEvidence[],
): RankScores {
  const found = expected.filter((moment) =>
    ranked.some((evidence) => isHit(evidence, moment)),
  ).length;
  const firstHit = ranked.findIndex((evidence) =>
    expected.some((moment) => isHit(evidence, moment)),
  );
  return {
    recall: found / expected.length,
    reciprocalRank: firstHit === -1 ? 0 : 1 / (firstHit + 1),
  };
}
