export const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const youtubeHosts = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "www.youtube-nocookie.com",
]);

export function parseYouTubeUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.port ||
    !youtubeHosts.has(url.hostname)
  ) {
    return null;
  }
  return url;
}

export function youTubeVideoId(url: URL): string | null {
  let id: string | null | undefined;
  if (url.hostname === "youtu.be" || url.hostname === "www.youtu.be") {
    id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  } else if (url.pathname === "/watch") {
    id = url.searchParams.get("v");
  } else {
    id = /^\/(?:embed|shorts|live|v)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  }

  return id && YOUTUBE_VIDEO_ID.test(id) ? id : null;
}

export function isSecureYouTubeVideoUrl(value: string): boolean {
  const url = parseYouTubeUrl(value);
  return url?.protocol === "https:" && youTubeVideoId(url) !== null;
}
