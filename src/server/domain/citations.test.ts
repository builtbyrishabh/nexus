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

    expect(parseCitations(text).map(({ n }) => n)).toEqual([2, 5, 2, 999]);
    expect(mapCitations(text, (n) => `<${n}>`)).toBe(
      "One<2><5>. Again<2>. Last<999>.",
    );
  });

  it("preserves links, bracketed years, zero, code, and incomplete markers", () => {
    const text =
      "Link [1](https://example.com), year [2023], zero [0], code `values[1]`,\n```\nlist[2]\n```\nand partial [1";

    expect(parseCitations(text)).toEqual([]);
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
