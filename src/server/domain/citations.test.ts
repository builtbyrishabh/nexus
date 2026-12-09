import { describe, expect, it } from "vitest";

import {
  CitationCounter,
  mapCitations,
  parseCitations,
  stripCitations,
} from "~/server/domain/citations";

describe("numbered citation markers", () => {
  it("reads adjacent markers and repeats in order through 999", () => {
    const text = "One [2][5]. Again [2]. Last [999].";

    const { markers, malformed } = parseCitations(text);
    expect(malformed).toBe(false);
    expect(markers.map(({ n }) => n)).toEqual([2, 5, 2, 999]);
    expect(mapCitations(text, markers, (n) => `<${n}>`)).toBe(
      "One<2><5>. Again<2>. Last<999>.",
    );
  });

  it.each([
    "[1, 2]",
    "[1,2]",
    "[1,\n2]",
    "[1,\r\n2]",
    "[1,  \n2]",
    "[1,  \r\n2]",
    "[0]",
    "[01]",
    "[+1]",
    "[ 1 ]",
    "[1000]",
  ])(
    "flags %s as malformed while keeping valid markers and original prose",
    (marker) => {
      const text = `Cited [1], malformed ${marker}.`;
      expect(parseCitations(text)).toEqual({
        markers: [{ n: 1, start: 6, end: 9 }],
        malformed: true,
      });
      expect(stripCitations(text)).toBe(`Cited, malformed ${marker}.`);
    },
  );

  it("leaves links, ordinary bracketed prose, code, escapes, and partial markers alone", () => {
    const text = [
      "Links [1](https://example.com) and [0](https://example.com).",
      "Prose [see notes], escaped \\[1], code `[1]`, and ``a ` [1,2]``.",
      "\n> ~~~~text\n> [1]\n> [0]\n> ~~~~\n",
      "Streaming [1",
    ].join("\n");

    expect(parseCitations(text)).toEqual({ markers: [], malformed: false });
    expect(stripCitations(text)).toBe(text);
  });

  it("strips markers from copied prose and preserves paragraph breaks", () => {
    expect(
      stripCitations("Charge more [1], then improve delivery.[2]\n\nKeep going."),
    ).toBe("Charge more, then improve delivery.\n\nKeep going.");
  });
});

describe("CitationCounter", () => {
  it("reserves only ranges that fit through 999", () => {
    const counter = new CitationCounter();

    expect(counter.reserve(998)).toBe(1);
    expect(() => counter.reserve(2)).toThrow(RangeError);
    expect(counter.reserve(1)).toBe(999);
    expect(() => counter.reserve(1)).toThrow(RangeError);
  });
});
