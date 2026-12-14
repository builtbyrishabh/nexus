// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { pickCaptionTrack, parseCaptionXml, fetchInYouTube, discoverYouTubeChannel, resolveYouTubeVideo, selectLatestVideos, videosPage } from "./youtube";
import { captureSchema, browserResponseSchema } from "../src/lib/browser-import";

const capture = {
  videoId: "5e37ZT3SQbk", title: "A talk", author: "TED", channelId: "UCAuUUnT6oDeKwE6v1NGQxug", durationSec: 984,
  segments: [{ text: "First", startSec: 3.96, endSec: 8.52 }, { text: ">> applause", startSec: 983.166, endSec: 985.186 }],
};
const { segments: _segments, ...video } = capture;

const track = (languageCode: string, kind?: string) => ({ languageCode, kind, baseUrl: "https://www.youtube.com/api/timedtext" });

describe("browser caption contract", () => {
  it("decodes XML, entities and real fractional timing without rounding to video duration", () => {
    expect(parseCaptionXml('<transcript><text start="3.96" dur="4.56">So &amp; Reed &amp;gt; &amp;#39;AI&amp;#39;</text></transcript>')).toEqual([
      { text: "So & Reed > 'AI'", startSec: 3.96, endSec: 8.52 },
    ]);
    expect(captureSchema.parse(capture).segments.at(-1)?.endSec).toBe(985.186);
    for (const response of [
      { ok: true, type: "capture", capture }, { ok: true, type: "resolve", video },
      { ok: true, type: "discover", discovery: { creator: video, videoIds: [capture.videoId], skipped: 0, exhausted: true } },
      { ok: false, error: "blocked" },
    ]) expect(browserResponseSchema.safeParse(response).success).toBe(true);
    expect(() => parseCaptionXml('<transcript><text>')).toThrow("parse");
  });

  it("distinguishes blocked, timed out and malformed MAIN responses", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const input = { url: "https://www.youtube.com/youtubei/v1/player", timeout: 100, format: "json" as const };
    try {
      fetch.mockResolvedValueOnce(new Response("blocked", { status: 403 }));
      await expect(fetchInYouTube(input)).resolves.toEqual({ ok: false, error: "blocked" });
      fetch.mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));
      await expect(fetchInYouTube(input)).resolves.toEqual({ ok: false, error: "timeout" });
      fetch.mockResolvedValueOnce(new Response("not JSON"));
      await expect(fetchInYouTube(input)).resolves.toEqual({ ok: false, error: "parse" });
    } finally { fetch.mockRestore(); }
  });

  // Keys of a live IOS `videoDetails` (no handle) and no `microformat`: the real producer's shape.
  const iosPlayer = {
    playabilityStatus: { status: "OK" },
    videoDetails: {
      videoId: capture.videoId, title: capture.title, author: capture.author, channelId: capture.channelId,
      lengthSeconds: "984", allowRatings: true, isCrawlable: true, isLiveContent: false, isOwnerViewing: false,
      isPrivate: false, isTvfilmVideo: false, isUnpluggedCorpus: false, keywords: [], shortDescription: "",
      thumbnail: { thumbnails: [] }, viewCount: "1",
    },
  };
  const atTed = () => Response.json({ author_url: "https://www.youtube.com/@TED" });
  it.each([
    { name: "oEmbed names the @handle", oembed: atTed, player: () => Response.json(iosPlayer), expected: { ...video, channelUrl: "https://www.youtube.com/@TED" } },
    { name: "oEmbed refuses (embedding disabled)", oembed: () => new Response("Unauthorized", { status: 401 }), player: () => Response.json(iosPlayer), expected: video },
    { name: "the player is blocked", oembed: atTed, player: () => new Response("blocked", { status: 403 }), expected: expect.objectContaining({ code: "blocked" }) },
  ])("resolves a video's creator when $name", async ({ oembed, player, expected }) => {
    vi.stubGlobal("chrome", {
      tabs: { query: async () => [{ id: 1 }] },
      scripting: {
        executeScript: async ({ func, args }: { func: (...input: unknown[]) => unknown; args: unknown[] }) => [{ result: await func(...args) }],
      },
    });
    vi.stubGlobal("fetch", async (url: string) => url.includes("/oembed?") ? oembed() : player());
    try {
      expect(await resolveYouTubeVideo(capture.videoId).catch((error: unknown) => error)).toEqual(expected);
    } finally { vi.unstubAllGlobals(); }
  });

  it("fails a lookup once when the user closes its helper tab", async () => {
    const closed = async () => { throw new Error("No tab with id: 7"); };
    const removeListener = vi.fn();
    vi.stubGlobal("chrome", {
      tabs: { query: async () => [], create: async () => ({ id: 7 }), get: closed, remove: closed, onUpdated: { addListener: vi.fn(), removeListener } },
    });
    try {
      await expect(resolveYouTubeVideo(capture.videoId)).rejects.toMatchObject({ code: "timeout" });
      expect(removeListener).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  // A channel page as YouTube serves it: ytInitialData with the owner URL, plus ytcfg.
  const channelPage = (ownerUrl: string) => `<script>var ytInitialData = ${JSON.stringify({
    metadata: { channelMetadataRenderer: { externalId: capture.channelId, title: "TED", ownerUrls: [ownerUrl] } },
    contents: { tabRenderer: { title: "Videos", selected: true, content: { richGridRenderer: {
      contents: [{ lockupViewModel: { contentId: capture.videoId, contentType: "LOCKUP_CONTENT_TYPE_VIDEO" } }],
      header: { chipViewModel: { text: "Latest", selected: true, tapCommand: {} } },
    } } } },
  })};</script><script>ytcfg.set({"INNERTUBE_CONTEXT":{}});</script>`;
  it.each([
    { ownerUrl: "http://www.youtube.com/@TED", channelUrl: "http://www.youtube.com/@TED" },
    { ownerUrl: "not a url", channelUrl: undefined },
    { ownerUrl: `https://www.youtube.com/@${"x".repeat(500)}`, channelUrl: undefined },
  ])("discovers a channel whose owner URL is $ownerUrl", async ({ ownerUrl, channelUrl }) => {
    vi.stubGlobal("chrome", {
      tabs: { query: async () => [{ id: 1 }] },
      scripting: {
        executeScript: async ({ func, args }: { func: (...input: unknown[]) => unknown; args: unknown[] }) => [{ result: await func(...args) }],
      },
    });
    vi.stubGlobal("fetch", async () => new Response(channelPage(ownerUrl)));
    try {
      expect(await discoverYouTubeChannel("@TED", 3, [])).toEqual({
        creator: { channelId: capture.channelId, author: "TED", channelUrl },
        videoIds: [capture.videoId], skipped: 0, exhausted: true,
      });
    } finally { vi.unstubAllGlobals(); }
  });

  it("enforces timing, field, segment-count and serialized UTF-8 bounds", () => {
    const invalid = [
      { ...capture, videoId: "bad" }, { ...capture, title: " " }, { ...capture, author: "x".repeat(201) },
      { ...capture, channelId: "fake" }, { ...capture, durationSec: Infinity },
      { ...capture, segments: [] }, { ...capture, segments: Array.from({ length: 10_001 }, () => capture.segments[0]) },
      { ...capture, segments: [{ text: " ", startSec: 0, endSec: 1 }] },
      { ...capture, segments: [{ text: "x".repeat(2_001), startSec: 0, endSec: 1 }] },
      ...[-1, NaN, Infinity, 86_401].map((startSec) => ({ ...capture, segments: [{ text: "x", startSec, endSec: 1 }] })),
      { ...capture, segments: [{ text: "x", startSec: 3, endSec: 2 }] },
      { ...capture, segments: [...capture.segments].reverse() },
      { ...capture, segments: [{ text: "x", startSec: 0, endSec: 86_401 }] },
      { ...capture, segments: Array.from({ length: 200 }, () => ({ text: "界".repeat(2_000), startSec: 0, endSec: 1 })) },
    ];
    for (const row of invalid) expect(captureSchema.safeParse(row).success).toBe(false);
    expect(captureSchema.safeParse({ ...capture, segments: Array.from({ length: 110 }, () => ({ text: "界".repeat(2_000), startSec: 0, endSec: 1 })) }).success).toBe(true);
  });

  it.each([
    { name: "explicit default", defaultCaptionTrackIndex: 1, expected: "fr" },
    { name: "default audio manual", defaultAudioTrackIndex: 0, audioTracks: [{ audioTrackId: "ja.4" }], expected: "ja" },
    { name: "original ASR family", expected: "ja" },
  ])("preserves upstream track precedence: $name", ({ expected, ...options }) => {
    const captionTracks = [track("en"), track("fr"), track("ja", "asr"), track("ja")];
    expect(pickCaptionTrack({ captionTracks, audioTracks: [], ...options })?.languageCode).toBe(expected);
    expect(pickCaptionTrack({ captionTracks: [track("fr"), track("en-GB")], audioTracks: [] })?.languageCode).toBe("en-GB");
  });

  it.each([
    { name: "no tracks", captionTracks: [], expected: undefined },
    { name: "one non-English manual track", captionTracks: [track("de")], expected: "de" },
    { name: "last valid default index", captionTracks: [track("fr"), track("de")], defaultCaptionTrackIndex: 1, expected: "de" },
    { name: "out-of-range default index", captionTracks: [track("fr"), track("de")], defaultCaptionTrackIndex: 2, expected: "fr" },
  ])("picks a track at the boundaries: $name", ({ expected, ...renderer }) => {
    expect(pickCaptionTrack({ audioTracks: [], ...renderer })?.languageCode).toBe(expected);
  });
});

describe("Latest channel selection", () => {
  it("filters accessible private/shared videos before limiting and preserves order across duplicate pages", async () => {
    const next = vi.fn().mockResolvedValueOnce({ videoIds: ["oVWem9yjsLY", "oTupgrHS4GU", "K3XG7ndEq74"], continuation: "two" })
      .mockResolvedValueOnce({ videoIds: ["K3XG7ndEq74", "qzcpdqdxeKo"], continuation: undefined });
    const result = await selectLatestVideos({ videoIds: ["fAo8NndhFTU", "oVWem9yjsLY"], continuation: "one" }, next, 2, ["fAo8NndhFTU", "oVWem9yjsLY", "oTupgrHS4GU"]);
    expect(result).toEqual({ videoIds: ["K3XG7ndEq74", "qzcpdqdxeKo"], skipped: 3, exhausted: false });
    expect(next.mock.calls).toEqual([["one"], ["two"]]);
  });

  it("reports successful exhaustion separately from browse failure and repeated tokens", async () => {
    await expect(selectLatestVideos({ videoIds: ["fAo8NndhFTU"], continuation: undefined }, vi.fn(), 2, ["fAo8NndhFTU"])).resolves.toEqual({ videoIds: [], skipped: 1, exhausted: true });
    await expect(selectLatestVideos({ videoIds: [], continuation: "one" }, async () => { throw new Error("blocked"); }, 2, [])).rejects.toThrow("blocked");
    await expect(selectLatestVideos({ videoIds: [], continuation: "one" }, async () => ({ videoIds: [], continuation: "one" }), 2, [])).rejects.toThrow("parse");
    expect(videosPage([{ lockupViewModel: { contentId: "fAo8NndhFTU", contentType: "LOCKUP_CONTENT_TYPE_VIDEO" } }, { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: "next" } } } }])).toEqual({ videoIds: ["fAo8NndhFTU"], continuation: "next" });
  });
});
