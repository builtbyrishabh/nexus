/** A bare YouTube video ID, as it appears in `watch?v=`. */
export const youtubeVideoId = /^[A-Za-z0-9_-]{11}$/;
export const youtubeChannelId = /^UC[A-Za-z0-9_-]{22}$/;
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
  if (youtubeChannelId.test(value)) return { kind: "channel-id", id: value };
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
      if (prefix === "channel" && !youtubeChannelId.test(channel ?? "")) return null;
      return { kind: "channel-url", url };
    }
    id = path === "/watch"
      ? url.searchParams.get("v")
      : /^\/(?:embed|shorts|live|v)\/([^/]+)$/.exec(path)?.[1];
  }

  return id && youtubeVideoId.test(id) ? { kind: "video", id, url } : null;
}

export function isSecureYouTubeVideoUrl(value: string): boolean {
  const scope = parseYouTubeScope(value);
  return scope?.kind === "video" && scope.url?.protocol === "https:";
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
