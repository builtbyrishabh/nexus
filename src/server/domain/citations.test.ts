import { describe, expect, it } from "vitest";

import {
  citationIds,
  expandCitationIds,
  hasMalformedCitation,
  replaceCitations,
} from "~/server/domain/citations";

const A = "459bbd2d-98ab-4682-acd9-a33ae1a702f8";
const B = "6a24b90a-b65d-41ca-820e-8be772840148";

describe("citationIds", () => {
  it("reads the instructed, bare, and grouped marker forms in order", () => {
    expect(
      citationIds(`One [cite:${A}]. Two [${B}]. Both [${A}, cite:${B}].`),
    ).toEqual([A, B, A, B]);
  });

  it("keeps any ID after an explicit cite: prefix", () => {
    expect(citationIds("Legacy [cite:chunk-1].")).toEqual(["chunk-1"]);
  });

  it("leaves ordinary Markdown brackets alone", () => {
    expect(
      citationIds("See [the video](https://youtu.be/x), [note], and [459bbd2d]."),
    ).toEqual([]);
    expect(citationIds(`See [${A}](https://youtu.be/x).`)).toEqual([]);
  });
});

describe("replaceCitations", () => {
  it("renders each marker from its IDs and drops the space before it", () => {
    expect(
      replaceCitations(`Charge more [${A}, ${B}], then deliver.`, (ids) =>
        ids.map((id) => `<${id.slice(0, 1)}>`).join(""),
      ),
    ).toBe("Charge more<4><6>, then deliver.");
  });
});

describe("hasMalformedCitation", () => {
  it("passes text whose citations all parse", () => {
    expect(hasMalformedCitation(`Fine [cite:${A}] and [${A}, ${B}].`)).toBe(false);
  });

  it("flags an evidence ID or cite: prefix outside a marker", () => {
    expect(hasMalformedCitation(`Broken (${A}).`)).toBe(true);
    expect(hasMalformedCitation("Broken cite: here.")).toBe(true);
    expect(hasMalformedCitation("Shortened [4390c134, 3d0753bc].")).toBe(true);
  });
});

describe("expandCitationIds", () => {
  it("restores IDs the model shortened to their first eight characters", () => {
    expect(
      expandCitationIds("One [459bbd2d, 6a24b90a]. Two [cite:459bbd2d].", [A, B]),
    ).toBe(`One [${A}, ${B}]. Two [cite:${A}].`);
  });

  it("restores an ID the model finished with the end of another", () => {
    const spliced = `${A.slice(0, 13)}${B.slice(13)}`;
    expect(expandCitationIds(`One [cite:${spliced}].`, [A, B])).toBe(
      `One [cite:${A}].`,
    );
  });

  it("leaves full IDs, unknown or ambiguous prefixes, and prose alone", () => {
    const text = `Full [${A}], unknown [deadbeef], prose 459bbd2d, [revision 459bbd2d].`;
    expect(expandCitationIds(text, [A, B])).toBe(text);

    const twin = `${A.slice(0, -1)}0`;
    expect(expandCitationIds("[459bbd2d]", [A, twin])).toBe("[459bbd2d]");
  });
});
