// @vitest-environment happy-dom

import { act, type ComponentProps, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { describe, expect, it, vi } from "vitest";

import {
  AnswerText,
  CitedAnswer,
  SourceDetail,
  SourcesFooter,
  citationRegistry,
  citedSources,
  groupCitedSources,
} from "~/app/_components/answer";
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
function answerText(props: Omit<ComponentProps<typeof AnswerText>, "numbers">) {
  return createElement(AnswerText, { ...props, numbers: parseCitations(props.text).numbers });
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

    expect(html).toContain("<button");
    expect(html).toContain('aria-label="Open source 1"');
    expect(html).toContain(">1</button>");
    expect(html).not.toContain("chunk-1");
    expect(html).not.toContain('href="https://youtu.be/UF8uR6Z6KLc?t=65"');
  });

  it("keeps bracketed numbers in Markdown code and out of the source controls", () => {
    const html = renderToStaticMarkup(
      createElement(CitedAnswer, {
        message: assistantMessage(
          "code",
          { evidence: [citation] },
          "Single `[1]` and double ``a ` [1]``.\n\n~~~text\n[1]\n~~~",
        ),
        threadId: "thread-1",
      }),
    );

    expect(html.match(/\[1\]/g)).toHaveLength(3);
    expect(html).not.toContain('aria-label="Open source 1"');
    expect(html).not.toContain("cited moment");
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
      Array.from(html.matchAll(/aria-label="Open source (\d)"/g), (match) => match[1]),
    ).toEqual(["1", "2", "1"]);
  });

  it("collapses consecutive markers for the same chunk", () => {
    const html = renderToStaticMarkup(
      answerText({
        text: "First [1][1], second [1] [1], third [1][2]. Again [2].",
        citations: new Map([[1, citation], [2, { ...citation, n: 2 }]]),
      }),
    );

    expect(html.match(/aria-label="Open source 1"/g)).toHaveLength(4);
  });

  it("keeps repeated markers separated by prose", () => {
    const html = renderToStaticMarkup(
      answerText({ text: "One [1]. [1]", citations: new Map([[1, citation]]) }),
    );

    expect(html.match(/aria-label="Open source 1"/g)).toHaveLength(2);
  });

  it("adds citation chips mid-stream while preserving focus on the first chip", async () => {
    const second = { ...citation, n: 2, citationId: "chunk-2", title: "Second video" };
    const onCitationClick = vi.fn();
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
          onCitationClick,
        }));
      });
      const firstChip = container.querySelector<HTMLButtonElement>('[aria-label="Open source 1"]');
      if (!firstChip) throw new Error("Expected the first citation chip");
      firstChip.focus();
      expect(document.activeElement).toBe(firstChip);
      expect(container.querySelectorAll("button")).toHaveLength(1);

      await act(() => {
        root.render(answerText({
          text: "First claim [1].\n\nSecond claim [2].",
          citations: new Map([[1, citation], [2, second]]),
          streaming: true,
          onCitationClick,
        }));
      });

      expect(document.activeElement).toBe(firstChip);
      const secondChip = container.querySelector<HTMLButtonElement>('[aria-label="Open source 2"]');
      if (!secondChip) throw new Error("Expected the streamed citation chip");
      secondChip.click();
      expect(onCitationClick).toHaveBeenCalledWith(second);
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
    expect(html.match(/aria-label="Open source \d"/g)).toHaveLength(4);
    expect(html).toContain("a[9]/b");
  });

  it("renders a finished answer's unclosed backtick literally instead of repairing it", () => {
    const html = renderToStaticMarkup(
      createElement(CitedAnswer, {
        message: assistantMessage("done", { evidence: [citation] }, "Example `[1]"),
        threadId: "thread-1",
      }),
    );

    expect(html).toContain("Example `");
    expect(html).toContain('aria-label="Open source 1"');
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
      expect(container.querySelectorAll('[aria-label="Open source 1"]')).toHaveLength(1);
      const chip = container.querySelector<HTMLButtonElement>('[aria-label="Open source 1"]');
      if (!chip) throw new Error("Expected a citation chip");
      chip.focus();

      await act(() => render(false));

      expect(container.textContent).toContain("Example `");
      expect(container.querySelectorAll('[aria-label="Open source 1"]')).toHaveLength(2);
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

describe("SourcesFooter", () => {
  it("renders no empty sources section", () => {
    expect(
      renderToStaticMarkup(
        createElement(SourcesFooter, {
          sources: [],
          onSourceClick: () => undefined,
        }),
      ),
    ).toBe("");
  });

  it("shows one video row with each cited timestamp", () => {
    const later = {
      ...citation,
      citationId: "chunk-later",
      url: "https://youtu.be/UF8uR6Z6KLc?t=144",
      startSec: 144,
      timestamp: "2:24",
    };
    const html = renderToStaticMarkup(
      createElement(SourcesFooter, {
        sources: [citation, later],
        onSourceClick: () => undefined,
      }),
    );

    expect(html).toContain("1 video");
    expect(html).toContain("2 cited moments");
    expect(html).toContain("1:05");
    expect(html).toContain("2:24");
    expect(html).toContain("flex-wrap");
    expect(html).toContain('aria-label="Open Example video at 1:05"');
    expect(html).toContain('aria-label="Open Example video at 2:24"');
    expect(html).not.toContain('href="https://youtu.be/UF8uR6Z6KLc?t=65"');
  });
});

describe("SourceDetail", () => {
  it("keeps the raw transcript quote separate from generated context", () => {
    const html = renderToStaticMarkup(
      createElement(SourceDetail, { citation }),
    );

    expect(html).toContain("Transcript excerpt");
    expect(html).toContain("Exact transcript text");
    expect(html).toContain("Generated context · not a quote");
    expect(html).toContain("Generated context");
    expect(html).toContain('href="https://youtu.be/UF8uR6Z6KLc?t=65"');
    expect(html).toContain("<dialog");
  });

  it("links non-timestamped evidence without inventing a time", () => {
    const { startSec: _startSec, timestamp: _timestamp, ...untimedCitation } =
      citation;
    const html = renderToStaticMarkup(
      createElement(SourceDetail, {
        citation: {
          ...untimedCitation,
          url: "https://www.youtube.com/watch?v=UF8uR6Z6KLc",
        },
      }),
    );

    expect(html).toContain('href="https://www.youtube.com/watch?v=UF8uR6Z6KLc"');
    expect(html).toContain("Watch on YouTube");
    expect(html).not.toContain("Watch on YouTube at");
  });

  it.each([
    "javascript:void(0)",
    "http://www.youtube.com/watch?v=UF8uR6Z6KLc",
    "https://www.youtube.com.example.org/watch?v=UF8uR6Z6KLc",
    "https://www.youtube.com/redirect?q=https://example.org/",
  ])("shows the citation excerpt without linking unsupported URLs", (url) => {
    const html = renderToStaticMarkup(createElement(SourceDetail, { citation: { ...citation, url } }));

    expect(html).toContain(citation.rawText);
    expect(html).not.toContain("href=");
  });
});

describe("CitedAnswer", () => {
  it("shows cited sources below a completed answer", () => {
    const html = renderToStaticMarkup(
      createElement(CitedAnswer, {
        threadId: "thread-1",
        message: assistantMessage(
          "grounded",
          { evidence: [citation, { ...citation, n: 2 }] },
          "Grounded answer [1][2].",
        ),
      }),
    );

    expect(html).toContain("Sources");
    expect(html).toContain("1 cited moment");
  });

  it("keeps inline citations active while hiding the footer during streaming", () => {
    const html = renderToStaticMarkup(
      createElement(CitedAnswer, {
        threadId: "thread-1",
        message: assistantMessage(
          "streaming",
          { evidence: [citation] },
          "Streaming answer [1]",
        ),
        streaming: true,
      }),
    );

    expect(html).toContain('aria-label="Open source 1"');
    expect(html).not.toContain("Sources");
  });
});
