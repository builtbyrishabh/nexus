import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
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

// Streamdown renders answers with remark-gfm, so parse the same dialect: a bare URL is a link.
const markdownOptions = {
  extensions: [gfm()],
  mdastExtensions: [gfmFromMarkdown()],
};

// A valid marker in the source. Escaped brackets and backslashes are consumed first.
const sourceMarker = /\\[\\[]|\[([1-9]\d{0,2})\]/g;
// Anything shaped like a citation in the rendered prose: bracketed integers or integer lists.
const citationShaped = /\[\s*[+-]?\d+(?:\s*,\s*[+-]?\d+)*\s*,?\s*\]/g;
const validMarker = /^\[[1-9]\d{0,2}\]$/;
// A lone number of four or more digits reads as prose, such as a year.
const proseNumber = /^\[[1-9]\d{3,}\]$/;

/**
 * Find citation markers where Markdown renders prose, skipping code, HTML, links and footnotes.
 * Markers are `[1]` through `[999]`, one number per bracket. Any other bracketed integer or
 * integer list, such as `[0]`, `[01]`, `[ 1 ]` or `[1, 2]`, makes the answer `malformed`.
 */
export function parseCitations(text: string) {
  const markers: CitationMarker[] = [];
  let malformed = false;
  // micromark drops a leading byte order mark from its offsets.
  const shift = text.startsWith("\uFEFF") ? 1 : 0;

  function scanProse(nodes: readonly MarkdownNode[]) {
    // Check the text as rendered, so a quote's `> ` prefixes cannot split a malformed group.
    const prose = nodes.map((node) => (node.type === "text" ? node.value : "\n")).join("");
    for (const [shaped] of prose.matchAll(citationShaped)) {
      if (!validMarker.test(shaped) && !proseNumber.test(shaped)) malformed = true;
    }
    // Take valid markers from the source, whose offsets the renderer and copy button replace.
    for (const node of nodes) {
      const { start, end } = node.position ?? {};
      if (node.type !== "text" || start?.offset === undefined || end?.offset === undefined) {
        continue;
      }
      const from = start.offset + shift;
      for (const match of text.slice(from, end.offset + shift).matchAll(sourceMarker)) {
        if (match[1] === undefined) continue;
        const offset = from + match.index;
        markers.push({ n: Number(match[1]), start: offset, end: offset + match[0].length });
      }
    }
  }

  function scan(node: MarkdownNode): void {
    if (
      node.type === "link" ||
      node.type === "linkReference" ||
      node.type === "footnoteDefinition" ||
      !("children" in node)
    ) {
      return;
    }

    let prose: MarkdownNode[] = [];
    for (const child of node.children) {
      // Hard breaks split neighboring prose into separate text nodes.
      if (child.type === "text" || child.type === "break") {
        prose.push(child);
      } else {
        scanProse(prose);
        prose = [];
        scan(child);
      }
    }
    scanProse(prose);
  }

  scan(fromMarkdown(text, markdownOptions));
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
