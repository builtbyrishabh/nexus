import { describe, expect, it } from "vitest";

import {
  countLabel,
  importItemError,
  importStatusLabel,
  isActiveImport,
  libraryCreator,
  queuedPhrase,
  type ImportOverview,
} from "~/app/_components/source-view";

function job(
  status: ImportOverview["status"],
  summary: ImportOverview["summary"],
  inputMode: ImportOverview["inputMode"] = "server",
): ImportOverview {
  return {
    id: "00000000-0000-4000-8000-000000000033",
    inputMode,
    scope: "UC123",
    creatorHandle: "creator",
    status,
    error: null,
    createdAt: new Date("2026-09-18T00:00:00Z"),
    startedAt: null,
    finishedAt: null,
    summary,
  };
}

const partialSummary = {
  discovered: 50,
  queued: 4,
  processing: 2,
  ingested: 35,
  skipped: 6,
  failed: 3,
};

describe("source import view states", () => {
  it("keeps polling only for non-terminal states", () => {
    expect(isActiveImport("queued")).toBe(true);
    expect(isActiveImport("discovering")).toBe(true);
    expect(isActiveImport("processing")).toBe(true);
    expect(isActiveImport("completed")).toBe(false);
    expect(isActiveImport("failed")).toBe(false);
  });

  it("surfaces partial success without adding a database state", () => {
    expect(importStatusLabel(job("completed", partialSummary))).toBe(
      "Completed with failures",
    );
    expect(
      importStatusLabel(
        job("completed", { ...partialSummary, failed: 0, queued: 0 }),
      ),
    ).toBe("Completed");
  });

  const browserSummary = (queued: number, processing: number) => ({ ...partialSummary, queued, processing });
  it.each([
    [1, 0, "Waiting for Chrome"],
    [1, 1, "Indexing"],
    // Every item settled but completion not written yet.
    [0, 0, "Indexing"],
  ] as const)("browser job with %i queued, %i indexing → %s", (queued, processing, label) => {
    expect(importStatusLabel(job("processing", browserSummary(queued, processing), "browser"))).toBe(label);
  });

  it("keeps Chrome capitalized in the mid-sentence queued count", () => {
    expect(queuedPhrase("browser")).toBe("waiting for Chrome");
    expect(queuedPhrase("server")).toBe("queued");
  });

  it("keeps capture failures distinct from indexing errors", () => {
    expect(importItemError("missing-captions")).toBe("No captions available for this video.");
    expect(importItemError("Embedding failed")).toBe("Embedding failed");
    expect(importItemError(null)).toMatch(/Retry failed videos/);
  });

  it.each([[0, "0 slots"], [1, "1 slot"], [2, "2 slots"]])("counts %i as %s", (count, label) => {
    expect(countLabel(count, "slot")).toBe(label);
  });
});

describe("libraryCreator", () => {
  const video = {
    id: "1",
    title: "Video",
    url: "https://youtu.be/UF8uR6Z6KLc",
    author: "Alex Hormozi",
    creatorHandle: "alexhormozi",
    isPublic: true,
    createdAt: new Date("2026-01-01"),
    publishedAt: new Date("2025-03-01"),
  };

  it("selects only the first named creator’s videos, in creation order even without publish dates", () => {
    const newer = { ...video, id: "2", createdAt: new Date("2026-03-01"), publishedAt: null };
    expect(
      libraryCreator([
        { ...video, author: " ", creatorHandle: null },
        video,
        { ...video, creatorHandle: "another" },
        newer,
      ]),
    ).toEqual({
      name: video.author,
      handle: "@alexhormozi",
      shared: true,
      portrait: "/creators/alexhormozi.jpg",
      videos: [newer, video],
    });
    expect(libraryCreator([])).toBeNull();
  });

  const privateVideo = { ...video, id: "3", isPublic: false };
  const shared = { shared: true, portrait: "/creators/alexhormozi.jpg" };
  const own = { shared: false, portrait: null };
  it.each([
    ["omits a channel ID handle", [{ ...privateVideo, creatorHandle: "UC0123456789abcdefghijkl" }], { handle: null, ...own }],
    ["names a creator by handle", [{ ...privateVideo, author: null, creatorHandle: "@creator" }], { name: "@creator", handle: "@creator", ...own }],
    // A new private upload of a shared creator keeps both the portrait and the catalog's starters.
    ["keeps a shared creator shared", [{ ...privateVideo, publishedAt: new Date("2026-06-01") }, video], shared],
  ])("%s, and shares the portrait and starters only for a public creator", (_, sources, expected) => {
    expect(libraryCreator(sources)).toMatchObject(expected);
  });
});
