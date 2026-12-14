import { describe, expect, it } from "vitest";

import {
  importStatusLabel,
  isActiveImport,
  libraryCreator,
  type ImportOverview,
} from "~/app/_components/source-view";

function job(
  status: ImportOverview["status"],
  summary: ImportOverview["summary"],
): ImportOverview {
  return {
    id: "00000000-0000-4000-8000-000000000033",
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
      hasPublicVideos: true,
      videos: [newer, video],
    });
    expect(libraryCreator([])).toBeNull();
  });

  it("keeps the public catalog presentation when the newest video is private", () => {
    const newest = {
      ...video,
      id: "2",
      isPublic: false,
      publishedAt: new Date("2026-03-01"),
    };
    expect(libraryCreator([newest, video])).toMatchObject({
      portrait: "/creators/alexhormozi.jpg",
      hasPublicVideos: true,
      videos: [newest, video],
    });
  });

  it("omits channel IDs and leaves private-only groups without a portrait", () => {
    const privateVideo = { ...video, isPublic: false };
    expect(
      libraryCreator([{ ...privateVideo, creatorHandle: "UC0123456789abcdefghijkl" }]),
    ).toMatchObject({ handle: null, portrait: null, hasPublicVideos: false });
    expect(
      libraryCreator([{ ...privateVideo, author: null, creatorHandle: "@creator" }]),
    ).toMatchObject({ name: "@creator", handle: "@creator", portrait: null, hasPublicVideos: false });
  });
});
