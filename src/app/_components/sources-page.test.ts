// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import SuperJSON from "superjson";
import { afterEach, expect, it, vi } from "vitest";

import { SourcesPage } from "~/app/_components/sources-page";
import type { BrowserDiscovery } from "~/lib/browser-import";
import { api, type RouterOutputs } from "~/trpc/react";

vi.mock("~/server/api/root", () => ({}));
vi.mock("@clerk/nextjs", () => ({
  useAuth: () => ({ isSignedIn: true, userId: "user-1" }),
  useUser: () => ({ user: null }),
  Show: ({ when, children }: { when: string; children: ReactNode }) => (when === "signed-in" ? children : null),
}));

const extensionId = "abcdefghijklmnopabcdefghijklmnop";
const discovery: BrowserDiscovery = {
  creator: { channelId: "UCAuUUnT6oDeKwE6v1NGQxug", author: "TED", channelUrl: "http://www.youtube.com/@TED" },
  videoIds: ["5e37ZT3SQbk"],
  skipped: 0,
  exhausted: false,
};

type Library = RouterOutputs["imports"]["capacity"];
const emptyLibrary: Library = { limit: 10, used: 0, remaining: 10, skipIds: [] };
const fullLibrary: Library = { limit: 10, used: 10, remaining: 0, skipIds: Array.from({ length: 10 }, (_, index) => `video-${index}`) };

/**
 * Render the Sources page opened from a Chrome handoff, against a stubbed extension and API. Each
 * capacity fetch takes the next library state; the last one repeats.
 */
async function renderHandoff(extensionReplies: unknown[], libraries: Library[] = [emptyLibrary]) {
  const sendMessage = vi.fn((_id: string, _request: unknown, reply: (response: unknown) => void) => {
    reply(extensionReplies.shift());
  });
  vi.stubGlobal("chrome", { runtime: { sendMessage, lastError: undefined } });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const trpcClient = api.createClient({
    links: [httpLink({
      url: "http://localhost/api/trpc",
      transformer: SuperJSON,
      fetch: async (input) => {
        const path = new URL(String(input)).pathname;
        const data = path.endsWith("/imports.capacity") ? (libraries.length > 1 ? libraries.shift() : libraries[0]) : [];
        return Response.json({ result: { data: SuperJSON.serialize(data) } });
      },
    })],
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(
    createElement(QueryClientProvider, { client: queryClient },
      createElement(api.Provider, {
        client: trpcClient,
        queryClient,
        children: createElement(NuqsTestingAdapter, {
          searchParams: { import: "https://www.youtube.com/@TED", ext: extensionId },
          children: createElement(SourcesPage),
        }),
      }),
    ),
  ));
  onCleanup(() => act(async () => root.unmount()).then(() => queryClient.clear()));
  const waitForText = (text: string) => vi.waitFor(async () => {
    await act(async () => undefined);
    expect(container.textContent).toContain(text);
  });
  return { container, sendMessage, waitForText };
}

const buttonNamed = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll("button")].find((button) => button.textContent === name);

const cleanups: Array<() => Promise<unknown>> = [];
const onCleanup = (cleanup: () => Promise<unknown>) => cleanups.push(cleanup);
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.unstubAllGlobals();
});

it.each([
  { library: "unchanged", skipIds: [] },
  // Another tab imported a video meanwhile: the retry must skip it rather than offer it again.
  { library: "changed in another tab", skipIds: ["UF8uR6Z6KLc"] },
])("looks the channel up again against a refreshed library when Try again follows a failed lookup ($library)", async ({ skipIds }) => {
  const { container, sendMessage, waitForText } = await renderHandoff(
    [{ ok: false, error: "blocked" }, { ok: true, type: "discover", discovery }],
    [emptyLibrary, { ...emptyLibrary, used: skipIds.length, remaining: 10 - skipIds.length, skipIds }],
  );
  await waitForText("Channel discovery failed (blocked)");

  await act(async () => buttonNamed(container, "Try again")?.click());
  await waitForText("Found 1 new video");
  expect(sendMessage).toHaveBeenCalledTimes(2);
  expect(sendMessage.mock.calls[1]?.[1]).toMatchObject({ type: "discover", skipIds });
});

it("drops the failed lookup when Try again finds the library filled in another tab", async () => {
  const { container, sendMessage, waitForText } = await renderHandoff(
    [{ ok: false, error: "blocked" }],
    [emptyLibrary, fullLibrary],
  );
  await waitForText("Channel discovery failed (blocked)");

  await act(async () => buttonNamed(container, "Try again")?.click());
  await waitForText("0 slots available");
  expect(container.textContent).not.toContain("Channel discovery failed");
  expect(buttonNamed(container, "Import latest videos")?.disabled).toBe(true);
  expect(sendMessage).toHaveBeenCalledOnce();
});

it.each([
  { channel: "with no videos", skipped: 0, text: "This channel has no videos to import." },
  { channel: "already imported", skipped: 3, text: "You already have every video from this channel." },
])("says why a channel $channel has nothing to import", async ({ skipped, text }) => {
  const { waitForText } = await renderHandoff([
    { ok: true, type: "discover", discovery: { ...discovery, videoIds: [], skipped, exhausted: true } },
  ]);
  await waitForText(text);
});

it("still opens the Chrome handoff when the browser denies storage", async () => {
  const denied = () => { throw new DOMException("Storage is disabled", "SecurityError"); };
  vi.stubGlobal("localStorage", { getItem: denied, setItem: denied });
  const { sendMessage, waitForText } = await renderHandoff([{ ok: true, type: "discover", discovery }]);
  await waitForText("Found 1 new video");
  expect(sendMessage).toHaveBeenCalledOnce();
});
