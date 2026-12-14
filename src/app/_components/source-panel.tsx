"use client";

import { ExternalLink, Play, X } from "lucide-react";
import {
  createContext,
  memo,
  type ReactNode,
  type RefObject,
  use,
  useMemo,
  useRef,
  useState,
} from "react";

import { VideoThumbnail } from "~/app/_components/video-thumbnail";
import { Button } from "~/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { captureEvent } from "~/lib/telemetry/client";
import { youTubeEmbedUrl, youTubeVideoId } from "~/lib/youtube-url";
import type { CatalogEvidence } from "~/server/domain/citations";

type Moment = {
  messageId: string;
  citation: CatalogEvidence;
  cited: readonly CatalogEvidence[];
};
type Placement = "inline" | "sources";
type Selection = { moment: Moment; surface: "panel" | "sheet" } | { moment: null; surface: null };

const SourcePanelContext = createContext<{
  state: Selection;
  actions: {
    open: (moment: Moment, placement: Placement, opener: HTMLButtonElement) => void;
    close: () => void;
    discard: (messageId: string) => void;
  };
  meta: {
    panelRef: RefObject<HTMLElement | null>;
    closeRef: RefObject<HTMLButtonElement | null>;
  };
} | null>(null);

/** Access the current thread’s citation controls inside the provider. */
export function useSourcePanel() {
  const panel = use(SourcePanelContext);
  if (!panel) throw new Error("Citation controls require a SourcePanelProvider");
  return panel;
}

const closed = { moment: null, surface: null };

/** One selection per thread. Keep the clicked answer's evidence stable as it streams. */
export function SourcePanelProvider({
  threadId,
  children,
}: {
  threadId: string;
  children: ReactNode;
}) {
  const [state, setState] = useState<Selection>(closed);
  const openerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const value = useMemo(
    () => ({
      state,
      actions: {
        open(moment: Moment, placement: Placement, opener: HTMLButtonElement) {
          // The panel’s own row buttons disappear on close. Return to the answer chip.
          if (placement === "inline") openerRef.current = opener;
          if (panelRef.current) panelRef.current.scrollTop = 0;
          if (placement === "sources") closeRef.current?.focus({ preventScroll: true });
          setState({
            moment,
            surface: window.matchMedia("(min-width: 64rem)").matches ? "panel" : "sheet",
          });
          void captureEvent({
            event: "citation_opened",
            properties: { thread_id: threadId, message_id: moment.messageId, placement },
          });
        },
        close() {
          openerRef.current?.focus();
          setState(closed);
        },
        discard(messageId: string) {
          if (state.moment?.messageId !== messageId) return;
          openerRef.current = null;
          setState(closed);
        },
      },
      meta: { panelRef, closeRef },
    }),
    [state, threadId],
  );

  return (
    <SourcePanelContext value={value}>
      {children}
      {state.surface === "panel" && <SourcePanel moment={state.moment} />}
      {state.surface === "sheet" && <SourceSheet moment={state.moment} />}
    </SourcePanelContext>
  );
}

function momentNumber({ citation, cited }: Moment) {
  return cited.indexOf(citation) + 1;
}

function MomentLabel(moment: Moment) {
  const { timestamp } = moment.citation;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums">
      {`[${momentNumber(moment)}]`}
      {timestamp && (
        <>
          <Play aria-hidden="true" className="size-2.5 fill-current" />
          {timestamp}
        </>
      )}
    </span>
  );
}

/** Open a cited moment from an answer or the panel’s source list. */
export function CitationChip({ moment, placement }: { moment: Moment; placement: Placement }) {
  const { state, actions } = useSourcePanel();
  const { citation, messageId } = moment;
  const selected =
    state.moment?.messageId === messageId &&
    state.moment.citation.citationId === citation.citationId;
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`Open source ${momentNumber(moment)}${citation.timestamp ? ` at ${citation.timestamp}` : ""}`}
      title={citation.title}
      onClick={(event) => actions.open(moment, placement, event.currentTarget)}
      className="mx-0.5 inline-flex min-h-7 touch-manipulation items-center rounded-md border border-transparent bg-primary/10 px-2 align-[1px] text-[0.8125rem] leading-tight font-semibold text-foreground hover:border-current focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:underline aria-pressed:underline-offset-2"
    >
      <MomentLabel {...moment} />
    </button>
  );
}

function MomentPlayer({ moment, id, embedUrl }: { moment: Moment; id: string; embedUrl: string }) {
  const [playing, setPlaying] = useState(false);
  if (playing) {
    return (
      <iframe
        className="aspect-video w-full rounded-xl bg-black"
        src={embedUrl}
        title={`${moment.citation.title} on YouTube`}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    );
  }

  return (
    <div className="relative">
      <VideoThumbnail id={id} size="maxresdefault" className="rounded-xl" />
      <div className="absolute inset-x-3.5 bottom-3.5 flex items-end justify-between">
        <span className="flex rounded-md bg-black/80 px-2 py-1.5 text-xs font-semibold text-white">
          <MomentLabel {...moment} />
        </span>
        <Button
          className="h-10 rounded-full bg-black/80 px-4 text-white hover:bg-black"
          onClick={() => setPlaying(true)}
        >
          <Play aria-hidden="true" className="size-3 fill-current" /> Play here
        </Button>
      </div>
    </div>
  );
}

function MomentDetails({ citation, id }: { citation: CatalogEvidence; id: string | null }) {
  return (
    <div aria-live="polite" className="space-y-4 wrap-anywhere">
      <h2 className="text-[1.0625rem] leading-snug font-semibold text-pretty">{citation.title}</h2>
      <blockquote
        key={citation.citationId}
        tabIndex={0}
        aria-label="Transcript excerpt"
        className="max-h-[5lh] overflow-y-auto lg:max-h-[4lh] border-l-3 border-primary pr-1 pl-3.5 text-[0.96875rem] leading-relaxed whitespace-pre-wrap focus-visible:ring-2 focus-visible:ring-ring [scrollbar-width:thin]"
      >
        {citation.rawText}
      </blockquote>
      {id && (
        <Button
          asChild
          variant="outline"
          className="min-h-10 px-3.5 font-semibold tabular-nums max-lg:w-full max-lg:border-primary max-lg:text-primary"
        >
          <a href={citation.url} target="_blank" rel="noreferrer">
            Watch on YouTube{citation.timestamp ? ` at ${citation.timestamp}` : ""}
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      )}
    </div>
  );
}

type CitedSourceGroup = {
  key: string;
  title: string;
  citations: CatalogEvidence[];
};

/** Group multiple cited moments from the same source while preserving answer order. */
export function groupCitedSources(citations: readonly CatalogEvidence[]): CitedSourceGroup[] {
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
      citations: [citation],
    });
  }

  return [...groups.values()];
}

function CitedList({ moment }: { moment: Moment }) {
  return (
    <section className="mt-6 border-t pt-4">
      <h3 className="mb-1 text-[0.8125rem] font-semibold text-muted-foreground">
        Cited in this answer
      </h3>
      <ul>
        {groupCitedSources(moment.cited).map(({ key, title, citations }) => {
          const id = youTubeVideoId(key);
          return (
            <li key={key} className="group/row flex items-center gap-3 py-2">
              {id && (
                <VideoThumbnail
                  id={id}
                  size="hqdefault"
                  className="w-23 shrink-0 rounded-md outline-offset-2 group-has-aria-pressed/row:outline-2 group-has-aria-pressed/row:outline-primary"
                />
              )}
              <div className="grid min-w-0 gap-1.5">
                <p className="line-clamp-2 text-sm leading-snug font-medium wrap-anywhere">
                  {title}
                </p>
                <div className="-mx-0.5 flex flex-wrap gap-1">
                  {citations.map((citation) => (
                    <CitationChip
                      key={citation.citationId}
                      moment={{ ...moment, citation }}
                      placement="sources"
                    />
                  ))}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const SourcePanel = memo(function SourcePanel({ moment }: { moment: Moment }) {
  const { actions, meta } = useSourcePanel();
  const { citation } = moment;
  const id = youTubeVideoId(citation.url);
  const embedUrl = id && youTubeEmbedUrl(id, citation.startSec);

  return (
    <aside
      ref={meta.panelRef}
      aria-label="Cited source"
      className="w-[clamp(22rem,36vw,32.5rem)] shrink-0 overflow-y-auto border-l bg-card px-6 pb-6"
    >
      <div className="sticky top-0 z-10 flex justify-end bg-card py-1.5">
        <Button
          ref={meta.closeRef}
          variant="ghost"
          size="icon"
          aria-label="Close source details"
          onClick={actions.close}
        >
          <X aria-hidden="true" />
        </Button>
      </div>
      <div className="space-y-4">
        {id && embedUrl && (
          <MomentPlayer key={embedUrl} id={id} embedUrl={embedUrl} moment={moment} />
        )}
        <MomentDetails citation={citation} id={id} />
      </div>
      <CitedList moment={moment} />
    </aside>
  );
});

const SourceSheet = memo(function SourceSheet({ moment }: { moment: Moment }) {
  const { actions } = useSourcePanel();
  const id = youTubeVideoId(moment.citation.url);
  return (
    // Let Radix finish the exit animation before clearing the selection on focus return.
    <Sheet defaultOpen>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] motion-reduce:animate-none"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          actions.close();
        }}
      >
        <SheetTitle className="text-lg font-semibold text-primary">
          <MomentLabel {...moment} />
        </SheetTitle>
        {id && <VideoThumbnail id={id} size="maxresdefault" className="shrink-0 rounded-xl" />}
        <MomentDetails citation={moment.citation} id={id} />
      </SheetContent>
    </Sheet>
  );
});
