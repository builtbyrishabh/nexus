import { describe, expect, it } from "vitest";

import {
  countLabel,
  importItemError,
  importNeedsPolling,
  importStatusLabel,
  isActiveImport,
  libraryCreator,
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
    queuedItemIds: [],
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
    // [queued, processing, accepted upload] → label, polls
    [1, 0, false, "Waiting for Chrome", false],
    [1, 0, true, "Waiting for Chrome", true],
    [1, 1, false, "Indexing", true],
    // Every item settled but completion not written yet: keep polling until it is.
    [0, 0, false, "Indexing", true],
  ] as const)("browser job with %i queued, %i indexing, accepted %s → %s, polls %s", (queued, processing, accepted, label, polls) => {
    const browserJob = job("processing", browserSummary(queued, processing), "browser");
    expect(importStatusLabel(browserJob)).toBe(label);
    expect(importNeedsPolling(browserJob, accepted)).toBe(polls);
    expect(importNeedsPolling({ ...browserJob, status: "completed" }, false)).toBe(false);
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
    createdAt: new Date(),
    publishedAt: new Date("2025-03-01"),
  };

  it("selects only the first named creator’s videos, newest first", () => {
    const newer = { ...video, id: "2", publishedAt: new Date("2026-03-01") };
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
      portrait: "/creators/alexhormozi.jpg",
      videos: [newer, video],
    });
    expect(libraryCreator([])).toBeNull();
  });

  it("omits channel IDs and reserves the portrait for public rows", () => {
    const privateVideo = { ...video, isPublic: false };
    expect(
      libraryCreator([{ ...privateVideo, creatorHandle: "UC0123456789abcdefghijkl" }]),
    ).toMatchObject({ handle: null, portrait: null });
    expect(
      libraryCreator([{ ...privateVideo, author: null, creatorHandle: "@creator" }]),
    ).toMatchObject({ name: "@creator", handle: "@creator", portrait: null });
  });
});
