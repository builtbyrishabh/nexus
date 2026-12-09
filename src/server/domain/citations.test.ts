import { describe, expect, it } from "vitest";

import {
  CitationCounter,
  parseCitations,
  stripCitations,
} from "~/server/domain/citations";

describe("numbered citation markers", () => {
  it("reads adjacent markers and repeats in order through 999", () => {
    expect(parseCitations("One [2][5]. Again [2]. Last [999].")).toEqual({
      numbers: [2, 5, 2, 999],
      malformed: false,
    });
  });

  it.each([
    "[1, 2]",
    "[1,2]",
    "[1,\n2]",
    "[1,\r\n2]",
    "[1,  \n2]",
    "[0]",
    "[01]",
    "[+1]",
    "[ 1 ]",
    "[2,]",
    "[**1, 2**]",
    "[~~1, 2~~]",
  ])("flags %s as malformed while keeping valid markers", (shaped) => {
    const text = `Cited [1], malformed ${shaped}.`;
    expect(parseCitations(text)).toEqual({ numbers: [1], malformed: true });
  });

  it("flags a malformed group split across quoted lines", () => {
    expect(parseCitations("Cited [1].\n\n> Related [1,\n> 2].").malformed).toBe(true);
  });

  it("reads a lone number of four or more digits as prose", () => {
    expect(parseCitations("Founded [2023], cited [1].")).toEqual({ numbers: [1], malformed: false });
  });

  it("ignores links, autolinks, footnotes, code, and partial markers", () => {
    const text = [
      "Links [1](https://example.com) and [0](https://example.com).",
      "Autolinks https://example.org/a[9]/b and www.example.org/[2].",
      "Prose [see notes], code `[1]`, and ``a ` [1,2]``.",
      "\n> ~~~~text\n> [1]\n> [0]\n> ~~~~\n",
      "[^x]: Note [3].\n",
      "Streaming [1",
    ].join("\n");

    expect(parseCitations(text)).toEqual({ numbers: [], malformed: false });
    expect(stripCitations(text)).toBe(text);
  });

  it("keeps markers on either side of an autolink GFM finds after parsing", () => {
    expect(parseCitations("Claim [1] —www.example.org/a[9]/b and another [2].").numbers).toEqual([
      1, 2,
    ]);
  });
});

describe("stripCitations", () => {
  it("strips markers from copied prose and preserves paragraph breaks", () => {
    expect(
      stripCitations("Charge more [1], then improve delivery.[2]\n\nKeep going."),
    ).toBe("Charge more, then improve delivery.\n\nKeep going.");
  });

  it("strips escaped markers and keeps offsets after a byte order mark", () => {
    expect(stripCitations("\uFEFFFirst \\[1] and last [2]")).toBe("\uFEFFFirst and last");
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
