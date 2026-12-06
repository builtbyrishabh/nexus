import { z } from "zod";

import type { Evidence } from "~/server/domain/types";

export const catalogEvidenceSchema = z.object({
  citationId: z.string().min(1),
  /** Model-ready evidence retained for persisted payload compatibility. */
  text: z.string(),
  /** Exact source text for user-visible quoting. Missing on older persisted payloads. */
  rawText: z.string().optional(),
  /** Generated retrieval context, displayed separately and never presented as a quote. */
  context: z.string().optional(),
  title: z.string(),
  // Optional for citation payloads persisted before author attribution shipped.
  author: z.string().nullable().optional(),
  url: z.string().url(),
  startSec: z.number().nonnegative().optional(),
  timestamp: z.string().optional(),
});

export const catalogSearchResultSchema = z.object({
  evidence: z.array(catalogEvidenceSchema),
  message: z.string().optional(),
});

export type CatalogEvidence = z.infer<typeof catalogEvidenceSchema>;
export type CatalogSearchResult = z.infer<typeof catalogSearchResultSchema>;

/**
 * One cited ID: the instructed `cite:<id>`, or a bare chunk UUID, which the model sometimes writes
 * without the prefix. Only the UUID shape counts without `cite:`, so ordinary Markdown brackets
 * stay prose.
 */
const UUID = String.raw`[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}`;
const CITED_ID = String.raw`(?:cite:)?(${UUID}|(?<=cite:)[^\]\s,]+)`;
const citedId = new RegExp(CITED_ID, "g");
/**
 * One inline marker with its leading whitespace: `[cite:a]`, `[a]`, or `[a, cite:b]`. A bracket
 * followed by `(` is a Markdown link, not a marker.
 */
const citationMarker = new RegExp(
  String.raw`\s*\[${CITED_ID}(?:,\s*${CITED_ID})*\](?!\()`,
  "g",
);

function markerIds(marker: string): string[] {
  return [...marker.matchAll(citedId)].map((match) => match[1]!);
}

/**
 * The one citation parser, shared by the answer UI and the eval. Replaces each inline marker with
 * `render(ids)`, where `ids` are the evidence IDs that marker cites, in order.
 */
export function replaceCitations(
  text: string,
  render: (ids: string[]) => string,
): string {
  return text.replace(citationMarker, (marker) => render(markerIds(marker)));
}

/** Every evidence ID cited in `text`, in reading order, repeats included. */
export function citationIds(text: string): string[] {
  return [...text.matchAll(citationMarker)].flatMap(([marker]) =>
    markerIds(marker),
  );
}

const strayCitation = /cite:|\b[0-9a-f]{8}\b/;

/**
 * True when citation text survives outside every marker, so the UI would show it raw: a `cite:`, a
 * full evidence UUID, or an 8-character prefix that `expandCitationIds` could not restore.
 */
export function hasMalformedCitation(text: string): boolean {
  return strayCitation.test(replaceCitations(text, () => ""));
}

const WRITTEN_ID = String.raw`[0-9a-f]{8}(?:-[0-9a-f]+)*`;
const writtenId = new RegExp(String.raw`\b${WRITTEN_ID}\b`, "g");
/** Brackets that hold nothing but a list of IDs, however the model wrote them. */
const writtenMarker = new RegExp(
  String.raw`\[(?:cite:)?${WRITTEN_ID}(?:,\s*(?:cite:)?${WRITTEN_ID})*\](?!\()`,
  "g",
);

/**
 * Restore bracketed evidence IDs the model miscopied: shortened to their first eight characters
 * (`[459bbd2d]`), or with the end of another ID. Only an ID whose first eight characters match
 * exactly one of `evidenceIds` is restored, so other bracketed text stays prose.
 * Run this on an answer before parsing its citations.
 */
export function expandCitationIds(
  text: string,
  evidenceIds: Iterable<string>,
): string {
  const ids = new Set(evidenceIds);
  return text.replace(writtenMarker, (marker) =>
    marker.replace(writtenId, (written) => {
      if (ids.has(written)) return written;
      const matches = [...ids].filter((id) =>
        id.startsWith(written.slice(0, 8)),
      );
      return matches.length === 1 ? matches[0]! : written;
    }),
  );
}

/** Seconds → "m:ss" or "h:mm:ss". */
export function formatTimestamp(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

/** Build a YouTube deep-link to a timestamp, when the URL is a watch URL. */
export function buildDeepLink(url: string, startSec?: number): string {
  if (startSec === undefined) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}t=${Math.floor(startSec)}`;
}

/**
 * What the model reads for one evidence entry: the situating blurb (when present) above the
 * verbatim transcript. The eval judges grade against this same string, so "faithful to the
 * evidence" means faithful to exactly what the model was shown.
 */
export function evidenceText(e: Evidence): string {
  return e.context ? `Context: ${e.context}\n${e.text}` : e.text;
}

/** Convert one retrieval result into the tool output shared by the model and citation UI. */
export function toCatalogEvidence(evidence: Evidence): CatalogEvidence {
  const startSec = evidence.locator?.startSec;
  return {
    citationId: evidence.chunkId,
    text: evidenceText(evidence),
    rawText: evidence.excerpt,
    ...(evidence.context ? { context: evidence.context } : {}),
    title: evidence.source.title,
    author: evidence.source.author,
    url: buildDeepLink(evidence.source.url, startSec),
    ...(startSec === undefined
      ? {}
      : { startSec, timestamp: formatTimestamp(startSec) }),
  };
}
