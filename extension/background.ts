import { canonicalYouTubeUrl } from "../src/lib/youtube-url";
import { browserRequestSchema } from "../src/lib/browser-import";
import { CaptureError, captureYouTubeVideo, discoverYouTubeChannel, resolveYouTubeVideo } from "./youtube";

chrome.action.onClicked.addListener(async (tab) => {
  const destination = new URL("/sources", process.env.NEXUS_EXTENSION_ORIGIN);
  destination.searchParams.set("ext", chrome.runtime.id);
  const source = tab.url ? canonicalYouTubeUrl(tab.url) : null;
  if (source) destination.searchParams.set("import", source);
  await chrome.tabs.create({ url: destination.href });
});

chrome.runtime.onMessageExternal.addListener((message: unknown, sender, respond) => {
  if (!sender.url || new URL(sender.url).origin !== process.env.NEXUS_EXTENSION_ORIGIN) return false;
  const request = browserRequestSchema.safeParse(message);
  if (!request.success) { respond({ ok: false, error: "unsupported" }); return false; }
  const input = request.data;
  const operation = input.type === "capture"
    ? captureYouTubeVideo(input.videoId).then((capture) => ({ ok: true, type: "capture", capture }))
    : input.type === "resolve"
      ? resolveYouTubeVideo(input.videoId).then((video) => ({ ok: true, type: "resolve", video }))
    : discoverYouTubeChannel(input.scope, input.limit, input.skipIds).then((discovery) => ({ ok: true, type: "discover", discovery }));
  let settled = false;
  const reply = (response: unknown) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    respond(response);
  };
  const timer = setTimeout(() => reply({ ok: false, error: "timeout" }), 25_000);
  void operation.then(reply, (error: unknown) => {
    const code = error instanceof CaptureError ? error.code
      : error instanceof Error && /timeout|aborted/i.test(error.message) ? "timeout"
      : error instanceof Error && /blocked|fetch/i.test(error.message) ? "blocked" : "parse";
    reply({ ok: false, error: code });
  });
  return true;
});
