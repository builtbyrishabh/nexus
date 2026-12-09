import { describe, expect, it } from "vitest";

import { batchContextPrompt, contextPrompt, parseBatchContexts } from "~/server/ingest/contextualize";

describe("contextPrompt", () => {
  it("puts the title inside the document so title-only framing reaches the blurb", () => {
    const prompt = contextPrompt(
      { title: "My Actual Social Media Strategy For 2027", text: "the five steps of the algorithm" },
      "step one is question the requirements",
    );
    const doc = prompt.slice(prompt.indexOf("<document>"), prompt.indexOf("</document>"));
    expect(doc).toContain("Title: My Actual Social Media Strategy For 2027");
    expect(doc).toContain("the five steps of the algorithm");
    expect(prompt.indexOf("<document>")).toBe(0); // document first: shared prefix per video
    expect(prompt).toContain("step one is question the requirements");
  });
});

describe("batched contexts", () => {
  it("asks for one ordered blurb per numbered chunk using the title and full transcript", () => {
    const prompt = batchContextPrompt(
      { title: "The Sales Funnel", text: "Full transcript goes here." },
      ["First chunk", "Second chunk"],
    );
    expect(prompt).toContain("<document>\nTitle: The Sales Funnel\n\nFull transcript goes here.\n</document>");
    expect(prompt).toContain('<chunk number="1">\nFirst chunk\n</chunk>');
    expect(prompt).toContain('<chunk number="2">\nSecond chunk\n</chunk>');
    expect(prompt).toContain("exactly 2 strings, ordered by chunk number");
    expect(prompt).toContain("Name the specific topic, person, or idea");
  });

  it("keeps valid blurbs in order and rejects bad JSON, blank blurbs, and the wrong count", () => {
    expect(parseBatchContexts('[" First. ", "Second."]', 2)).toEqual(["First.", "Second."]);
    for (const invalid of ["broken JSON", '["First."]', '["First.", " "]', '["First.", 2]']) {
      expect(() => parseBatchContexts(invalid, 2)).toThrow();
    }
  });

  it("marks overlapping chunks inline in a large transcript", () => {
    const filler = "a".repeat(850_000);
    const prompt = batchContextPrompt(
      { title: "The Sales Funnel", text: `${filler}\nStart of the chunk, middle, then the end.` },
      ["Start of the chunk, middle", "middle, then the end."],
    );
    expect(prompt).toContain(
      "[BEGIN CHUNK 1]\nStart of the chunk, \n[BEGIN CHUNK 2]\nmiddle\n[END CHUNK 1]\n, then the end.\n[END CHUNK 2]",
    );
    expect(prompt).toContain(filler);
    expect(prompt.match(/middle/g)).toHaveLength(1);
  });
});
