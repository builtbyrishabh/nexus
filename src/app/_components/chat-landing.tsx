import { Show } from "@clerk/nextjs";
import { ArrowRight, ArrowUpRight, Play } from "lucide-react";
import Link from "next/link";
import { preconnect } from "react-dom";

import {
  CreatorAvatar,
  CreatorDisclaimer,
  type LibraryCreator,
  useLibraryCreator,
} from "~/app/_components/creator";
import { PromptBox } from "~/app/_components/prompt-box";
import { countLabel } from "~/app/_components/source-view";
import { VideoThumbnail } from "~/app/_components/video-thumbnail";
import { Skeleton } from "~/components/ui/skeleton";
import { GUEST_DAILY_CHAT_LIMIT } from "~/lib/chat-limits";
import { youTubeVideoId } from "~/lib/youtube-url";

function VideoPreview({ videos }: Pick<LibraryCreator, "videos">) {
  const [hero, ...more] = videos.slice(0, 5);
  if (!hero) return null;
  const id = youTubeVideoId(hero.url);
  const title = (
    <p className="line-clamp-2 text-[0.9375rem] font-semibold wrap-anywhere">{hero.title}</p>
  );

  return (
    <section aria-label="Recently added videos" className="grid min-w-0 gap-3.5">
      {id ? (
        <a
          href={hero.url}
          target="_blank"
          rel="noreferrer"
          className="grid gap-3.5 rounded-xl hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="relative">
            <VideoThumbnail
              id={id}
              size="maxresdefault"
              className="rounded-xl shadow-xl"
              fetchPriority="high"
            />
            <span className="absolute right-2 bottom-2 grid size-7 place-items-center rounded-full bg-black/80 text-white lg:right-3.5 lg:bottom-3.5 lg:size-10">
              <Play className="size-3.5 fill-current lg:size-4" aria-hidden="true" />
            </span>
          </div>
          {title}
        </a>
      ) : (
        title
      )}
      {more.length > 0 && (
        <ul className="mt-1.5 grid grid-cols-4 gap-2 lg:mt-2.5 lg:gap-3">
          {more.map((video) => {
            const id = youTubeVideoId(video.url);
            return (
              <li key={video.id} title={video.title}>
                {id ? (
                  <VideoThumbnail id={id} size="hqdefault" alt={video.title} />
                ) : (
                  <span className="line-clamp-2 text-sm wrap-anywhere">{video.title}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href="/sources"
        className="inline-flex min-h-8 items-center gap-1.5 justify-self-start rounded-md text-sm font-semibold text-muted-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
      >
        All {countLabel(videos.length, "video")} <ArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </section>
  );
}

function focusOnDesktop(input: HTMLTextAreaElement | null) {
  if (document.activeElement !== document.body) return;
  if (input && window.matchMedia("(min-width: 48rem) and (pointer: fine)").matches) {
    input.focus({ preventScroll: true });
  }
}

/** Start a chat from a question or one of the creator’s suggested prompts. */
export function ChatLanding({ onStart }: { onStart: (text: string) => void }) {
  const { data: creator, isPending, isError, refetch } = useLibraryCreator();
  preconnect("https://i.ytimg.com");

  if (isPending) {
    return (
      <div
        aria-label="Loading videos…"
        role="status"
        className="m-auto grid w-full max-w-7xl gap-9 p-4 lg:grid-cols-2"
      >
        <Skeleton className="h-80 motion-reduce:animate-none" />
        <Skeleton className="aspect-video motion-reduce:animate-none" />
      </div>
    );
  }

  if (!creator) {
    return (
      <div className="m-auto grid w-full max-w-2xl gap-5 px-4 text-center">
        <h1 className="text-3xl font-semibold">Ask the catalog</h1>
        <PromptBox ref={focusOnDesktop} onSubmit={onStart} />
        {isError ? (
          <p role="alert">
            Couldn’t load your library.{" "}
            <button type="button" onClick={() => void refetch()} className="underline">
              Try again
            </button>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Your library is empty.{" "}
            <Link href="/sources" className="font-medium text-primary hover:underline">
              Add your first source
            </Link>{" "}
            to get grounded answers.
          </p>
        )}
      </div>
    );
  }

  const { name, handle, shared, videos } = creator;
  const starters = shared
    ? ["How would Alex get his first 10 clients?", "When should I raise my prices?"]
    : [`What are ${name}’s most important ideas?`, `What advice does ${name} repeat most often?`];

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-3 lg:px-8 lg:pb-0">
      <div className="m-auto grid w-full max-w-2xl items-center gap-9 pt-3 pb-2 lg:max-w-[78.5rem] lg:grid-cols-[minmax(0,31.25rem)_minmax(0,1fr)] lg:gap-[min(5.5vw,5rem)]">
        <div className="min-w-0 wrap-anywhere">
          <div className="mb-5.5 flex items-center gap-3.5 lg:mb-9 lg:gap-4.5">
            <CreatorAvatar
              creator={creator}
              className="size-16 text-6xl shadow-lg ring-4 ring-background lg:size-21 lg:text-7xl"
            />
            <div>
              <p className="text-lg font-bold tracking-tight lg:text-xl">{name}</p>
              <p className="text-sm font-medium text-muted-foreground">
                {handle && handle !== name && `${handle} · `}
                {countLabel(videos.length, "video")}
              </p>
            </div>
          </div>
          <h1 className="text-[clamp(2rem,9.4vw,2.5rem)] leading-[1.02] font-bold tracking-[-0.045em] text-balance lg:text-[clamp(2.25rem,4.1vw,3.6rem)]">
            Ask {name}’s videos.
          </h1>
          <p className="mt-3 mb-5.5 text-balance text-muted-foreground lg:mt-4 lg:mb-8 lg:text-lg">
            Every answer links to the exact second it was said.
          </p>
          <PromptBox
            ref={focusOnDesktop}
            onSubmit={onStart}
            placeholder="Ask anything about the videos…"
          />
          <div className="mt-3.5 grid">
            {starters.map((question) => (
              <button
                key={question}
                type="button"
                onClick={() => onStart(question)}
                className="flex min-h-12 items-center justify-between gap-3 border-b px-1.5 text-left text-[0.9375rem] font-medium hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
              >
                {question}
                <ArrowUpRight
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </button>
            ))}
          </div>
          <Show when="signed-out">
            <p className="mt-3.5 px-1.5 text-[0.8125rem] font-medium text-muted-foreground">
              Up to {GUEST_DAILY_CHAT_LIMIT} questions per browser each day.
            </p>
          </Show>
        </div>
        <VideoPreview videos={videos} />
      </div>
      <CreatorDisclaimer name={name} />
      <Link
        href="/benchmarks"
        className="mb-2 self-center rounded-sm text-xs text-muted-foreground hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        Benchmarks
      </Link>
    </div>
  );
}
