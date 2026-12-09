import { fromMarkdown } from "mdast-util-from-markdown";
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

export type CitationMarker = { n: number; start: number; end: number };

type MarkdownRoot = ReturnType<typeof fromMarkdown>;
type MarkdownNode = MarkdownRoot | MarkdownRoot["children"][number];

// Consume escaped brackets and backslashes before looking for numeric markers.
const numericMarker =
  /\\[\\[]|\[([ \t\r\n]*[+-]?\d+(?:[ \t\r\n]*,[ \t\r\n]*[+-]?\d+)*[ \t\r\n]*)\]/g;

/**
 * Scan Markdown prose for [1] through [999]. Bracketed integers with signs, whitespace,
 * leading zeroes, or values outside that range are malformed, as are comma-separated
 * integer lists. Code, links, escaped brackets, and other bracketed text are ignored.
 */
export function parseCitations(text: string) {
  const markers: CitationMarker[] = [];
  let malformed = false;

  function scanProse(start: number | undefined, end: number | undefined) {
    if (start === undefined || end === undefined) return;
    for (const match of text.slice(start, end).matchAll(numericMarker)) {
      if (match[1] === undefined) continue;
      const n = Number(match[1]);
      if (n < 1 || n > MAX_CITATION_NUMBER || String(n) !== match[1]) {
        malformed = true;
      } else {
        const offset = start + match.index;
        markers.push({ n, start: offset, end: offset + match[0].length });
      }
    }
  }

  function scan(node: MarkdownNode): void {
    if (node.type === "link" || node.type === "linkReference" || !("children" in node)) return;

    let start: number | undefined;
    let end: number | undefined;
    for (const child of node.children) {
      // Markdown hard breaks split neighboring prose into separate text nodes.
      if (child.type === "text" || child.type === "break") {
        start ??= child.position?.start.offset;
        end = child.position?.end.offset;
      } else {
        scanProse(start, end);
        start = end = undefined;
        scan(child);
      }
    }
    scanProse(start, end);
  }

  scan(fromMarkdown(text));
  return { markers, malformed };
}

/** Replace markers, exposing the text between them with trailing horizontal space removed. */
export function mapCitations(
  text: string,
  markers: readonly CitationMarker[],
  render: (n: number, precedingText: string) => string,
): string {
  let result = "";
  let cursor = 0;
  for (const { n, start, end } of markers) {
    const precedingText = text.slice(cursor, start).replace(/[ \t]+$/, "");
    result += precedingText + render(n, precedingText);
    cursor = end;
  }
  return result + text.slice(cursor);
}

/** Remove citation markers when copying an answer or recalling it as model context. */
export function stripCitations(text: string): string {
  return mapCitations(text, parseCitations(text).markers, () => "");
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
