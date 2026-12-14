/*!
MIT License

Copyright (c) 2025 Steph Ango (@kepano)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Adapted from https://github.com/kepano/defuddle/blob/aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d/src/extractors/youtube.ts
*/
import { z } from "zod";
import { captureSchema, creatorSchema, videoIdSchema, videoInfoSchema, type BrowserCapture, type BrowserDiscovery, type CaptureFailure } from "../src/lib/browser-import";
import { canonicalYouTubeUrl, parseYouTubeScope, youTubeOembedUrl, youtubeVideoId } from "../src/lib/youtube-url";

const trackSchema = z.object({ baseUrl: z.string().url(), languageCode: z.string(), kind: z.string().optional() });
const rendererSchema = z.object({
  captionTracks: z.array(trackSchema).default([]),
  defaultCaptionTrackIndex: z.number().optional(),
  defaultAudioTrackIndex: z.number().optional(),
  audioTracks: z.array(z.object({
    defaultCaptionTrackIndex: z.number().optional(), audioTrackId: z.string().optional(),
    captionTrackIndices: z.array(z.number()).optional(),
  })).default([]),
});
const playerSchema = z.object({
  captions: z.object({ playerCaptionsTracklistRenderer: rendererSchema }).optional(),
  playabilityStatus: z.object({ status: z.string() }).optional(),
  videoDetails: z.object({ videoId: z.string(), title: z.string(), author: z.string(), channelId: z.string(), lengthSeconds: z.string() }).optional(),
});
const oembedSchema = z.object({ author_url: creatorSchema.shape.channelUrl });
type Tracks = z.infer<typeof rendererSchema>;

/** Defuddle's default audio → original language → manual English precedence, without a language override. */
export function pickCaptionTrack(renderer: Tracks) {
  const tracks = renderer.captionTracks;
  const norm = (code = "") => code.trim().replace(/_/g, "-").toLocaleLowerCase();
  const base = (code?: string) => norm(code).split("-")[0];
  const valid = (index: number | undefined, list: readonly unknown[]): index is number =>
    index !== undefined && Number.isInteger(index) && index >= 0 && index < list.length;
  const preferred = (pool: typeof tracks, language?: string) => {
    const code = norm(language);
    if (!code) return undefined;
    for (const matches of [
      pool.filter((track) => norm(track.languageCode) === code),
      pool.filter((track) => norm(track.languageCode) === base(code)),
      pool.filter((track) => base(track.languageCode) === base(code)),
    ]) {
      const best = matches.find((track) => track.kind !== "asr") ?? matches[0];
      if (best) return best;
    }
  };
  const audio = valid(renderer.defaultAudioTrackIndex, renderer.audioTracks)
    ? renderer.audioTracks[renderer.defaultAudioTrackIndex]
    : renderer.audioTracks.length === 1 ? renderer.audioTracks[0] : undefined;
  const explicit = audio ?? renderer.audioTracks[0];
  const index = [explicit?.defaultCaptionTrackIndex, renderer.defaultCaptionTrackIndex].find((value) => valid(value, tracks));
  if (index !== undefined) return tracks[index];
  const audioLanguage = audio?.audioTrackId?.split(".")[0];
  const defaultTrack = preferred(tracks.filter((track) => track.kind !== "asr"), audioLanguage) ?? preferred(tracks, audioLanguage);
  if (defaultTrack) return defaultTrack;
  const associated = (audio?.captionTrackIndices ?? []).filter((value) => valid(value, tracks)).map((value) => tracks[value]);
  const asr = associated.find((track) => track?.kind === "asr") ?? tracks.find((track) => track.kind === "asr");
  const original = base(asr?.languageCode);
  if (original) return tracks.find((track) => track.kind !== "asr" && base(track.languageCode) === original) ?? asr;
  const manual = tracks.filter((track) => track.kind !== "asr");
  const pool = manual.length ? manual : tracks;
  return pool.find((track) => base(track.languageCode) === "en") ?? pool[0];
}

export class CaptureError extends Error {
  constructor(readonly code: CaptureFailure) { super(code); }
}

/** Runs only in ISOLATED, where native XML parsing and entity decoding are allowed. */
export function parseCaptionXml(xml: string) {
  const documentXml = new DOMParser().parseFromString(xml, "text/xml");
  if (documentXml.querySelector("parsererror")) throw new Error("parse");
  return [...documentXml.querySelectorAll("text[start]")].map((node) => {
    const decoder = document.createElement("textarea");
    decoder.innerHTML = node.textContent ?? "";
    const startSec = Number(node.getAttribute("start"));
    return { text: decoder.value.trim(), startSec, endSec: startSec + Number(node.getAttribute("dur")) };
  }).filter((segment) => segment.text);
}

/** One operation deadline includes helper startup and every continuation request. */
function operationBudget() {
  const deadline = Date.now() + 24_000;
  return () => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new CaptureError("timeout");
    return Math.min(8_000, remaining);
  };
}

/**
 * Helper tabs this worker opened; each belongs to one operation, which closes it. IDs are never
 * removed (Chrome does not reuse tab IDs in a session), so a racing query cannot borrow a closing helper.
 */
const helperTabs = new Set<number>();

/** Borrow a user's YouTube tab (never navigated or closed) or open a private helper tab. */
async function withYouTubeTab<T>(work: (tabId: number) => Promise<T>): Promise<T> {
  const existing = (await chrome.tabs.query({ url: "https://www.youtube.com/*" })).find((tab) => tab.id !== undefined && !helperTabs.has(tab.id));
  const helper = existing ? undefined : await chrome.tabs.create({ url: "https://www.youtube.com/", active: false });
  const tabId = existing?.id ?? helper?.id;
  if (tabId === undefined) throw new CaptureError("unsupported");
  if (helper) helperTabs.add(tabId);
  try {
    if (helper) {
      // The helper is ready once it loads; a timeout or a closed tab fails the operation instead.
      await new Promise<void>((resolve, reject) => {
        const settle = (error?: CaptureError) => {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          if (error) reject(error);
          else resolve();
        };
        const timer = setTimeout(() => settle(new CaptureError("timeout")), 8_000);
        const listener = (id: number, info: chrome.tabs.OnUpdatedInfo) => {
          if (id === tabId && info.status === "complete") settle();
        };
        chrome.tabs.onUpdated.addListener(listener);
        chrome.tabs.get(tabId).then(
          (tab) => { if (tab.status === "complete") settle(); },
          () => settle(new CaptureError("timeout")),
        );
      });
    }
    return await work(tabId);
  } finally {
    // A helper the user already closed needs no cleanup.
    if (helper?.id !== undefined) await chrome.tabs.remove(helper.id).catch(() => undefined);
  }
}

/** Serialized into MAIN: return explicit failures because Chrome may swallow injected exceptions. */
export async function fetchInYouTube(input: { url: string; body?: unknown; timeout: number; format: "json" | "text" }): Promise<
  | { ok: true; data: unknown }
  | { ok: false; error: "blocked" | "parse" | "timeout" }
> {
  try {
    const response = await fetch(input.url, {
      ...(input.body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input.body) }),
      signal: AbortSignal.timeout(input.timeout),
    });
    if (!response.ok) return { ok: false, error: "blocked" };
    return { ok: true, data: input.format === "json" ? await response.json() as unknown : await response.text() };
  } catch (error) {
    return { ok: false, error: error instanceof SyntaxError ? "parse"
      : error instanceof Error && /timeout|abort/i.test(error.name) ? "timeout" : "blocked" };
  }
}

async function mainFetch(tabId: number, input: Parameters<typeof fetchInYouTube>[0]) {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", args: [input], func: fetchInYouTube });
  if (!result?.result) throw new CaptureError("parse");
  if (!result.result.ok) throw new CaptureError(result.result.error);
  return result.result.data;
}

async function readPlayer(tabId: number, videoId: string, timeout: number) {
  const player = playerSchema.parse(await mainFetch(tabId, {
    url: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false", timeout, format: "json",
    body: { context: { client: { clientName: "IOS", clientVersion: "20.10.3" } }, videoId },
  }));
  const { captions, playabilityStatus, videoDetails } = player;
  if (playabilityStatus?.status !== "OK") throw new CaptureError("blocked");
  if (videoDetails?.videoId !== videoId) throw new CaptureError("parse");
  return { captions, videoDetails };
}

/** The IOS player has no @handle, so oEmbed names the channel URL; without it the server keys by channel ID. */
export async function resolveYouTubeVideo(videoId: string) {
  const budget = operationBudget();
  return withYouTubeTab(async (tabId) => {
    const [player, channelUrl] = await Promise.all([
      readPlayer(tabId, videoId, budget()),
      mainFetch(tabId, { url: youTubeOembedUrl(videoId), timeout: budget(), format: "json" })
        .then((data) => oembedSchema.parse(data).author_url)
        .catch(() => undefined),
    ]);
    return videoInfoSchema.parse({ ...player.videoDetails, durationSec: Number(player.videoDetails.lengthSeconds), channelUrl });
  });
}

export async function captureYouTubeVideo(videoId: string): Promise<BrowserCapture> {
  if (!youtubeVideoId.test(videoId)) throw new CaptureError("unsupported");
  const budget = operationBudget();
  return withYouTubeTab(async (tabId) => {
    const player = await readPlayer(tabId, videoId, budget());
    const track = player.captions && pickCaptionTrack(player.captions.playerCaptionsTracklistRenderer);
    if (!track) throw new CaptureError("missing-captions");
    const url = new URL(track.baseUrl);
    if (url.protocol !== "https:" || !["youtube.com", "www.youtube.com"].includes(url.hostname) || url.pathname !== "/api/timedtext") throw new CaptureError("unsupported");
    const xml = z.string().parse(await mainFetch(tabId, { url: url.href, timeout: budget(), format: "text" }));
    if (!xml) throw new CaptureError("blocked");
    const [segments] = await chrome.scripting.executeScript({ target: { tabId }, world: "ISOLATED", args: [xml], func: parseCaptionXml });
    return captureSchema.parse({
      ...player.videoDetails, durationSec: Number(player.videoDetails.lengthSeconds),
      language: track.languageCode, segments: segments?.result,
    });
  });
}

/** Renderer traversal is restricted to the selected Videos grid and its continuation responses. */
function renderers(value: unknown, key: string): unknown[] {
  if (Array.isArray(value)) return value.flatMap((child: unknown) => renderers(child, key));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, child]) => name === key ? [child] : renderers(child, key));
}
const gridSchema = z.object({ contents: z.array(z.unknown()), header: z.unknown().optional() });
const chipSchema = z.object({ text: z.string(), selected: z.boolean().optional(), tapCommand: z.unknown() });
const continuationSchema = z.object({ token: z.string() });
const tabSchema = z.object({ title: z.string(), selected: z.boolean().optional(), content: z.unknown().optional() });
const metadataSchema = z.object({ externalId: z.string(), title: z.string(), ownerUrls: z.array(z.string()).optional() });

export function videosPage(contents: unknown) {
  const modern = renderers(contents, "lockupViewModel").flatMap((value) => {
    const parsed = z.object({ contentId: videoIdSchema, contentType: z.literal("LOCKUP_CONTENT_TYPE_VIDEO") }).safeParse(value);
    return parsed.success ? [parsed.data.contentId] : [];
  });
  const classic = renderers(contents, "videoRenderer").flatMap((value) => {
    const parsed = z.object({ videoId: videoIdSchema }).safeParse(value);
    return parsed.success ? [parsed.data.videoId] : [];
  });
  const continuationItem = renderers(contents, "continuationItemRenderer")[0];
  const continuation = continuationSchema.safeParse(renderers(continuationItem, "continuationCommand")[0]);
  return { videoIds: [...new Set([...modern, ...classic])], continuation: continuation.success ? continuation.data.token : undefined };
}

/** Filter before limiting, including across continuation pages; a repeated token is a failure. */
export async function selectLatestVideos(
  first: ReturnType<typeof videosPage>,
  next: (token: string) => Promise<ReturnType<typeof videosPage>>,
  limit: number,
  skipIds: readonly string[],
) {
  const skip = new Set(skipIds), seen = new Set<string>(), tokens = new Set<string>();
  const videoIds: string[] = [];
  let skipped = 0, page = first;
  for (;;) {
    for (const id of page.videoIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (skip.has(id)) skipped++;
      else videoIds.push(id);
      if (videoIds.length === limit) return { videoIds, skipped, exhausted: false };
    }
    if (!page.continuation) return { videoIds, skipped, exhausted: true };
    if (tokens.has(page.continuation)) throw new CaptureError("parse");
    tokens.add(page.continuation);
    page = await next(page.continuation);
  }
}

export async function discoverYouTubeChannel(scope: string, limit: number, skipIds: string[]): Promise<BrowserDiscovery> {
  const target = parseYouTubeScope(scope), canonical = canonicalYouTubeUrl(scope);
  if (!target || target.kind === "video" || !canonical) throw new CaptureError("unsupported");
  const budget = operationBudget();
  return withYouTubeTab(async (tabId) => {
    const html = z.string().parse(await mainFetch(tabId, { url: `${canonical}/videos?hl=en`, timeout: budget(), format: "text" }));
    const dataText = /(?:var )?ytInitialData\s*=\s*(\{.*?\});<\/script>/s.exec(html)?.[1];
    const configText = /ytcfg\.set\((\{.*?\})\);/s.exec(html)?.[1];
    if (!dataText || !configText) throw new CaptureError("parse");
    const data: unknown = JSON.parse(dataText);
    const config = z.object({ INNERTUBE_CONTEXT: z.record(z.string(), z.unknown()) }).parse(JSON.parse(configText));
    const metadata = metadataSchema.parse(renderers(data, "channelMetadataRenderer")[0]);
    // An odd owner URL only drops the label, as in resolve: the server then keys by channel ID.
    const channelUrl = creatorSchema.shape.channelUrl.safeParse(metadata.ownerUrls?.[0]).data;
    const creator = creatorSchema.parse({ channelId: metadata.externalId, author: metadata.title, channelUrl });
    const tab = renderers(data, "tabRenderer").map((value) => tabSchema.parse(value)).find((value) => value.selected && value.title === "Videos");
    const gridValue = renderers(tab?.content, "richGridRenderer")[0];
    const grid = gridSchema.safeParse(gridValue);
    // YouTube omits the grid on a successfully resolved channel with no uploads.
    if (!grid.success) {
      if (renderers(tab?.content, "messageRenderer").length) return { creator, videoIds: [], skipped: 0, exhausted: true };
      throw new CaptureError("parse");
    }
    const chips = renderers(grid.data.header, "chipViewModel").map((value) => chipSchema.parse(value));
    const latest = chips.find((chip) => chip.text === "Latest");
    const browse = async (token: string) => {
      const result = await mainFetch(tabId, {
        url: "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false", timeout: budget(), format: "json",
        body: { context: config.INNERTUBE_CONTEXT, continuation: token },
      });
      const appends = [...renderers(result, "appendContinuationItemsAction"), ...renderers(result, "reloadContinuationItemsCommand")];
      const items = appends.flatMap((value) => z.object({ continuationItems: z.array(z.unknown()) }).parse(value).continuationItems);
      if (!appends.length) throw new CaptureError("parse");
      return videosPage(items);
    };
    let first = videosPage(grid.data.contents);
    if (latest) {
      // A selected Latest chip is verified; otherwise explicitly follow its own browse command.
      if (!latest.selected) {
        const command = continuationSchema.parse(renderers(latest.tapCommand, "continuationCommand")[0]);
        first = await browse(command.token);
      }
    } else if (first.videoIds.length) throw new CaptureError("unsupported");
    return { creator, ...await selectLatestVideos(first, browse, limit, skipIds) };
  });
}
