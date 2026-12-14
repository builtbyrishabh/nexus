"use client";

import { getToolName, isToolUIPart, type UIMessage } from "ai";
import type { Link } from "mdast";
import { type ComponentProps, createContext, memo, use, useMemo } from "react";
import { defaultRemarkPlugins } from "streamdown";

import { textOf } from "~/app/_components/message-text";
import { CitationChip } from "~/app/_components/source-panel";
import { MessageResponse } from "~/components/ai-elements/message-response";
import {
  catalogSearchResultSchema,
  parseCitations,
  remarkCitations,
  type CatalogEvidence,
} from "~/server/domain/citations";

/** Index completed search outputs from this assistant message. */
export function citationRegistry(
  message: UIMessage,
): ReadonlyMap<number, CatalogEvidence> {
  const citations = new Map<number, CatalogEvidence>();
  if (message.role !== "assistant") return citations;

  for (const part of message.parts) {
    if (
      !isToolUIPart(part) ||
      getToolName(part) !== "searchCreatorCatalog" ||
      part.state !== "output-available"
    ) {
      continue;
    }

    const result = catalogSearchResultSchema.safeParse(part.output);
    if (!result.success) continue;
    for (const evidence of result.data.evidence) {
      if (!citations.has(evidence.n)) citations.set(evidence.n, evidence);
    }
  }

  return citations;
}

/** Resolve cited chunks in order of first mention. */
export function citedSources(
  numbers: readonly number[],
  citations: ReadonlyMap<number, CatalogEvidence>,
): CatalogEvidence[] {
  const sources: CatalogEvidence[] = [];
  const seen = new Set<string>();

  for (const n of numbers) {
    const citation = citations.get(n);
    if (!citation || seen.has(citation.citationId)) continue;
    seen.add(citation.citationId);
    sources.push(citation);
  }

  return sources;
}

/** Resolve each answer against its own completed searches, including during streaming. */
export const CitedAnswer = memo(function CitedAnswer({
  message,
  streaming = false,
}: {
  message: UIMessage;
  streaming?: boolean;
}) {
  const text = textOf(message);
  return (
    <AnswerText
      messageId={message.id}
      text={text}
      numbers={parseCitations(text).numbers}
      citations={citationRegistry(message)}
      streaming={streaming}
    />
  );
});

const CitationContext = createContext<{
  messageId: string;
  cited: CatalogEvidence[];
} | null>(null);
const CITATION_PREFIX = "https://nexus.local/citation/";
const partialCitationRemend = { links: false, images: false };

function AnswerLink({
  href,
  children,
}: ComponentProps<"a"> & { node?: unknown }) {
  const context = use(CitationContext);
  if (context && href?.startsWith(CITATION_PREFIX)) {
    const citationNumber = Number(href.slice(CITATION_PREFIX.length));
    const citation = context.cited[citationNumber - 1];
    if (citation) {
      return (
        <CitationChip moment={{ ...context, citation }} placement="inline" />
      );
    }
  }

  return children;
}

const answerComponents = { a: AnswerLink };

/** Chip number for each marker number that resolves to a cited source. */
type Chips = Record<number, number>;

/** Remark plugin: markers become chip links, and a marker repeating the previous chip collapses. */
function remarkCitationChips({ chips }: { chips: Chips }) {
  let previous: number | undefined;
  return remarkCitations((n, followsMarker): Link | null => {
    if (!followsMarker) previous = undefined;
    const chip = chips[n];
    if (!chip || chip === previous) return null;
    previous = chip;
    return { type: "link", url: `${CITATION_PREFIX}${chip}`, children: [{ type: "text", value: String(chip) }] };
  });
}

/**
 * Render citation chips in order of first mention within the answer. Adjacent markers for the
 * same source collapse into one chip. Chips replace markers in the parsed Markdown tree, so only
 * markers Streamdown renders as prose become chips.
 */
export function AnswerText({
  text,
  numbers,
  citations,
  streaming = false,
  messageId,
}: {
  text: string;
  numbers: readonly number[];
  citations: ReadonlyMap<number, CatalogEvidence>;
  streaming?: boolean;
  messageId: string;
}) {
  const sources = citedSources(numbers, citations);
  const chipNumbers = new Map(sources.map(({ citationId }, index) => [citationId, index + 1]));
  const chips: Chips = {};
  for (const [n, { citationId }] of citations) {
    const chip = chipNumbers.get(citationId);
    if (chip) chips[n] = chip;
  }
  // A stable list lets Streamdown keep finished blocks; the options key its processor cache.
  const chipsKey = JSON.stringify(chips);
  const remarkPlugins = useMemo(
    () => [
      ...Object.values(defaultRemarkPlugins),
      [remarkCitationChips, { chips }] satisfies [typeof remarkCitationChips, { chips: Chips }],
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chipsKey is chips by value
    [chipsKey],
  );
  const context = { messageId, cited: sources };
  // Keep Streamdown from completing a citation in progress as a Markdown link.
  const remend = /\[[1-9]\d{0,2}$/.test(text) ? partialCitationRemend : undefined;

  return (
    <CitationContext value={context}>
      <MessageResponse
        className="min-w-0 [overflow-wrap:anywhere] text-[0.975rem] leading-7 [&_[data-streamdown=table]]:max-w-full"
        components={answerComponents}
        // Repair unfinished Markdown only while streaming. Streamdown re-renders on `isAnimating`,
        // not on `parseIncompleteMarkdown`, so the finished answer drops the repair in place.
        isAnimating={streaming}
        parseIncompleteMarkdown={streaming}
        remarkPlugins={remarkPlugins}
        remend={remend}
      >
        {text}
      </MessageResponse>
    </CitationContext>
  );
}
