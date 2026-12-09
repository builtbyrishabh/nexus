import { describe, expect, it } from "vitest";

import { rankScores } from "~/server/evals/retrieval";

const at = (videoId: string, startSec: number) => ({
  url: `https://www.youtube.com/watch?v=${videoId}&t=${startSec}`,
  startSec,
});

describe("rankScores", () => {
  it("counts a moment within 30 seconds on the same video as a hit", () => {
    expect(
      rankScores([at("other", 100), at("abc", 130)], [{ videoId: "abc", startSec: 100 }]),
    ).toEqual({ recall: 1, reciprocalRank: 0.5 });
  });

  it("scores partial recall when only one of two videos is retrieved", () => {
    expect(
      rankScores(
        [at("abc", 100)],
        [
          { videoId: "abc", startSec: 100 },
          { videoId: "def", startSec: 40 },
        ],
      ),
    ).toEqual({ recall: 0.5, reciprocalRank: 1 });
  });

  it("scores zero when nothing expected was retrieved", () => {
    expect(
      rankScores([at("abc", 131)], [{ videoId: "abc", startSec: 100 }]),
    ).toEqual({ recall: 0, reciprocalRank: 0 });
  });
});
