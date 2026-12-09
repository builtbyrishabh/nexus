import type { Evidence } from "~/server/domain/types";

export const evidence: Evidence[] = [
  {
    chunkId: "chunk-1",
    sourceId: "source-1",
    text: "Expanded transcript context.",
    excerpt: "The transcript text.",
    context: "Creator Name explains the idea.",
    score: 0.9,
    locator: { startSec: 65, endSec: 90 },
    source: {
      title: "Example video",
      url: "https://youtu.be/abc",
      author: "Creator Name",
    },
  },
  {
    chunkId: "chunk-2",
    sourceId: "source-2",
    text: "A book passage.",
    excerpt: "A book passage.",
    score: 0.8,
    source: {
      title: "Example book",
      url: "https://example.com/book",
      author: null,
    },
  },
];
