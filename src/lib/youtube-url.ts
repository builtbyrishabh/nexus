import { z } from "zod";

/** A bare YouTube video ID, as it appears in `watch?v=`. */
export const youtubeVideoId = /^[A-Za-z0-9_-]{11}$/;
export const channelId = /^UC[A-Za-z0-9_-]{22}$/;
const channelHandle = /^@[\p{L}\p{M}\p{N}_.·-]+$/u;
const channelHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const channelPath = /^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/(?:featured|videos|shorts|streams|live|playlists|community|posts|releases|podcasts|about|channels|store))?$/;

type YouTubeScope =
  | { kind: "video"; id: string; url: URL | null }
  | { kind: "channel-id"; id: string }
  | { kind: "channel-url"; url: URL };

/** Interpret supported YouTube links and the IDs and handles accepted by imports. */
export function parseYouTubeScope(input: string): YouTubeScope | null {
  const value = input.trim();
  if (youtubeVideoId.test(value)) return { kind: "video", id: value, url: null };
  if (channelId.test(value)) return { kind: "channel-id", id: value };
  if (channelHandle.test(value)) {
    return { kind: "channel-url", url: new URL(`https://www.youtube.com/${value}`) };
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username || url.password || url.port
  ) return null;

  const path = url.pathname.replace(/\/$/, "");
  let id: string | null | undefined;
  if (url.hostname === "youtu.be" || url.hostname === "www.youtu.be") {
    id = path.slice(1);
  } else if (url.hostname === "www.youtube-nocookie.com") {
    id = /^\/embed\/([^/]+)$/.exec(path)?.[1];
  } else if (channelHosts.has(url.hostname)) {
    if (channelPath.test(path)) {
      const [, prefix, channel] = path.split("/");
      if (prefix === "channel" && !channelId.test(channel ?? "")) return null;
      return { kind: "channel-url", url };
    }
    id = path === "/watch"
      ? url.searchParams.get("v")
      : /^\/(?:embed|shorts|live|v)\/([^/]+)$/.exec(path)?.[1];
  }

  return id && youtubeVideoId.test(id) ? { kind: "video", id, url } : null;
}

export const youTubeScopeSchema = z.string().trim()
  .min(1, "Enter a YouTube source.")
  .max(500, "Enter a YouTube source of 500 characters or fewer.")
  .refine(
    (value) => parseYouTubeScope(value) !== null,
    "Enter a YouTube channel URL, @handle, channel ID, or video.",
  );

/** Only verified HTTPS video links can supply media or outbound destinations. */
export function youTubeVideoId(value: string): string | null {
  const scope = parseYouTubeScope(value);
  return scope?.kind === "video" && scope.url?.protocol === "https:" ? scope.id : null;
}

export function isSecureYouTubeVideoUrl(value: string): boolean {
  return youTubeVideoId(value) !== null;
}

export function youTubeThumbnail(id: string, size: "hqdefault" | "maxresdefault") {
  return `https://i.ytimg.com/vi/${id}/${size}.jpg`;
}

/** YouTube's oEmbed answer names the video's channel URL (`author_url`) without an API key. */
export function youTubeOembedUrl(id: string) {
  return `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`;
}

export function youTubeEmbedUrl(id: string, startSec?: number) {
  const start = startSec === undefined ? "" : `start=${Math.floor(startSec)}&`;
  return `https://www.youtube-nocookie.com/embed/${id}?${start}autoplay=1`;
}

/** Keep only the source identity when handing a tab to Nexus or a provider. */
export function canonicalYouTubeUrl(input: string): string | null {
  const scope = parseYouTubeScope(input);
  if (!scope) return null;
  if (scope.kind === "video") return `https://www.youtube.com/watch?v=${scope.id}`;
  if (scope.kind === "channel-id") return `https://www.youtube.com/channel/${scope.id}`;

  const segments = scope.url.pathname.split("/");
  const path = segments[1]?.startsWith("@") ? segments.slice(0, 2) : segments.slice(0, 3);
  return `https://www.youtube.com${path.join("/")}`;
}

/**
 * Nexus's one creator identity: YouTube's @handle lowercased, else the stable channel ID.
 * `vanity` is YouTube's own channel URL (oEmbed `author_url`, a channel's `ownerUrls` or vanity URL).
 */
export function creatorHandleOf(
  vanity: string | undefined,
  channelId: string,
): string {
  return creatorHandleOfUrl(vanity) || channelId;
}

/** The creator a YouTube channel URL names (lowercased @handle or channel ID), if it names one. */
export function creatorHandleOfUrl(vanity: string | undefined): string | undefined {
  const creator = vanity ? parseYouTubeScope(vanity) : null;
  if (creator?.kind !== "channel-url") return undefined;
  const [, prefix, id] = creator.url.pathname.split("/");
  if (prefix === "channel") return id;
  if (prefix?.startsWith("@")) {
    try {
      return decodeURIComponent(prefix.slice(1)).toLowerCase();
    } catch {
      return undefined;
    }
  }
}
