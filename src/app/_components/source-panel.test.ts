// @vitest-environment happy-dom

import { createUIMessageStreamResponse, type UIMessageChunk } from "ai";
import { simulateReadableStream } from "ai/test";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { ChatConversation } from "~/app/_components/chat-conversation";
import {
  CitationChip,
  groupCitedSources,
  SourcePanelProvider,
} from "~/app/_components/source-panel";
import { TooltipProvider } from "~/components/ui/tooltip";
import { captureEvent } from "~/lib/telemetry/client";
import type { CatalogEvidence } from "~/server/domain/citations";

vi.mock("~/lib/telemetry/client", () => ({ captureEvent: vi.fn() }));

vi.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({ chats: { messages: { invalidate: vi.fn() } } }),
    imports: { sources: { useQuery: () => ({}) } },
  },
}));

const citation = {
  n: 1,
  citationId: "chunk-1",
  text: "Evidence text",
  rawText: "Exact transcript text",
  context: "Generated context",
  title: "Example video",
  author: "Creator Name",
  url: "https://youtu.be/UF8uR6Z6KLc?t=65",
  startSec: 65,
  timestamp: "1:05",
};

describe("groupCitedSources", () => {
  it("groups cited moments from the same video without changing their order", () => {
    const secondVideo = {
      ...citation,
      citationId: "chunk-2",
      title: "Second video",
      url: "https://youtu.be/def?t=12",
      startSec: 12,
      timestamp: "0:12",
    };
    const sameVideoLater = {
      ...citation,
      citationId: "chunk-3",
      url: "https://youtu.be/UF8uR6Z6KLc?t=144",
      startSec: 144,
      timestamp: "2:24",
    };

    expect(
      groupCitedSources([citation, secondVideo, sameVideoLater]).map((group) =>
        group.citations.map((item) => item.citationId),
      ),
    ).toEqual([["chunk-1", "chunk-3"], ["chunk-2"]]);
  });
});

const second = {
  ...citation,
  n: 6,
  citationId: "chunk-6",
  title: "Another video",
  url: "https://www.youtube.com/watch?v=N5MExtki_VI&t=754",
  timestamp: "12:34",
  startSec: 754.2,
  rawText: "Another excerpt.",
};

async function render(content: ReactNode, desktop = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: desktop }));
  const container = document.createElement("div");
  // Keep iframe tests offline by attaching only when testing focus.
  if (!desktop) document.body.append(container);
  const root = createRoot(container);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(content));
  return container;
}

function renderChips(cited: CatalogEvidence[], desktop = true) {
  return render(
    createElement(SourcePanelProvider, {
      threadId: "thread",
      children: cited.map((citation) =>
        createElement(CitationChip, {
          key: citation.citationId,
          moment: { messageId: "answer", citation, cited },
          placement: "inline",
        }),
      ),
    }),
    desktop,
  );
}

it("updates the selected moment, unloads playback and captures one event per selection", async () => {
  const container = await renderChips([citation, second]);
  const chip = container.querySelector("button")!;
  expect(container.querySelector("aside")).toBeNull();
  await act(async () => chip.click());
  const panel = container.querySelector("aside")!;
  function expectDetails(item: typeof citation, number: number) {
    expect(panel.querySelector("h2")?.textContent).toBe(item.title);
    expect(panel.querySelector("blockquote")?.textContent).toBe(item.rawText);
    expect(panel.textContent).not.toContain(item.context);
    expect(panel.querySelector("a")?.href).toBe(item.url);
    expect(panel.querySelector("a")?.textContent).toContain(
      `Watch on YouTube at ${item.timestamp}`,
    );
    const selected = panel.querySelector('button[aria-pressed="true"]');
    expect(selected?.getAttribute("aria-label")).toBe(`Open source ${number} at ${item.timestamp}`);
    expect(selected?.textContent).toBe(`[${number}]${item.timestamp}`);
  }
  expectDetails(citation, 1);
  expect(chip.getAttribute("aria-pressed")).toBe("true");
  expect(panel.querySelector("img")?.src).toBe(
    "https://i.ytimg.com/vi/UF8uR6Z6KLc/maxresdefault.jpg",
  );

  const play = [...panel.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Play here"),
  )!;
  await act(async () => play.click());
  const frame = panel.querySelector("iframe")!;
  expect(frame.src).toBe("https://www.youtube-nocookie.com/embed/UF8uR6Z6KLc?start=65&autoplay=1");
  expect(frame.getAttribute("allow")).toBe(
    "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
  );
  expect(frame.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  expect(frame.title).toBe("Example video on YouTube");

  const row = panel.querySelector<HTMLButtonElement>('[aria-label="Open source 2 at 12:34"]')!;
  await act(async () => row.click());
  expect(panel.querySelector("iframe")).toBeNull();
  expectDetails(second, 2);
  expect(panel.querySelector("img")?.src).toBe(
    "https://i.ytimg.com/vi/N5MExtki_VI/maxresdefault.jpg",
  );
  expect(chip.getAttribute("aria-pressed")).toBe("false");
  expect(row.getAttribute("aria-pressed")).toBe("true");
  expect(captureEvent).toHaveBeenCalledTimes(2);
  for (const [index, placement] of ["inline", "sources"].entries()) {
    expect(captureEvent).toHaveBeenNthCalledWith(index + 1, {
      event: "citation_opened",
      properties: { thread_id: "thread", message_id: "answer", placement },
    });
  }
});

it("shows untimed non-YouTube evidence without offering playback or a link", async () => {
  const container = await renderChips([
    {
      ...citation,
      timestamp: undefined,
      startSec: undefined,
      url: "https://www.youtube.com.example.org/watch?v=UF8uR6Z6KLc",
    },
  ]);
  const chip = container.querySelector("button")!;
  expect(chip.textContent).toBe("[1]");
  await act(async () => chip.click());
  expect(container.querySelector("blockquote")?.textContent).toBe(citation.rawText);
  expect(container.querySelector("img, iframe, a")).toBeNull();
  expect(container.textContent).not.toContain("Play here");
});

it("opens a phone sheet without a player or list and returns focus on Escape", async () => {
  const container = await renderChips([citation], false);
  const chip = container.querySelector("button")!;
  await act(async () => chip.click());
  const sheet = document.querySelector('[role="dialog"]')!;
  expect(sheet.querySelector("blockquote")?.textContent).toBe(citation.rawText);
  expect(sheet.querySelector("a")?.href).toBe(citation.url);
  expect(sheet.querySelector("iframe, ul")).toBeNull();
  expect(sheet.textContent).not.toContain("Play here");
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await vi.waitFor(() => {
    expect(sheet.isConnected).toBe(false);
    expect(document.activeElement).toBe(chip);
  });
});

it("returns to the top on selection and keeps the original opener for close", async () => {
  const container = await renderChips([citation, second]);
  document.body.append(container);
  const opener = container.querySelector("button")!;
  await act(async () => opener.click());
  const panel = container.querySelector("aside")!;
  const row = panel.querySelector<HTMLButtonElement>('[aria-label="Open source 2 at 12:34"]')!;
  const close = panel.querySelector<HTMLButtonElement>('[aria-label="Close source details"]')!;
  panel.scrollTop = 550;
  row.focus();
  await act(async () => row.click());
  expect(panel.scrollTop).toBe(0);
  expect(document.activeElement).toBe(close);
  await act(async () => close.click());
  expect(document.activeElement).toBe(opener);
});

it.each(["partial", "earlier", "none"])("retry only discards playback for the replaced answer (%s)", async (which) => {
  const output = { evidence: [citation] };
  const stream = simulateReadableStream<UIMessageChunk>({
    chunkDelayInMs: null,
    chunks: [
      { type: "tool-input-available", toolCallId: "search", toolName: "searchCreatorCatalog", input: {} },
      { type: "tool-output-available", toolCallId: "search", output },
      { type: "text-start", id: "text" },
      { type: "text-delta", id: "text", delta: "Partial [1]." },
      { type: "error", errorText: "Stream failed" },
    ],
  });
  const post = vi.fn()
    .mockResolvedValueOnce(createUIMessageStreamResponse({ stream }))
    .mockReturnValueOnce(new Promise(() => {}));
  vi.stubGlobal("fetch", post);
  const container = await render(createElement(TooltipProvider, {
    children: createElement(ChatConversation, {
      threadId: "thread",
      initialMessages: [{
        id: "previous",
        role: "assistant",
        parts: [
          { type: "tool-searchCreatorCatalog", toolCallId: "earlier", state: "output-available", input: {}, output },
          { type: "text", text: "Earlier [1]." },
        ],
      }],
    }),
  }));
  await act(async () => {
    container.querySelector("textarea")!.value = "Follow-up";
    container.querySelector("form")!.requestSubmit();
  });
  const button = (text: string) => [...container.querySelectorAll("button")].find(
    (button) => button.textContent?.includes(text),
  )!;
  const chips = await vi.waitFor(async () => {
    await act(async () => undefined);
    expect(button("Retry response")).toBeDefined();
    const chips = container.querySelectorAll<HTMLButtonElement>('[aria-label="Open source 1 at 1:05"]');
    expect(chips).toHaveLength(2);
    return chips;
  });
  if (which !== "none") {
    await act(async () => chips[which === "partial" ? 1 : 0]!.click());
    await act(async () => button("Play here").click());
  }
  const player = container.querySelector("iframe");
  expect(player !== null).toBe(which !== "none");
  await act(async () => button("Retry response").click());
  expect(post).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain("Thinking…");
  expect(container.textContent).not.toContain("Partial");
  expect(container.querySelector("iframe")).toBe(which === "earlier" ? player : null);
  expect(container.querySelector("aside") !== null).toBe(which === "earlier");
});
