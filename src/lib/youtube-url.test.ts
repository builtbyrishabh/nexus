import { describe, expect, it } from "vitest";

import {
  canonicalYouTubeUrl,
  creatorHandleOf,
  isSecureYouTubeVideoUrl,
  parseYouTubeScope,
  youTubeEmbedUrl,
  youTubeScopeSchema,
  youTubeVideoId,
} from "./youtube-url";

const videoId = "UF8uR6Z6KLc";
const channelId = "UC0123456789abcdefghijkl";

describe("YouTube scopes", () => {
  it("builds a privacy-enhanced player from a deep link", () => {
    expect(youTubeVideoId(`https://www.youtube.com/watch?v=${videoId}&t=754`)).toBe(videoId);
    const embed = `https://www.youtube-nocookie.com/embed/${videoId}?`;
    expect(youTubeEmbedUrl(videoId, 754.8)).toBe(`${embed}start=754&autoplay=1`);
    expect(youTubeEmbedUrl(videoId, 0)).toBe(`${embed}start=0&autoplay=1`);
    expect(youTubeEmbedUrl(videoId)).toBe(`${embed}autoplay=1`);
  });

  it.each([
    `https://www.youtube.com/watch/?v=${videoId}&t=65`,
    `https://youtu.be/${videoId}`,
    `https://m.youtube.com/shorts/${videoId}/`,
    `https://www.youtube-nocookie.com/embed/${videoId}`,
  ])("uses the same video identity for imports and links", (value) => {
    expect(parseYouTubeScope(value)).toMatchObject({ kind: "video", id: videoId });
    expect(youTubeScopeSchema.safeParse(value).success).toBe(true);
    expect(isSecureYouTubeVideoUrl(value)).toBe(true);
  });

  it.each([
    [videoId, { kind: "video", id: videoId }],
    [channelId, { kind: "channel-id", id: channelId }],
    [" @hormozi ", { kind: "channel-url", url: new URL("https://www.youtube.com/@hormozi") }],
    ["https://www.youtube.com/@hormozi/videos", { kind: "channel-url" }],
    [`https://youtube.com/channel/${channelId}`, { kind: "channel-url" }],
    ["https://youtube.com/c/ChannelName", { kind: "channel-url" }],
    ["https://youtube.com/user/ChannelName", { kind: "channel-url" }],
  ])("accepts supported import scopes", (value, expected) => {
    expect(parseYouTubeScope(value)).toMatchObject(expected);
    expect(youTubeScopeSchema.safeParse(value).success).toBe(true);
    expect(youTubeVideoId(value)).toBeNull();
    expect(isSecureYouTubeVideoUrl(value)).toBe(false);
  });

  it.each([
    "",
    "   ",
    "youtube.com/@hormozi",
    "https://www.youtube.com/playlist?list=PLxyz",
    "https://www.youtube.com/shorts/too-short",
    "https://www.youtube.com/channel/invalid",
    `https://www.youtube.com/watch?v=${videoId}x`,
    `https://www.youtube.com.example.org/watch?v=${videoId}`,
    `https://user@www.youtube.com/watch?v=${videoId}`,
    `https://www.youtube.com:8000/watch?v=${videoId}`,
    `ftp://www.youtube.com/watch?v=${videoId}`,
  ])("rejects unsupported and malformed inputs", (value) => {
    expect(parseYouTubeScope(value)).toBeNull();
    expect(youTubeScopeSchema.safeParse(value).success).toBe(false);
    expect(youTubeVideoId(value)).toBeNull();
    expect(isSecureYouTubeVideoUrl(value)).toBe(false);
    expect(canonicalYouTubeUrl(value)).toBeNull();
  });

  it("accepts a legacy HTTP video URL for import only", () => {
    const value = `http://www.youtube.com/watch/?v=${videoId}`;
    expect(youTubeScopeSchema.safeParse(value).success).toBe(true);
    expect(youTubeVideoId(value)).toBeNull();
    expect(isSecureYouTubeVideoUrl(value)).toBe(false);
  });

  it("only hands the video or channel identity to Nexus", () => {
    expect(canonicalYouTubeUrl(`https://youtu.be/${videoId}?si=tracking#fragment`))
      .toBe(`https://www.youtube.com/watch?v=${videoId}`);
    expect(canonicalYouTubeUrl("https://m.youtube.com/@creator/videos?tracking=private"))
      .toBe("https://www.youtube.com/@creator");
    expect(canonicalYouTubeUrl(channelId))
      .toBe(`https://www.youtube.com/channel/${channelId}`);
  });

  it.each([
    [`channel/${channelId}`, "videos"],
    ["c/ChannelName", "featured"],
    ["user/ChannelName", "shorts"],
  ])("preserves the complete %s identity when removing a tab suffix", (identity, tab) => {
    expect(canonicalYouTubeUrl(`https://m.youtube.com/${identity}/${tab}?view=0`))
      .toBe(`https://www.youtube.com/${identity}`);
  });

  it.each([[500, true], [501, false]])("validates a %i-character video URL", (length, accepted) => {
    const url = `https://www.youtube.com/watch?v=${videoId}&si=`.padEnd(length, "a");

    expect(parseYouTubeScope(url)).toMatchObject({ kind: "video", id: videoId });
    expect(youTubeScopeSchema.safeParse(url).success).toBe(accepted);
  });
});

describe("creatorHandleOf — one creator identity for server and Chrome", () => {
  it.each([
    ["https://www.youtube.com/@AlexHormozi", "alexhormozi"],
    ["@AlexHormozi", "alexhormozi"],
    // oEmbed `author_url` and channel `ownerUrls` forms.
    ["http://www.youtube.com/@TED", "ted"],
    ["https://www.youtube.com/@Caf%C3%A9Cr%C3%A8me", "cafécrème"],
    ["https://www.youtube.com/channel/UCAuUUnT6oDeKwE6v1NGQxug", "UCAuUUnT6oDeKwE6v1NGQxug"],
    [undefined, "UC-stable"],
    ["not a url", "UC-stable"],
  ])("%s → %s", (vanity, handle) => {
    expect(creatorHandleOf(vanity, "UC-stable")).toBe(handle);
  });
});
