import { canonicalYouTubeUrl } from "../src/lib/youtube-url";

chrome.action.onClicked.addListener(async (tab) => {
  const destination = new URL("/sources", process.env.NEXUS_EXTENSION_ORIGIN);
  const source = tab.url ? canonicalYouTubeUrl(tab.url) : null;
  if (source) destination.searchParams.set("import", source);
  await chrome.tabs.create({ url: destination.href });
});
