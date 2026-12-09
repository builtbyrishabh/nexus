import { z } from "zod";

import type { Evidence } from "~/server/domain/types";

const MAX_CITATION_NUMBER = 999;

/** One counter per answer, shared by every search in the agent run. */
export class CitationCounter {
  #next = 1;

  /** Reserve a contiguous range synchronously and return its first number. */
  reserve(count: number): number {
    const first = this.#next;
    if (first + count - 1 > MAX_CITATION_NUMBER) {
      throw new RangeError(
        `Search evidence exceeds ${MAX_CITATION_NUMBER} citations for one answer`,
      );
    }
    this.#next += count;
    return first;
  }
}

export const catalogEvidenceSchema = z.object({
  n: z.number().int().min(1).max(MAX_CITATION_NUMBER),
  citationId: z.string().min(1),
  /** Model-ready evidence with the retrieval context blurb. */
  text: z.string(),
  /** Exact source text for user-visible quoting. */
  rawText: z.string(),
  /** Generated retrieval context, displayed separately and never presented as a quote. */
  context: z.string().optional(),
  title: z.string(),
  author: z.string().nullable(),
  url: z.string().url(),
  startSec: z.number().nonnegative().optional(),
  timestamp: z.string().optional(),
});

export const catalogSearchResultSchema = z.object({
  evidence: z.array(catalogEvidenceSchema),
  message: z.string().optional(),
});

export type CatalogEvidence = z.infer<typeof catalogEvidenceSchema>;

// Code spans and fences (unclosed ones run to the end) match first so their brackets are skipped.
const numberedCitation = /```[\s\S]*?(?:```|$)|`[^`\n]*`|\[([1-9]\d{0,2})\](?!\()/g;

/** Locate complete numbered markers in reading order, leaving Markdown links and code alone. */
export function parseCitations(text: string) {
  return Array.from(text.matchAll(numberedCitation))
    .filter((match) => match[1])
    .map((match) => ({
      n: Number(match[1]),
      start: match.index,
      end: match.index + match[0].length,
    }));
}

/** Replace markers, exposing the text between them with trailing horizontal space removed. */
export function mapCitations(
  text: string,
  render: (n: number, precedingText: string) => string,
): string {
  let result = "";
  let cursor = 0;
  for (const { n, start, end } of parseCitations(text)) {
    const precedingText = text.slice(cursor, start).replace(/[ \t]+$/, "");
    result += precedingText + render(n, precedingText);
    cursor = end;
  }
  return result + text.slice(cursor);
}

/** Remove citation markers when copying an answer or recalling it as model context. */
export function stripCitations(text: string): string {
  return mapCitations(text, () => "");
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

/** Attach an answer-local number and source details to a retrieval result. */
export function toCatalogEvidence(evidence: Evidence, n: number): CatalogEvidence {
  const startSec = evidence.locator?.startSec;
  return {
    n,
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
