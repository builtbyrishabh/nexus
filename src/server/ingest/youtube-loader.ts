import { AsyncLocalStorage } from "node:async_hooks";
import { setTimeout as delay } from "node:timers/promises";

import { Innertube, Log } from "youtubei.js";
import { YoutubeTranscript } from "youtube-transcript";

import { env } from "~/env";
import type {
  ChannelScope,
  Segment,
  SourceLoader,
  SourceMeta,
  SourceRef,
  Transcript,
} from "~/server/domain/types";
import {
  assertWithinCap,
  STT_PROVIDER,
  transcribeAudio,
} from "~/server/ingest/stt";
import { metaText } from "~/server/ingest/meta-text";
import { fetchSupadataCaptions, fetchSupadataMeta } from "~/server/ingest/supadata";

type TranscriptEntry = { text: string; offset: number; duration: number };

/**
 * Canonicalize any accepted YouTube input to its 11-character video ID. The rest of Nexus
 * (DB identity, oEmbed lookup, citation deep-links) keys off this single canonical form, so a
 * bare ID, a `watch?v=` URL, and a `youtu.be` short URL all resolve to one source. Anything
 * that isn't recognizably a YouTube video is rejected here rather than silently persisted.
 */
export function toVideoId(input: string): string {
  const raw = input.trim();

  // Bare video ID (YouTube IDs are 11 chars of the URL-safe base64 alphabet).
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Not a YouTube video ID or URL: ${input}`);
  }

  const host = url.hostname.replace(/^www\./, "");
  const isId = (v: string | null | undefined): v is string =>
    !!v && /^[A-Za-z0-9_-]{11}$/.test(v);

  if (host === "youtu.be") {
    const id = url.pathname.slice(1).split("/")[0];
    if (isId(id)) return id;
  } else if (host === "youtube.com" || host === "m.youtube.com") {
    const v = url.searchParams.get("v");
    if (isId(v)) return v;
    // /embed/<id>, /shorts/<id>, /live/<id>, /v/<id>
    const m = /^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/.exec(
      url.pathname,
    );
    if (isId(m?.[1])) return m[1];
  }

  throw new Error(`Could not extract a YouTube video ID from: ${input}`);
}

/**
 * The youtube-transcript library reports offset/duration in milliseconds on its primary (srv3)
 * path but seconds on the classic fallback, with no flag telling us which. A single caption line
 * lasts a few seconds, so a typical per-segment duration above ~100 can only be milliseconds —
 * a discriminator that holds regardless of total video length (unlike a total-span heuristic,
 * which fails for short videos). Normalize to seconds here, at the YouTube boundary.
 */
export function toSeconds(transcript: TranscriptEntry[]): Segment[] {
  const durations = transcript
    .map((t) => t.duration)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  const median = durations.length
    ? durations[Math.floor(durations.length / 2)]!
    : 0;
  const divisor = median > 100 ? 1000 : 1;

  return transcript.map((t) => ({
    text: t.text,
    startSec: t.offset / divisor,
    endSec: (t.offset + t.duration) / divisor,
  }));
}

type VideoMeta = Partial<Pick<SourceMeta, "title" | "author">>;

/**
 * Title and author, free when possible. oEmbed answers 401 for videos whose owner disabled
 * embedding, so missing fields come from Supadata when configured (the hosted path: direct
 * YouTube calls get bot-challenged on Vercel) or from Innertube locally.
 */
async function fetchMeta(videoId: string, url: string): Promise<VideoMeta> {
  const oembed = await oembedMeta(url);
  if (oembed.title && oembed.author) return oembed;
  const fallback = env.SUPADATA_API_KEY
    ? await fetchSupadataMeta(url, env.SUPADATA_API_KEY)
    : await innertubeMeta(videoId);
  return { title: oembed.title ?? fallback?.title, author: oembed.author ?? fallback?.author };
}

async function oembedMeta(url: string): Promise<VideoMeta> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) return {};
    const data = (await res.json()) as { title?: unknown; author_name?: unknown };
    return { title: metaText(data.title), author: metaText(data.author_name) };
  } catch {
    return {};
  }
}

const INNERTUBE_META_TIMEOUT_MS = 15_000;
const INNERTUBE_SESSION_TIMEOUT_MS = 30_000;

/**
 * Reject if `work` outlives `ms`. A race rather than an abort, because the shared session's fetch
 * also serves long STT audio downloads, which must not inherit a metadata or session timeout.
 */
function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
    timer.unref();
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

/**
 * The abort signal of the metadata lookup running in the current async context. The shared
 * session's fetch reads it, so only requests made inside `innertubeMeta` are cancelled at the
 * deadline; STT downloads on the same session run outside this scope and keep their own lifetime.
 */
const metadataSignal = new AsyncLocalStorage<AbortSignal>();

const INNERTUBE_META_ATTEMPTS = 3;

/** Local-only fallback: retried, cancelled at its deadline, and never fails the import. */
async function innertubeMeta(videoId: string): Promise<VideoMeta | undefined> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new Error("Innertube metadata timed out")), INNERTUBE_META_TIMEOUT_MS);
  timer.unref();
  const { signal } = deadline;
  const lookup = metadataSignal.run(signal, async () => {
    const yt = await getInnertube();
    for (let attempt = 1; ; attempt++) {
      signal.throwIfAborted();
      try {
        return (await yt.getBasicInfo(videoId)).basic_info;
      } catch (error) {
        if (signal.aborted || attempt === INNERTUBE_META_ATTEMPTS) throw error;
        await delay(1000 * attempt, undefined, { signal });
      }
    }
  });
  try {
    const basicInfo = await withDeadline(lookup, INNERTUBE_META_TIMEOUT_MS, "Innertube metadata");
    return { title: metaText(basicInfo.title), author: metaText(basicInfo.author) };
  } catch {
    deadline.abort(); // stop whatever is still in flight, e.g. after a session start that timed out
    lookup.catch(() => undefined); // its late rejection has nobody left to handle it
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** Pause before confirming an empty caption-track list with a fresh player lookup. */
const NO_CAPTIONS_RECHECK_MS = 2_000;

/** Whether YouTube lists caption tracks for the video; throws if the player refuses it. */
async function hasCaptionTracks(videoId: string): Promise<boolean> {
  const info = await (await getInnertube()).getBasicInfo(videoId, { client: AUDIO_CLIENT });
  const playability = info.playability_status;
  if (playability?.status !== "OK") {
    throw new Error(
      `${videoId}: YouTube player returned ${playability?.status ?? "UNKNOWN"}${playability?.reason ? ` (${playability.reason})` : ""}`,
    );
  }
  return Boolean(info.captions?.caption_tracks?.length);
}

/**
 * Only a playable video with no caption tracks may use paid speech-to-text. The player
 * occasionally omits the tracks of a captioned video (seen on a Short), so an empty list
 * is confirmed with one fresh lookup before it counts.
 */
async function fetchCaptions(videoId: string): Promise<Segment[] | undefined> {
  if (env.SUPADATA_API_KEY) {
    return fetchSupadataCaptions(videoId, env.SUPADATA_API_KEY);
  }
  if (!(await hasCaptionTracks(videoId))) {
    await delay(NO_CAPTIONS_RECHECK_MS);
    if (!(await hasCaptionTracks(videoId))) return undefined;
  }

  let httpFailure: string | undefined;
  const transcriptFetch: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    if (!response.ok) httpFailure = `HTTP ${response.status} at ${new URL(String(input)).pathname}`;
    return response;
  };
  let entries: TranscriptEntry[];
  try {
    // The library performs its own player lookup, so let it select from that lookup.
    entries = await YoutubeTranscript.fetchTranscript(videoId, { fetch: transcriptFetch });
  } catch (error) {
    if (httpFailure) throw new Error(`${videoId}: caption retrieval returned ${httpFailure}`, { cause: error });
    throw error;
  }
  const nonblank = entries.filter((entry) => entry.text.trim());
  if (nonblank.length === 0) throw new Error(`${videoId}: caption track returned no text`);
  return toSeconds(nonblank);
}

/**
 * Innertube client for stream URLs. YouTube now demands a proof-of-origin token from the WEB,
 * MWEB, IOS and ANDROID clients: without one the CDN either refuses to hand out a URL or 403s
 * every byte past the first megabyte (measured). VISIONOS is the client that still serves a
 * complete audio stream token-free; if it stops, this constant is the one thing to change.
 */
const AUDIO_CLIENT = "VISIONOS";

/**
 * The paid path, in guard order: flag → known duration under the cap → download audio into
 * memory (AssemblyAI does not accept YouTube URLs) → one `transcribe()` call. Nothing is
 * downloaded until every guard has passed.
 */
async function sttTranscript(videoId: string): Promise<Transcript> {
  if (!env.TRANSCRIBE_FALLBACK) {
    throw new Error(
      `${videoId} has no captions; set TRANSCRIBE_FALLBACK=true to transcribe it (paid)`,
    );
  }
  const yt = await getInnertube();
  const info = await yt.getBasicInfo(videoId, { client: AUDIO_CLIENT });
  const durationSec = info.basic_info.duration;
  assertWithinCap(videoId, durationSec);

  console.error(
    `[stt] ${videoId}: no captions — transcribing ${Math.round((durationSec ?? 0) / 60)} min via ${STT_PROVIDER}`,
  );
  const stream = await info.download({ type: "audio", quality: "best", client: AUDIO_CLIENT });
  const audio = new Uint8Array(await new Response(stream).arrayBuffer());
  const segments = await transcribeAudio(audio);
  return { segments, provenance: "stt", sttProvider: STT_PROVIDER };
}

/** One Innertube session per process (it fetches YouTube's client config on create). */
let innertube: Promise<Innertube> | undefined;
function getInnertube(): Promise<Innertube> {
  Log.setLevel(Log.Level.NONE); // YouTube's parser warnings are noise for our purposes.
  if (!innertube) {
    // Bound the start. A failed or timed-out start aborts its own in-flight requests and is
    // forgotten (by identity, so a newer session is never evicted) so the next call retries.
    // That abort only reaches startup requests; afterwards a request is cancelled only by its own
    // signal or by an enclosing metadata lookup's deadline (see `metadataSignal`).
    const startup = new AbortController();
    let ready = false;
    const session = withDeadline(
      Innertube.create({
        fetch: (input, init) => {
          const signals = [init?.signal, ready ? undefined : startup.signal, metadataSignal.getStore()];
          const active = signals.filter((s): s is AbortSignal => s instanceof AbortSignal);
          return fetch(input, active.length ? { ...init, signal: AbortSignal.any(active) } : init);
        },
      }),
      INNERTUBE_SESSION_TIMEOUT_MS,
      "Innertube session start",
    ).then((yt) => {
      ready = true;
      return yt;
    });
    innertube = session;
    session.catch(() => {
      startup.abort();
      if (innertube === session) innertube = undefined;
    });
  }
  return innertube;
}

/**
 * Turn a channel scope into a UC channel id, letting youtubei.js do the recognising:
 * a video (id/URL) resolves to its owner via `getBasicInfo`; a handle or channel URL goes
 * through YouTube's own `resolveURL`; anything else is taken as a channel id and validated by
 * `getChannel`. No hand-written channel-id parsing.
 */
async function resolveChannelId(scope: ChannelScope): Promise<string> {
  const yt = await getInnertube();
  const raw = scope.trim();

  let videoId: string | undefined;
  try {
    videoId = toVideoId(raw);
  } catch {
    /* not a video — fall through */
  }
  if (videoId) {
    const owner = (await yt.getBasicInfo(videoId)).basic_info.channel_id;
    if (!owner) throw new Error(`Could not resolve the channel of video ${videoId}`);
    return owner;
  }

  if (raw.startsWith("@") || /^https?:\/\//.test(raw)) {
    const url = raw.startsWith("@") ? `https://www.youtube.com/${raw}` : raw;
    const browseId = (await yt.resolveURL(url)).payload?.browseId as
      | string
      | undefined;
    if (!browseId) throw new Error(`Not a YouTube channel: ${scope}`);
    return browseId;
  }

  return raw;
}

/** The slice of youtubei.js's Channel / continuation objects that paging needs. */
type VideoFeed = {
  videos: readonly unknown[];
  has_continuation: boolean;
  getContinuation(): Promise<VideoFeed>;
};

type YouTubeChannel = {
  metadata: {
    external_id?: string;
    title?: string;
    vanity_channel_url?: string;
  };
  getVideos(): Promise<VideoFeed>;
};

export type DiscoveredYouTubeChannel = {
  channelId: string;
  creatorHandle: string;
  displayName?: string;
  refs: SourceRef[];
};

/** Prefer YouTube's canonical @handle, with its stable channel id as the fallback identity. */
export function creatorHandleOf(
  vanityUrl: string | undefined,
  channelId: string,
): string {
  if (vanityUrl) {
    try {
      const segment = new URL(vanityUrl).pathname.split("/").filter(Boolean)[0];
      if (segment?.startsWith("@") && segment.length > 1) {
        return decodeURIComponent(segment.slice(1)).toLowerCase();
      }
    } catch {
      // External metadata can be malformed; the stable channel id remains valid.
    }
  }
  return channelId;
}

async function* discoverVideos(
  channel: Pick<YouTubeChannel, "getVideos">,
  limit?: number,
): AsyncGenerator<SourceRef> {
  let feed = await channel.getVideos();
  let yielded = 0;

  for (;;) {
    for (const item of feed.videos) {
      // Current layouts use `content_id`; older ones use `video_id`.
      const videoId = videoIdOf(item);
      if (!videoId) continue;
      if (limit !== undefined && yielded >= limit) return;
      yielded++;
      yield { kind: "youtube_video", externalId: videoId };
    }
    if (!feed.has_continuation) return;
    feed = await feed.getContinuation();
  }
}

async function loadChannel(
  scope: ChannelScope,
): Promise<{ channelId: string; channel: YouTubeChannel }> {
  const yt = await getInnertube();
  const channelId = await resolveChannelId(scope);
  return { channelId, channel: await yt.getChannel(channelId) };
}

/** Resolve canonical channel identity and the exact bounded discovery set for a job. */
export async function discoverYoutubeChannel(
  scope: ChannelScope,
  limit: number,
): Promise<DiscoveredYouTubeChannel> {
  const { channel, channelId } = await loadChannel(scope);

  const refs: SourceRef[] = [];
  for await (const ref of discoverVideos(channel, limit)) refs.push(ref);

  return {
    channelId,
    creatorHandle: creatorHandleOf(
      channel.metadata.vanity_channel_url,
      channelId,
    ),
    displayName: channel.metadata.title,
    refs,
  };
}

/** SourceLoader for YouTube: discovery via Innertube, captions via Supadata when configured. */
export const youtubeLoader: SourceLoader = {
  async *discover(scope, { limit } = {}) {
    const { channel } = await loadChannel(scope);
    yield* discoverVideos(channel, limit);
  },

  async loadTranscript(ref): Promise<Transcript> {
    const videoId = toVideoId(ref.externalId);
    const segments = await fetchCaptions(videoId);
    if (segments) return { segments, provenance: "captions" };
    if (env.SUPADATA_API_KEY) {
      throw new Error(`${videoId}: Supadata found no native captions; AI transcription is not enabled`);
    }
    return sttTranscript(videoId);
  },

  /** The videoId stands in as the title only when every lookup fails (see `hasPlaceholderMeta`). */
  async loadMeta(ref): Promise<SourceMeta> {
    const videoId = toVideoId(ref.externalId);
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const meta = await fetchMeta(videoId, url);
    return {
      kind: "youtube_video",
      externalId: videoId,
      title: meta.title ?? videoId,
      url,
      author: meta.author,
    };
  },
};

function videoIdOf(item: unknown): string | undefined {
  if (typeof item !== "object" || item === null) return undefined;
  if ("content_id" in item && "content_type" in item) {
    return item.content_type === "VIDEO" ? String(item.content_id) : undefined;
  }
  if ("video_id" in item) return String(item.video_id);
  return undefined;
}
