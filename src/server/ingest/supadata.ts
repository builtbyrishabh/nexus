import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

import { canonicalYouTubeUrl, youtubeChannelId, youtubeVideoId } from "~/lib/youtube-url";
import type { Segment, SourceRef } from "~/server/domain/types";
import { metaText } from "~/server/ingest/meta-text";

const transcriptResponse = z.object({
  content: z.array(z.object({
    text: z.string(),
    offset: z.number().nonnegative(),
    duration: z.number().nonnegative(),
  })),
});
const jobStatus = z.object({ status: z.enum(["queued", "active", "completed", "failed"]) });
const channelResponse = z.object({
  id: z.string().regex(youtubeChannelId),
  name: z.string().trim().min(1),
  handle: z.string().trim().min(1).nullish(),
});
const channelVideosResponse = z.object({
  videoIds: z.array(z.string().regex(youtubeVideoId)),
});

async function request(url: URL, apiKey: string, signal: AbortSignal): Promise<Response> {
  for (let attempt = 0; attempt < 4; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, { headers: { "x-api-key": apiKey }, signal });
    } catch (error) {
      if (signal.aborted || attempt === 3) throw error;
      await delay(1000 * (attempt + 1), undefined, { signal });
      continue;
    }
    if ((response.status === 429 || response.status >= 500) && attempt < 3) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 10_000)
        : 1000 * (attempt + 1);
      await delay(delayMs, undefined, { signal });
      continue;
    }
    return response;
  }
  throw new Error("Supadata retry limit reached");
}

/** Resolve a channel once, then request its regular uploads by the canonical ID. */
export async function discoverSupadataChannel(
  scope: string,
  limit: number,
  apiKey: string,
) {
  const channelUrl = new URL("https://api.supadata.ai/v1/youtube/channel");
  channelUrl.searchParams.set("id", canonicalYouTubeUrl(scope) ?? scope);
  const signal = AbortSignal.timeout(45_000);
  const channel = await request(channelUrl, apiKey, signal);
  if (!channel.ok) {
    throw new Error(`Could not resolve YouTube channel (Supadata HTTP ${channel.status})`);
  }
  const identity = channelResponse.safeParse(await channel.json());
  if (!identity.success) throw new Error("Supadata returned invalid channel details");

  const videosUrl = new URL("https://api.supadata.ai/v1/youtube/channel/videos");
  videosUrl.searchParams.set("id", identity.data.id);
  videosUrl.searchParams.set("type", "video");
  videosUrl.searchParams.set("limit", String(limit));
  const videos = await request(videosUrl, apiKey, signal);
  if (!videos.ok) {
    throw new Error(`Could not list YouTube uploads (Supadata HTTP ${videos.status})`);
  }
  const uploads = channelVideosResponse.safeParse(await videos.json());
  if (!uploads.success) throw new Error("Supadata returned an invalid upload list");

  const refs: SourceRef[] = [...new Set(uploads.data.videoIds)]
    .slice(0, limit)
    .map((externalId) => ({ kind: "youtube_video", externalId }));
  return {
    creatorHandle: identity.data.handle?.replace(/^@/, "").toLowerCase() || identity.data.id,
    refs,
  };
}

/** Title and author for one video. Undefined on any failure: metadata never fails an import. */
export async function fetchSupadataMeta(
  videoUrl: string,
  apiKey: string,
): Promise<{ title?: string; author?: string } | undefined> {
  const url = new URL("https://api.supadata.ai/v1/metadata");
  url.searchParams.set("url", videoUrl);
  try {
    const response = await request(url, apiKey, AbortSignal.timeout(20_000));
    if (!response.ok) return undefined;
    const data = (await response.json()) as { title?: unknown; author?: { displayName?: unknown } | null };
    return { title: metaText(data.title), author: metaText(data.author?.displayName) };
  } catch {
    return undefined;
  }
}

/** Fetch only existing captions. `mode=native` never starts paid AI transcription. */
export async function fetchSupadataCaptions(
  videoId: string,
  apiKey: string,
): Promise<Segment[] | undefined> {
  const signal = AbortSignal.timeout(120_000);
  const url = new URL("https://api.supadata.ai/v1/transcript");
  url.searchParams.set("url", `https://www.youtube.com/watch?v=${videoId}`);
  url.searchParams.set("lang", "en");
  url.searchParams.set("text", "false");
  url.searchParams.set("mode", "native");

  try {
    let response = await request(url, apiKey, signal);
    if (response.status === 206) return undefined;
    if (!response.ok) throw new Error(`${videoId}: Supadata HTTP ${response.status}`);
    let payload: unknown = await response.json();

    if (response.status === 202) {
      const job = z.object({ jobId: z.string().min(1) }).safeParse(payload);
      if (!job.success) throw new Error(`${videoId}: Supadata returned an invalid job ID`);
      const jobUrl = new URL(`https://api.supadata.ai/v1/transcript/${encodeURIComponent(job.data.jobId)}`);
      for (;;) {
        response = await request(jobUrl, apiKey, signal);
        if (response.status === 206) return undefined;
        if (!response.ok) throw new Error(`${videoId}: Supadata job HTTP ${response.status}`);
        payload = await response.json();
        const status = jobStatus.safeParse(payload);
        if (!status.success) throw new Error(`${videoId}: Supadata returned an invalid job status`);
        if (status.data.status === "completed") break;
        if (status.data.status === "failed") throw new Error(`${videoId}: Supadata transcript job failed`);
        await delay(1000, undefined, { signal });
      }
    }

    const parsed = transcriptResponse.safeParse(payload);
    if (!parsed.success) throw new Error(`${videoId}: Supadata returned an invalid response`);
    const segments = parsed.data.content
      .filter((entry) => entry.text.trim())
      .map((entry) => ({
        text: entry.text.trim(),
        startSec: entry.offset / 1000,
        endSec: (entry.offset + entry.duration) / 1000,
      }));
    if (segments.length === 0) throw new Error(`${videoId}: Supadata caption track returned no text`);
    return segments;
  } catch (error) {
    if (signal.aborted) throw new Error(`${videoId}: Supadata request timed out`, { cause: error });
    throw error;
  }
}
