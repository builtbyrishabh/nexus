import {
  YoutubeTranscriptTooManyRequestError,
  YoutubeTranscriptVideoUnavailableError,
} from "youtube-transcript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SourceRef } from "~/server/domain/types";
import { ingestChannel, summarize } from "~/server/ingest/channel";
import {
  creatorHandleOf,
  toSeconds,
  toVideoId,
  uploadsSince,
  youtubeLoader,
} from "~/server/ingest/youtube-loader";

it("keeps regular uploads on the cutoff and stops discovery at the first older upload", async () => {
  const dates = {
    newest: "2025-06-12",
    boundary: "2025-06-10",
    older: "2025-06-09",
  };
  const nextPage = vi.fn();
  async function* refs(): AsyncGenerator<SourceRef> {
    for (const externalId of ["newest", "broadcast", "boundary", "older"]) {
      yield { kind: "youtube_video", externalId };
    }
    nextPage();
  }
  const results = [];
  for await (const upload of uploadsSince(refs(), {
    since: "2025-06-10",
    async loadUpload(ref) {
      const publishedOn = Object.entries(dates).find(([id]) => id === ref.externalId)?.[1];
      if (publishedOn) {
        return { ...ref, publication: { title: ref.externalId, publishedOn, durationSec: 300 } };
      }
    },
  })) results.push(upload);

  expect(results).toMatchObject([{ externalId: "newest" }, { externalId: "boundary" }]);
  expect(nextPage).not.toHaveBeenCalled();
});

it("skips dated uploads longer than four hours without counting them toward the limit", async () => {
  const durations = { compilation: 4 * 60 * 60 + 1, fourHours: 4 * 60 * 60, later: 300 };
  async function* refs(): AsyncGenerator<SourceRef> {
    for (const externalId of Object.keys(durations)) yield { kind: "youtube_video", externalId };
  }
  const results = [];
  for await (const upload of uploadsSince(refs(), {
    since: "2025-06-10",
    limit: 1,
    loadUpload: async (ref) => ({
      ...ref,
      publication: {
        title: ref.externalId,
        publishedOn: "2025-06-12",
        durationSec: durations[ref.externalId as keyof typeof durations],
      },
    }),
  })) results.push(upload);

  expect(results).toMatchObject([{ externalId: "fourHours" }]);
});

it("records a dated metadata failure by video ID and continues until the upload limit", async () => {
  const error = new Error("Video unavailable");
  async function* refs(): AsyncGenerator<SourceRef> {
    for (const externalId of ["newest", "unavailable", "boundary", "older"]) {
      yield { kind: "youtube_video", externalId };
    }
  }
  const outcomes = await ingestChannel("@x", {
    since: "2025-06-10",
    loader: {
      ...youtubeLoader,
      discover: () => uploadsSince(refs(), {
        since: "2025-06-10",
        limit: 2,
        async loadUpload(ref) {
          if (ref.externalId === "unavailable") throw error;
          return { ...ref, publication: { title: ref.externalId, publishedOn: "2025-06-10", durationSec: 300 } };
        },
      }),
    },
    ingest: async (ref) => ({ status: "ingested", ref, sourceId: ref.externalId, title: ref.externalId, chunks: 1 }),
  });

  expect(outcomes).toMatchObject([
    { status: "ingested", ref: { externalId: "newest" } },
    { status: "failed", ref: { externalId: "unavailable" }, error },
    { status: "ingested", ref: { externalId: "boundary" } },
  ]);
  expect(summarize(outcomes)).toMatchObject({ ingested: 2, failed: 1, ok: false });
});

it.each(["player throttle", "pagination error"])("ends dated discovery on a %s", async (failure) => {
  const error = new Error(failure === "player throttle" ? "YouTube HTTP 429" : "Could not load the next page");
  async function* refs(): AsyncGenerator<SourceRef> {
    yield { kind: "youtube_video", externalId: "newest" };
    throw error;
  }
  const uploads = uploadsSince(refs(), {
    since: "2025-06-10",
    async loadUpload() {
      if (failure === "player throttle") throw error;
      return undefined;
    },
  });
  await expect(uploads.next()).rejects.toBe(error);
});

describe("toVideoId — one identity for URL or ID", () => {
  it("passes a bare 11-char video ID through", () => {
    expect(toVideoId("UF8uR6Z6KLc")).toBe("UF8uR6Z6KLc");
  });

  it("extracts the ID from a watch URL (incl. extra params)", () => {
    expect(toVideoId("https://www.youtube.com/watch?v=UF8uR6Z6KLc")).toBe(
      "UF8uR6Z6KLc",
    );
    expect(
      toVideoId("https://www.youtube.com/watch?v=UF8uR6Z6KLc&t=42s&list=abc"),
    ).toBe("UF8uR6Z6KLc");
  });

  it("extracts the ID from a youtu.be short URL", () => {
    expect(toVideoId("https://youtu.be/UF8uR6Z6KLc")).toBe("UF8uR6Z6KLc");
    expect(toVideoId("https://youtu.be/UF8uR6Z6KLc?t=42")).toBe("UF8uR6Z6KLc");
  });

  it("handles embed / shorts / live URL forms", () => {
    expect(toVideoId("https://www.youtube.com/embed/UF8uR6Z6KLc")).toBe(
      "UF8uR6Z6KLc",
    );
    expect(toVideoId("https://www.youtube.com/shorts/UF8uR6Z6KLc")).toBe(
      "UF8uR6Z6KLc",
    );
  });

  it("rejects a value that is not a YouTube video", () => {
    expect(() => toVideoId("not a video")).toThrow();
    expect(() => toVideoId("https://example.com/watch?v=UF8uR6Z6KLc")).toThrow();
    expect(() => toVideoId("https://www.youtube.com/watch?v=too-short")).toThrow();
  });
});

describe("creatorHandleOf — canonical creator identity", () => {
  it("uses YouTube's canonical vanity handle", () => {
    expect(
      creatorHandleOf(
        "https://www.youtube.com/@AlexHormozi",
        "UC-fallback",
      ),
    ).toBe("alexhormozi");
  });

  it("falls back to the stable channel id", () => {
    expect(creatorHandleOf(undefined, "UC-stable")).toBe("UC-stable");
    expect(creatorHandleOf("not a url", "UC-stable")).toBe("UC-stable");
  });
});

describe("toSeconds — unit normalization at the boundary", () => {
  it("passes through a normal-length transcript already in seconds (classic format)", () => {
    // Classic <text start="s" dur="s"> path: values are seconds.
    const transcript = [
      { text: "a", offset: 0, duration: 3.2 },
      { text: "b", offset: 3.2, duration: 2.8 },
      { text: "c", offset: 6, duration: 4 },
    ];
    const segments = toSeconds(transcript);
    expect(segments[0]).toEqual({ text: "a", startSec: 0, endSec: 3.2 });
    expect(segments[2]).toEqual({ text: "c", startSec: 6, endSec: 10 });
  });

  it("normalizes a SHORT millisecond transcript (the regression: total span < 86_400)", () => {
    // srv3 <p t="ms"> path on a ~9s clip. Total span never crosses a max-span threshold,
    // but per-segment durations (~3000ms) reveal the ms unit.
    const transcript = [
      { text: "a", offset: 0, duration: 3000 },
      { text: "b", offset: 3000, duration: 3000 },
      { text: "c", offset: 6000, duration: 3000 },
    ];
    const segments = toSeconds(transcript);
    expect(segments[0]).toEqual({ text: "a", startSec: 0, endSec: 3 });
    expect(segments[2]).toEqual({ text: "c", startSec: 6, endSec: 9 });
  });

  it("normalizes a long millisecond transcript", () => {
    const transcript = [
      { text: "a", offset: 0, duration: 4000 },
      { text: "b", offset: 600_000, duration: 4000 }, // 10 min in
    ];
    const segments = toSeconds(transcript);
    expect(segments[1]).toEqual({ text: "b", startSec: 600, endSec: 604 });
  });
});

// ---------------------------------------------------------------------------------------------
// loadTranscript — captions first, STT only behind every guard. Network mocked at the seams:
// the caption library, Innertube, and the AI SDK `transcribe()` call (the paid one).
// ---------------------------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  env: { TRANSCRIBE_FALLBACK: false, ASSEMBLYAI_API_KEY: "test-key", SUPADATA_API_KEY: undefined as string | undefined },
  fetchTranscript: vi.fn(),
  getBasicInfo: vi.fn(),
  download: vi.fn(),
  transcribe: vi.fn(),
  create: vi.fn(async (_opts: { fetch: typeof fetch }) => ({ getBasicInfo: mocks.getBasicInfo })),
}));

vi.mock("~/env", () => ({ env: mocks.env }));
vi.mock("youtube-transcript", async (importOriginal) => {
  const actual = await importOriginal<typeof import("youtube-transcript")>();
  return { ...actual, YoutubeTranscript: { fetchTranscript: mocks.fetchTranscript } };
});
vi.mock("youtubei.js", () => ({
  Log: { setLevel: () => undefined, Level: { NONE: 0 } },
  Innertube: { create: mocks.create },
}));
vi.mock("ai", () => ({ transcribe: mocks.transcribe }));

const ref = { kind: "youtube_video", externalId: "UF8uR6Z6KLc" } as const;

function videoOf(durationSec: number | undefined) {
  mocks.getBasicInfo.mockResolvedValue({
    basic_info: { duration: durationSec },
    playability_status: { status: "OK" },
    captions: { caption_tracks: [] },
    download: mocks.download,
  });
  mocks.download.mockImplementation(async () => new Blob([new Uint8Array([1, 2, 3])]).stream());
}

describe("loadTranscript — captions first, STT only behind every guard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.env.TRANSCRIBE_FALLBACK = false;
    mocks.env.SUPADATA_API_KEY = undefined;
    mocks.getBasicInfo.mockResolvedValue({
      playability_status: { status: "OK" },
      captions: {
        caption_tracks: [
          { language_code: "en", base_url: "https://www.youtube.com/api/timedtext" },
        ],
      },
    });
    mocks.transcribe.mockResolvedValue({
      segments: [
        { text: "Hello", startSecond: 0, endSecond: 0.5 },
        { text: "world.", startSecond: 0.6, endSecond: 1 },
      ],
    });
  });

  it("captions present → captions provenance, nothing paid", async () => {
    mocks.fetchTranscript.mockResolvedValue([{ text: "hi", offset: 0, duration: 1 }]);
    await expect(youtubeLoader.loadTranscript(ref)).resolves.toEqual({
      segments: [{ text: "hi", startSec: 0, endSec: 1 }],
      provenance: "captions",
    });
    expect(mocks.getBasicInfo).toHaveBeenCalledWith("UF8uR6Z6KLc", {
      client: "VISIONOS",
    });
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("no caption tracks + flag off → fails before audio download", async () => {
    videoOf(60);
    await expect(youtubeLoader.loadTranscript(ref)).rejects.toThrow(/TRANSCRIBE_FALLBACK=true/);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("rate limit / private / network rethrow as-is — never STT, even with the flag on", async () => {
    mocks.env.TRANSCRIBE_FALLBACK = true;
    for (const error of [
      new YoutubeTranscriptTooManyRequestError(),
      new YoutubeTranscriptVideoUnavailableError("UF8uR6Z6KLc"),
      new TypeError("fetch failed"),
    ]) {
      mocks.fetchTranscript.mockRejectedValue(error);
      await expect(youtubeLoader.loadTranscript(ref)).rejects.toBe(error);
    }
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("over the cap → fails before a byte is downloaded", async () => {
    mocks.env.TRANSCRIBE_FALLBACK = true;
    videoOf(200 * 60);
    await expect(youtubeLoader.loadTranscript(ref)).rejects.toThrow(/over the 180 min STT cap/);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("flag on + genuinely no captions → exactly one transcribe() call, stt provenance", async () => {
    mocks.env.TRANSCRIBE_FALLBACK = true;
    videoOf(5 * 60);
    const stderr = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(youtubeLoader.loadTranscript(ref)).resolves.toEqual({
      segments: [{ text: "Hello world.", startSec: 0, endSec: 1 }],
      provenance: "stt",
      sttProvider: "assemblyai",
    });
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(mocks.download).toHaveBeenCalledWith(expect.objectContaining({ type: "audio" }));
    expect(mocks.transcribe).toHaveBeenCalledTimes(1);
    expect(Array.from(mocks.transcribe.mock.calls[0]![0].audio as Uint8Array)).toEqual([1, 2, 3]);
    stderr.mockRestore();
  });

  it("an empty caption track fails without starting paid transcription", async () => {
    mocks.env.TRANSCRIBE_FALLBACK = true;
    mocks.fetchTranscript.mockResolvedValue([]);
    await expect(youtubeLoader.loadTranscript(ref)).rejects.toThrow(/caption track returned no text/);
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("a whitespace-only caption track also fails", async () => {
    mocks.fetchTranscript.mockResolvedValue([{ text: " ", offset: 0, duration: 1000 }]);
    await expect(youtubeLoader.loadTranscript(ref)).rejects.toThrow(/caption track returned no text/);
  });

  it("uses Supadata without requesting the blocked YouTube player", async () => {
    mocks.env.SUPADATA_API_KEY = "test-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      content: [{ text: "Real caption", offset: 12500, duration: 2500 }],
    }));
    await expect(youtubeLoader.loadTranscript(ref)).resolves.toEqual({
      provenance: "captions",
      segments: [{ text: "Real caption", startSec: 12.5, endSec: 15 }],
    });
    expect(mocks.getBasicInfo).not.toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("reports missing Supadata captions without trying AssemblyAI", async () => {
    mocks.env.SUPADATA_API_KEY = "test-key";
    mocks.env.TRANSCRIBE_FALLBACK = true;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}, { status: 206 }));
    await expect(youtubeLoader.loadTranscript(ref)).rejects.toThrow(/no native captions/);
    expect(mocks.getBasicInfo).not.toHaveBeenCalled();
    expect(mocks.transcribe).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------------------------
// loadMeta — oEmbed answers 401 when embedding is disabled. Missing fields come from Supadata
// (hosted) or Innertube (local); the bare videoId is only the last resort.
// ---------------------------------------------------------------------------------------------

describe("loadMeta — metadata survives disabled embedding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.env.SUPADATA_API_KEY = undefined;
  });
  afterEach(() => vi.restoreAllMocks());

  it("fills both fields from Supadata when configured", async () => {
    mocks.env.SUPADATA_API_KEY = "test-key";
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ title: "Real title", author: { displayName: "Alex Hormozi" } }));
    await expect(youtubeLoader.loadMeta(ref)).resolves.toMatchObject({ title: "Real title", author: "Alex Hormozi" });
    expect(mocks.getBasicInfo).not.toHaveBeenCalled();
  });

  it("uses Innertube locally and keeps oEmbed's title when only the author is missing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ title: "oEmbed title" }));
    mocks.getBasicInfo.mockResolvedValue({ basic_info: { title: "Innertube title", author: "Alex Hormozi" } });
    await expect(youtubeLoader.loadMeta(ref)).resolves.toMatchObject({ title: "oEmbed title", author: "Alex Hormozi" });
  });

  it("keeps each usable field when the other is blank and the fallback is down", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ title: "oEmbed title", author_name: " " }));
    mocks.getBasicInfo.mockRejectedValue(new Error("bot challenge"));
    await expect(youtubeLoader.loadMeta(ref)).resolves.toMatchObject({ title: "oEmbed title", author: undefined });
  });

  it("keeps Supadata's author when its title is null", async () => {
    mocks.env.SUPADATA_API_KEY = "test-key";
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ title: "oEmbed title" }))
      .mockResolvedValueOnce(Response.json({ title: null, author: { displayName: "Alex Hormozi" } }));
    await expect(youtubeLoader.loadMeta(ref)).resolves.toMatchObject({ title: "oEmbed title", author: "Alex Hormozi" });
  });

  it("falls back to the videoId only when every lookup fails", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ title: "   " }));
    mocks.getBasicInfo.mockRejectedValue(new Error("bot challenge"));
    await expect(youtubeLoader.loadMeta(ref)).resolves.toMatchObject({ title: ref.externalId, author: undefined });
  });
});

describe("Innertube metadata — deadlines, cancellation and retries", () => {
  beforeEach(() => {
    mocks.env.SUPADATA_API_KEY = undefined; // the local (Innertube) path, whatever ran before
    vi.useFakeTimers();
    vi.resetModules();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const fresh = async () => (await import("~/server/ingest/youtube-loader")).youtubeLoader;

  it("stops after the first cold-start throttle even if Innertube returns a session", async () => {
    const loader = await fresh();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 429 }));
    const getBasicInfo = vi.fn().mockResolvedValue({ playability_status: { status: "ERROR" } });
    mocks.create.mockReset();
    mocks.create.mockImplementationOnce(async (opts) => {
      await opts.fetch("https://www.youtube.com/sw.js_data").catch(() => undefined);
      await opts.fetch("https://www.youtube.com/youtubei/v1/config").catch(() => undefined);
      return { getBasicInfo };
    });
    mocks.create.mockResolvedValueOnce({ getBasicInfo });

    await expect(loader.loadTranscript(ref)).rejects.toThrow("YouTube HTTP 429");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(getBasicInfo).not.toHaveBeenCalled();

    await expect(loader.loadTranscript(ref)).rejects.toThrow("YouTube player returned ERROR");
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(getBasicInfo).toHaveBeenCalledTimes(1);
  });

  it("settles at the 15s metadata deadline while the session start is still pending, then recovers after 30s", async () => {
    const loader = await fresh();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}, { status: 401 }));
    mocks.create.mockReset();
    mocks.create.mockReturnValueOnce(new Promise(() => undefined)); // session start never resolves
    let settled = false;
    const first = loader.loadMeta(ref).then((meta) => ((settled = true), meta));
    await vi.advanceTimersByTimeAsync(14_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await expect(first).resolves.toMatchObject({ title: ref.externalId });
    expect(mocks.create).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(15_000); // past the 30s session deadline: start evicted
    mocks.getBasicInfo.mockResolvedValueOnce({ basic_info: { title: "Real", author: "Alex" } });
    mocks.create.mockResolvedValueOnce({ getBasicInfo: mocks.getBasicInfo });
    await expect(loader.loadMeta(ref)).resolves.toMatchObject({ title: "Real", author: "Alex" });
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it("aborts the session request a lookup started once its deadline passes", async () => {
    const loader = await fresh();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (String(input).includes("oembed")) return Response.json({}, { status: 401 });
      return new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
      );
    });
    mocks.create.mockReset();
    mocks.create.mockImplementationOnce(async (opts) => ({
      getBasicInfo: vi.fn(() => opts.fetch("https://www.youtube.com/youtubei/v1/player")),
    }));
    const meta = loader.loadMeta(ref);
    await vi.advanceTimersByTimeAsync(15_100);
    await expect(meta).resolves.toMatchObject({ title: ref.externalId });
    const playerCall = fetchSpy.mock.calls.find(([input]) => String(input).includes("player"));
    expect(playerCall?.[1]?.signal?.aborted).toBe(true);
  });

  it("retries a transient failure within the deadline", async () => {
    const loader = await fresh();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({}, { status: 401 }));
    mocks.create.mockReset();
    mocks.create.mockResolvedValueOnce({ getBasicInfo: mocks.getBasicInfo });
    mocks.getBasicInfo
      .mockRejectedValueOnce(new Error("503"))
      .mockResolvedValueOnce({ basic_info: { title: "Real", author: "Alex" } });
    const meta = loader.loadMeta(ref);
    await vi.advanceTimersByTimeAsync(1_100);
    await expect(meta).resolves.toMatchObject({ title: "Real", author: "Alex" });
    expect(mocks.getBasicInfo).toHaveBeenCalledTimes(2);
  });
});
