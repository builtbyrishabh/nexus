// @vitest-environment happy-dom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  CitationChip,
  groupCitedSources,
  SourcePanelProvider,
} from "~/app/_components/source-panel";
import { captureEvent } from "~/lib/telemetry/client";
import type { CatalogEvidence } from "~/server/domain/citations";

vi.mock("~/lib/telemetry/client", () => ({ captureEvent: vi.fn() }));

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

async function renderChips(cited: CatalogEvidence[], desktop = true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: desktop }));
  const container = document.createElement("div");
  // Only the sheet needs document focus. A detached desktop host keeps iframe tests offline.
  if (!desktop) document.body.append(container);
  const root = createRoot(container);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });
  await act(async () =>
    root.render(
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
    ),
  );
  return container;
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
    expect(panel.querySelector("span")?.textContent).toBe(`[${number}]${item.timestamp}`);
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
