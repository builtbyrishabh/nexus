import type { Nodes, Parent, PhrasingContent, Root, Text } from "mdast";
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

// Streamdown renders answers with remark-gfm, so parse the same tree: a bare URL is a link.
const markdownOptions = {
  extensions: [gfm()],
  mdastExtensions: [gfmFromMarkdown()],
};

/** Parse an answer into the Markdown tree Streamdown renders. */
const parseAnswer = (text: string) => fromMarkdown(text, markdownOptions);

const marker = /\[([1-9]\d{0,2})\]/g;
// Anything shaped like a citation in rendered prose: bracketed integers or integer lists.
const citationShaped = /\[\s*[+-]?\d+(?:\s*,\s*[+-]?\d+)*\s*,?\s*\]/g;
const validMarker = /^\[[1-9]\d{0,2}\]$/;
// A lone number of four or more digits reads as prose, such as a year.
const proseNumber = /^\[[1-9]\d{3,}\]$/;

// Rendered without prose of their own, so markers inside them are not citations.
const notProse = new Set<Nodes["type"]>([
  "code",
  "definition",
  "footnoteDefinition",
  "html",
  "inlineCode",
  "link",
  "linkReference",
]);
const inlineFormatting = new Set<Nodes["type"]>(["delete", "emphasis", "strong"]);

/** A block's phrasing as the reader sees it; code, links and other inline nodes break it. */
function proseOf(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type === "break") return "\n";
  if (inlineFormatting.has(node.type) && "children" in node) {
    return node.children.map(proseOf).join("");
  }
  return "\0";
}

/**
 * Walk the prose Streamdown renders, skipping code, HTML, links and footnotes. `onText` gets each
 * text node with its parent in reading order; `onProse` gets each block's flattened prose.
 */
function visitProse(
  tree: Root,
  onText: (node: Text, parent: Parent) => void,
  onProse: (prose: string) => void = () => undefined,
) {
  function visit(node: Nodes) {
    if (notProse.has(node.type) || !("children" in node)) return;
    if (!inlineFormatting.has(node.type)) onProse(node.children.map(proseOf).join(""));
    for (const child of node.children) {
      if (child.type === "text") onText(child, node);
      else visit(child);
    }
  }
  visit(tree);
}

/**
 * Read an answer's citations the way Streamdown renders it. Markers are `[1]` through `[999]`,
 * one number per bracket. Any other bracketed integer or integer list in prose, such as `[0]`,
 * `[01]`, `[ 1 ]` or `[1, 2]`, makes the answer `malformed`; a lone year like `[2023]` is prose.
 */
export function parseCitations(text: string) {
  const numbers: number[] = [];
  let malformed = false;
  visitProse(
    parseAnswer(text),
    ({ value }) => {
      for (const [, n] of value.matchAll(marker)) numbers.push(Number(n));
    },
    (prose) => {
      for (const [shaped] of prose.matchAll(citationShaped)) {
        if (!validMarker.test(shaped) && !proseNumber.test(shaped)) malformed = true;
      }
    },
  );
  return { numbers, malformed };
}

/**
 * Remark transform that swaps each citation marker for `render(n)`, or drops it when that returns
 * null. Space before a marker is trimmed. `render` sees markers in reading order and learns
 * whether each one directly follows another marker.
 */
export function remarkCitations(
  render: (n: number, followsMarker: boolean) => PhrasingContent | null,
) {
  return (tree: Root) => {
    const texts: [Text, Parent][] = [];
    visitProse(tree, (node, parent) => texts.push([node, parent]));
    for (const [node, parent] of texts) {
      const parts: PhrasingContent[] = [];
      let cursor = 0;
      for (const match of node.value.matchAll(marker)) {
        const prose = node.value.slice(cursor, match.index).replace(/[ \t]+$/, "");
        if (prose) parts.push({ type: "text", value: prose });
        const rendered = render(Number(match[1]), cursor > 0 && prose === "");
        if (rendered) parts.push(rendered);
        cursor = match.index + match[0].length;
      }
      if (cursor === 0) continue;
      const rest = node.value.slice(cursor);
      if (rest) parts.push({ type: "text", value: rest });
      (parent.children as PhrasingContent[]).splice(parent.children.indexOf(node), 1, ...parts);
    }
  };
}

/**
 * Remove citation markers from answer Markdown when copying it or recalling it as model context.
 * Markers inside text GFM synthesizes without source positions, such as around an email
 * autolink, are left in place.
 */
export function stripCitations(text: string): string {
  // micromark drops a leading byte order mark from its offsets.
  const shift = text.startsWith("﻿") ? 1 : 0;
  const ranges: [number, number][] = [];
  visitProse(parseAnswer(text), ({ position }) => {
    const start = position?.start.offset;
    const end = position?.end.offset;
    if (start === undefined || end === undefined) return;
    // An escaped bracket renders the same marker, so remove the backslash with it.
    for (const match of text.slice(start + shift, end + shift).matchAll(/\\?\[[1-9]\d{0,2}\]/g)) {
      const from = start + shift + match.index;
      ranges.push([from, from + match[0].length]);
    }
  });

  let result = "";
  let cursor = 0;
  for (const [from, to] of ranges) {
    result += text.slice(cursor, from).replace(/[ \t]+$/, "");
    cursor = to;
  }
  return result + text.slice(cursor);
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
