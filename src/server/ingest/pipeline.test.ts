import { describe, expect, it } from "vitest";

import {
  contentHashOf,
  hashGate,
  hasPlaceholderMeta,
  metadataRepair,
  provenanceGate,
} from "~/server/ingest/pipeline";

const captions = { contentHash: "h1", metadata: { provenance: "captions" } };
const stt = { contentHash: "h1", metadata: { provenance: "stt", sttProvider: "assemblyai" } };

describe("skip gates — cheapest first", () => {
  it("provenance gate: an STT transcript is final, before any network", () => {
    expect(provenanceGate(stt)).toBe("stt-final");
    expect(provenanceGate(captions)).toBeUndefined();
    expect(provenanceGate({ contentHash: "h1", metadata: null })).toBeUndefined();
    expect(provenanceGate(undefined)).toBeUndefined();
  });

  it("hash gate: same transcript text → unchanged, anything else → proceed", () => {
    expect(hashGate(captions, "h1")).toBe("unchanged");
    expect(hashGate(captions, "h2")).toBeUndefined();
    expect(hashGate(undefined, "h1")).toBeUndefined();
  });

  it("content hash depends on the transcript text only, not timestamps or provenance", () => {
    const a = contentHashOf({
      segments: [{ text: "hi", startSec: 0 }, { text: "there", startSec: 1 }],
      provenance: "captions",
    });
    const b = contentHashOf({
      segments: [{ text: "hi", startSec: 5 }, { text: "there" }],
      provenance: "stt",
    });
    expect(a).toBe(b);
    expect(contentHashOf({ segments: [{ text: "hi" }], provenance: "captions" })).not.toBe(a);
  });
});

describe("metadata repair — skipped rows heal without re-embedding", () => {
  const broken = { externalId: "qsXxckCbci0", title: "qsXxckCbci0", author: null };
  const meta = (title: string, author?: string) =>
    ({ kind: "youtube_video", externalId: "qsXxckCbci0", url: "u", title, author }) as const;

  it("flags a videoId title or a missing author as placeholder metadata", () => {
    expect(hasPlaceholderMeta(broken)).toBe(true);
    expect(hasPlaceholderMeta({ ...broken, title: "Real", author: null })).toBe(true);
    expect(hasPlaceholderMeta({ ...broken, title: "Real", author: "Alex" })).toBe(false);
    expect(hasPlaceholderMeta({ ...broken, title: " ", author: "Alex" })).toBe(true);
    expect(hasPlaceholderMeta({ ...broken, title: "Real", author: "  " })).toBe(true);
  });

  it("fills only what was missing and never writes a placeholder", () => {
    expect(metadataRepair(broken, meta("Real title", "Alex"))).toEqual({ title: "Real title", author: "Alex" });
    expect(metadataRepair({ ...broken, title: "Known" }, meta("Other", "Alex"))).toEqual({ author: "Alex" });
    expect(metadataRepair(broken, meta("qsXxckCbci0"))).toBeUndefined();
    expect(metadataRepair({ ...broken, title: "", author: " " }, meta("Real", "Alex"))).toEqual({ title: "Real", author: "Alex" });
  });
});
