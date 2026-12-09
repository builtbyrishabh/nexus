"use client";

import { useSearchParams } from "next/navigation";
import { captureEvent } from "~/lib/telemetry/client";

import { getToolName, isToolUIPart, type UIMessage } from "ai";
import {
  type ComponentProps,
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { textOf } from "~/app/_components/message-text";
import { MessageResponse } from "~/components/ai-elements/message-response";
import { isSecureYouTubeVideoUrl } from "~/lib/youtube-url";
import {
  catalogSearchResultSchema,
  mapCitations,
  parseCitations,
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
  text: string,
  citations: ReadonlyMap<number, CatalogEvidence>,
): CatalogEvidence[] {
  const sources: CatalogEvidence[] = [];
  const seen = new Set<string>();

  for (const { n } of parseCitations(text)) {
    const citation = citations.get(n);
    if (!citation || seen.has(citation.citationId)) continue;
    seen.add(citation.citationId);
    sources.push(citation);
  }

  return sources;
}

export type CitedSourceGroup = {
  key: string;
  title: string;
  author: string | null;
  citations: CatalogEvidence[];
};

/** Group multiple cited moments from the same source while preserving answer order. */
export function groupCitedSources(
  citations: CatalogEvidence[],
): CitedSourceGroup[] {
  const groups = new Map<string, CitedSourceGroup>();

  for (const citation of citations) {
    const url = new URL(citation.url);
    url.searchParams.delete("t");
    const key = url.toString();
    const group = groups.get(key);
    if (group) {
      group.citations.push(citation);
      continue;
    }
    groups.set(key, {
      key,
      title: citation.title,
      author: citation.author,
      citations: [citation],
    });
  }

  return [...groups.values()];
}

/** Compact, cited-only source list shown below one completed answer. */
export function SourcesFooter({
  sources,
  onSourceClick,
}: {
  sources: CatalogEvidence[];
  onSourceClick: (citation: CatalogEvidence) => void;
}) {
  if (sources.length === 0) return null;
  const groups = groupCitedSources(sources);

  return (
    <footer className="mt-5 border-t pt-3">
      <div className="mb-1.5 flex items-center justify-between text-xs font-medium">
        <span>Sources</span>
        <span className="font-normal text-muted-foreground">
          {groups.length} {groups.length === 1 ? "video" : "videos"} ·{" "}
          {sources.length} cited {sources.length === 1 ? "moment" : "moments"}
        </span>
      </div>
      <div className="space-y-1">
        {groups.map((group) => (
          <div
            key={group.key}
            className="grid grid-cols-1 items-center gap-2 rounded-lg px-2 py-2 hover:bg-muted sm:grid-cols-[minmax(0,1fr)_auto]"
          >
            <button
              type="button"
              onClick={() => onSourceClick(group.citations[0]!)}
              className="group/source min-w-0 border-0 bg-transparent p-0 text-left"
            >
              <span className="flex items-center gap-1 text-xs font-medium text-foreground group-hover/source:underline">
                <span className="truncate">{group.title}</span>
              </span>
              {group.author && (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {group.author} · YouTube
                </span>
              )}
            </button>
            <span className="flex flex-wrap gap-1 sm:justify-end">
              {group.citations.map((citation) => (
                <button
                  key={citation.citationId}
                  type="button"
                  onClick={() => onSourceClick(citation)}
                  className="rounded-md border-0 bg-primary/10 px-1.5 py-1 text-xs font-semibold text-primary hover:bg-primary/15"
                  aria-label={`Open ${group.title} at ${citation.timestamp ?? "source"}`}
                >
                  {citation.timestamp ?? "Source"}
                </button>
              ))}
            </span>
          </div>
        ))}
      </div>
    </footer>
  );
}

/** Responsive source detail: right drawer on desktop, bottom sheet on small screens. */
export function SourceDetail({
  citation,
  onClose,
}: {
  citation: CatalogEvidence;
  onClose?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`source-${citation.citationId}`}
      className="fixed inset-0 z-50 m-0 h-full max-h-none w-full max-w-none border-0 bg-transparent p-0 backdrop:bg-black/30"
      onCancel={(event) => {
        if (!onClose) return;
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <aside className="fixed inset-x-0 bottom-0 flex max-h-[85vh] flex-col rounded-t-2xl bg-card text-card-foreground shadow-2xl sm:inset-y-0 sm:left-auto sm:w-full sm:max-w-md sm:rounded-none">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border sm:hidden" />
        <header className="flex items-start justify-between gap-4 border-b px-5 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Cited source
            </p>
            <h2
              id={`source-${citation.citationId}`}
              className="mt-1 text-base font-semibold leading-snug text-foreground"
            >
              {citation.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            autoFocus
            className="grid size-9 shrink-0 place-items-center rounded-lg border-0 bg-transparent text-xl text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close source details"
          >
            ×
          </button>
        </header>

        <div className="overflow-y-auto px-5 pb-6 sm:px-6">
          <div className="flex items-center justify-between gap-4 py-4 text-sm text-muted-foreground">
            <span>{citation.author ?? "Unknown creator"}</span>
            {citation.timestamp && (
              <span className="font-semibold text-primary">
                {citation.timestamp}
              </span>
            )}
          </div>

          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Transcript excerpt
          </h3>
          <blockquote className="border-l-2 border-primary pl-4 text-sm leading-relaxed text-foreground">
            {citation.rawText}
          </blockquote>

          {citation.context && (
            <>
              <h3 className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Why this source was used
              </h3>
              <div className="rounded-lg bg-muted p-3 text-sm leading-relaxed text-muted-foreground">
                <span className="mb-1 block text-xs font-semibold text-foreground">
                  Generated context · not a quote
                </span>
                {citation.context}
              </div>
            </>
          )}

          {isSecureYouTubeVideoUrl(citation.url) && (
            <a
              href={citation.url}
              target="_blank"
              rel="noreferrer"
              className="mt-6 flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground no-underline"
            >
              Watch on YouTube
              {citation.timestamp ? ` at ${citation.timestamp}` : ""} ↗
            </a>
          )}
        </div>
      </aside>
    </dialog>
  );
}

/** One assistant answer with its cited-only footer and on-demand source detail. */
export const CitedAnswer = memo(function CitedAnswer({
  message,
  showSources = true,
}: {
  message: UIMessage;
  showSources?: boolean;
}) {
  const [selectedSource, setSelectedSource] = useState<CatalogEvidence | null>(
    null,
  );
  const threadId = useSearchParams()?.get("id");
  function openSource(
    citation: CatalogEvidence,
    placement: "inline" | "sources",
  ) {
    setSelectedSource(citation);
    if (threadId)
      void captureEvent({
        event: "citation_opened",
        properties: {
          thread_id: threadId,
          message_id: message.id,
          placement,
        },
      });
  }
  const text = textOf(message);
  const citations = citationRegistry(message);

  return (
    <>
      <AnswerText
        text={text}
        citations={citations}
        onCitationClick={(citation) => openSource(citation, "inline")}
      />
      {showSources && (
        <SourcesFooter
          sources={citedSources(text, citations)}
          onSourceClick={(citation) => openSource(citation, "sources")}
        />
      )}
      {selectedSource && (
        <SourceDetail
          citation={selectedSource}
          onClose={() => setSelectedSource(null)}
        />
      )}
    </>
  );
});

const CitationContext = createContext<{
  sources: CatalogEvidence[];
  onCitationClick?: (citation: CatalogEvidence) => void;
} | null>(null);
const CITATION_PREFIX = "https://nexus.local/citation/";
const partialCitationRemend = { links: false, images: false };

function AnswerLink({
  href,
  children,
}: ComponentProps<"a"> & { node?: unknown }) {
  const context = useContext(CitationContext);
  if (context && href?.startsWith(CITATION_PREFIX)) {
    const citationNumber = Number(href.slice(CITATION_PREFIX.length));
    const citation = context.sources[citationNumber - 1];
    if (citation) {
      return (
        <button
          type="button"
          onClick={() => context.onCitationClick?.(citation)}
          className="mx-0.5 inline-grid size-5 place-items-center rounded-md border-0 bg-primary/10 p-0 align-text-top text-xs font-semibold text-primary hover:bg-primary/15"
          aria-label={`Open source ${citationNumber}`}
          title={citation.title}
        >
          {children}
        </button>
      );
    }
  }

  return children;
}

const answerComponents = { a: AnswerLink };

/**
 * Render citation chips in order of first mention within the answer. Adjacent markers for the
 * same source collapse into one chip.
 */
export function AnswerText({
  text,
  citations,
  onCitationClick,
}: {
  text: string;
  citations: ReadonlyMap<number, CatalogEvidence>;
  onCitationClick?: (citation: CatalogEvidence) => void;
}) {
  const context = { sources: citedSources(text, citations), onCitationClick };
  const citationNumbers = new Map(
    context.sources.map((citation, index) => [citation.citationId, index + 1]),
  );
  let previousNumber: number | undefined;
  const markdown = mapCitations(text, (n, precedingText) => {
    if (precedingText) previousNumber = undefined;
    const citation = citations.get(n);
    const number = citation && citationNumbers.get(citation.citationId);
    if (!number || number === previousNumber) return "";
    previousNumber = number;
    return `[${number}](${CITATION_PREFIX}${number})`;
  });
  // Keep Streamdown from completing a citation in progress as a Markdown link.
  const remend = /\[[1-9]\d{0,2}$/.test(text)
    ? partialCitationRemend
    : undefined;

  return (
    <CitationContext value={context}>
      <MessageResponse
        className="min-w-0 [overflow-wrap:anywhere] text-[0.975rem] leading-7 [&_[data-streamdown=table]]:max-w-full"
        components={answerComponents}
        remend={remend}
      >
        {markdown}
      </MessageResponse>
    </CitationContext>
  );
}
