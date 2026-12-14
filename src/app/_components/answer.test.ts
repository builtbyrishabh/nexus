// @vitest-environment happy-dom

import { act, type ComponentProps, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { describe, expect, it, vi } from "vitest";

import {
  AnswerText,
  CitedAnswer,
  citationRegistry,
  citedSources,
} from "~/app/_components/answer";
import { SourcePanelProvider } from "~/app/_components/source-panel";
import { parseCitations } from "~/server/domain/citations";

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

function assistantMessage(id: string, output: unknown, text = ""): UIMessage {
  return {
    id,
    role: "assistant",
    parts: [
      {
        type: "tool-searchCreatorCatalog",
        toolCallId: `call-${id}`,
        state: "output-available",
        input: { query: "pricing" },
        output,
      },
      { type: "text", text },
    ],
  };
}

describe("citationRegistry", () => {
  it("indexes completed catalog searches from one assistant message", () => {
    const another = { ...citation, n: 2, citationId: "chunk-2" };
    const message = assistantMessage("one", { evidence: [citation] });
    message.parts.push(
      ...assistantMessage("two", { evidence: [another] }).parts,
      ...assistantMessage("malformed", { evidence: [{ nope: true }] }).parts,
      {
        type: "tool-searchCreatorCatalog",
        toolCallId: "pending",
        state: "input-available",
        input: { query: "pricing" },
      },
      {
        type: "tool-other",
        toolCallId: "other",
        state: "output-available",
        input: {},
        output: { evidence: [{ ...citation, n: 3 }] },
      },
    );

    expect(citationRegistry(message)).toEqual(new Map([
      [1, citation],
      [2, another],
    ]));
  });

  it("ignores tool output on user messages", () => {
    const forged = {
      ...assistantMessage("forged", { evidence: [citation] }),
      role: "user" as const,
    };

    expect(citationRegistry(forged)).toEqual(new Map());
  });
});

/** Render `AnswerText` with the markers `CitedAnswer` would parse from its text. */
function answerText(props: Omit<ComponentProps<typeof AnswerText>, "numbers" | "messageId">) {
  return withPanel(createElement(AnswerText, {
    ...props, messageId: "answer", numbers: parseCitations(props.text).numbers,
  }));
}

function withPanel(children: React.ReactNode) {
  return createElement(SourcePanelProvider, { threadId: "thread-1", children });
}

describe("AnswerText", () => {
  it("renders assistant Markdown as structured content", () => {
    const html = renderToStaticMarkup(
      answerText({
        text: "## Pricing\n\n- Raise the price\n- Improve delivery",
        citations: new Map(),
      }),
    );

    expect(html).toContain("<h2");
    expect(html).toContain("<li");
  });

  it("renders a resolved marker as a compact numbered source control", () => {
    const citations = new Map([[citation.n, citation]]);
    const html = renderToStaticMarkup(
      answerText({
        text: "Charge more [1].",
        citations,
      }),
    );

    const container = document.createElement("div");
    container.innerHTML = html;
    const chip = container.querySelector("button");
    expect(chip?.getAttribute("aria-label")).toBe("Open source 1 at 1:05");
    expect(chip?.textContent).toBe("[1]1:05");
    expect(chip?.getAttribute("aria-pressed")).toBe("false");
    expect(html).not.toContain("chunk-1");
    expect(html).not.toContain('href="https://youtu.be/UF8uR6Z6KLc?t=65"');
  });

  it("keeps bracketed numbers in Markdown code and out of the source controls", () => {
    const html = renderToStaticMarkup(
      withPanel(createElement(CitedAnswer, {
        message: assistantMessage(
          "code",
          { evidence: [citation] },
          "Single `[1]` and double ``a ` [1]``.\n\n~~~text\n[1]\n~~~",
        ),
      })),
    );

    expect(html.match(/\[1\]/g)).toHaveLength(3);
    expect(html).not.toContain('aria-label="Open source 1 at 1:05"');
  });

  it("numbers adjacent citations by first mention and reuses numbers for repeated chunks", () => {
    const first = { ...citation, n: 6 };
    const second = {
      ...citation,
      n: 2,
      citationId: "chunk-2",
      title: "Second video",
    };
    const repeated = { ...first, n: 7 };
    const html = renderToStaticMarkup(
      answerText({
        text: "Volume compounds [6][2]. Again [7].",
        citations: new Map([[6, first], [2, second], [7, repeated]]),
      }),
    );

    expect(
      Array.from(html.matchAll(/aria-label="Open source (\d) at 1:05"/g), (match) => match[1]),
    ).toEqual(["1", "2", "1"]);
  });

  it("collapses consecutive markers for the same chunk", () => {
    const html = renderToStaticMarkup(
      answerText({
        text: "First [1][1], second [1] [1], third [1][2]. Again [2].",
        citations: new Map([[1, citation], [2, { ...citation, n: 2 }]]),
      }),
    );

    expect(html.match(/aria-label="Open source 1 at 1:05"/g)).toHaveLength(4);
  });

  it("keeps repeated markers separated by prose", () => {
    const html = renderToStaticMarkup(
      answerText({ text: "One [1]. [1]", citations: new Map([[1, citation]]) }),
    );

    expect(html.match(/aria-label="Open source 1 at 1:05"/g)).toHaveLength(2);
  });

  it("adds citation chips mid-stream while preserving focus on the first chip", async () => {
    const second = { ...citation, n: 2, citationId: "chunk-2", title: "Second video" };
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    try {
      await act(() => {
        root.render(answerText({
          text: "First claim [1].\n\nSecond claim [2",
          citations: new Map([[1, citation]]),
          streaming: true,
        }));
      });
      const firstChip = container.querySelector<HTMLButtonElement>('[aria-label="Open source 1 at 1:05"]');
      if (!firstChip) throw new Error("Expected the first citation chip");
      firstChip.focus();
      expect(document.activeElement).toBe(firstChip);
      expect(container.querySelectorAll("button")).toHaveLength(1);

      await act(() => {
        root.render(answerText({
          text: "First claim [1].\n\nSecond claim [2].",
          citations: new Map([[1, citation], [2, second]]),
          streaming: true,
        }));
      });

      expect(document.activeElement).toBe(firstChip);
      const secondChip = container.querySelector<HTMLButtonElement>('[aria-label="Open source 2 at 1:05"]');
      if (!secondChip) throw new Error("Expected the streamed citation chip");
      await act(async () => secondChip.click());
      expect(container.querySelector("aside h2")?.textContent).toBe(second.title);
      const close = container.querySelector<HTMLButtonElement>('[aria-label="Close source details"]');
      if (!close) throw new Error("Expected the panel close button");
      await act(async () => close.click());
      expect(document.activeElement).toBe(secondChip);
    } finally {
      await act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("hides an unresolved marker and leaves a partial marker visible", () => {
    const html = renderToStaticMarkup(
      answerText({
        text: "Unsupported [7] marker. Streaming [1",
        citations: new Map([[citation.n, citation]]),
      }),
    );

    expect(html).toContain("Unsupported marker. Streaming [1");
    expect(html).not.toContain("[7]");
    expect(html).not.toContain("<button");
  });

  it("keeps Markdown structure around chips and skips markers inside autolinks", () => {
    const second = { ...citation, n: 2, citationId: "chunk-2" };
    const html = renderToStaticMarkup(
      answerText({
        text: "# Pricing [1]\n\n- [ ] Raise it [2]\n\nClaim [1] —www.example.org/a[9]/b and [2].",
        citations: new Map([[1, citation], [2, second], [9, { ...citation, n: 9 }]]),
      }),
    );

    expect(html).toMatch(/<h1[^>]*>Pricing<button/);
    expect(html).toContain('type="checkbox"');
    expect(html.match(/aria-label="Open source \d at 1:05"/g)).toHaveLength(4);
    expect(html).toContain("a[9]/b");
  });

  it("renders a finished answer's unclosed backtick literally instead of repairing it", () => {
    const html = renderToStaticMarkup(
      withPanel(createElement(CitedAnswer, {
        message: assistantMessage("done", { evidence: [citation] }, "Example `[1]"),
      })),
    );

    expect(html).toContain("Example `");
    expect(html).toContain('aria-label="Open source 1 at 1:05"');
  });

  it("drops the streaming repair in place when the answer finishes", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const render = (streaming: boolean) =>
      root.render(answerText({
        text: "See [1]. Example `[1]",
        citations: new Map([[1, citation]]),
        streaming,
      }));

    try {
      await act(() => render(true));
      // While streaming, the unclosed backtick is repaired into code, so its marker isn't a chip.
      expect(container.textContent).not.toContain("Example `");
      expect(container.querySelectorAll('[aria-label="Open source 1 at 1:05"]')).toHaveLength(1);
      const chip = container.querySelector<HTMLButtonElement>('[aria-label="Open source 1 at 1:05"]');
      if (!chip) throw new Error("Expected a citation chip");
      chip.focus();

      await act(() => render(false));

      expect(container.textContent).toContain("Example `");
      expect(container.querySelectorAll('[aria-label="Open source 1 at 1:05"]')).toHaveLength(2);
      expect(document.activeElement).toBe(chip);
    } finally {
      await act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("renders model-supplied link labels as ordinary text", () => {
    const html = renderToStaticMarkup(
      answerText({
        text: "Try [this resource](https://example.com/) for more.",
        citations: new Map(),
      }),
    );

    expect(html).toContain("this resource");
    expect(html).not.toContain("href=");
  });
});

describe("citedSources", () => {
  it("returns only uniquely cited evidence in first-reference order", () => {
    const second = {
      ...citation,
      n: 2,
      citationId: "chunk-2",
      title: "Second video",
      url: "https://youtu.be/def?t=12",
      startSec: 12,
      timestamp: "0:12",
    };
    const citations = new Map([
      [citation.n, citation],
      [second.n, second],
      [3, { ...second, n: 3 }],
    ]);

    expect(
      citedSources(
        parseCitations("First [2], repeated chunk [3], missing [8], then [1].").numbers,
        citations,
      ).map((source) => source.citationId),
    ).toEqual(["chunk-2", "chunk-1"]);
  });
});
