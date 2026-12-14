import { Show } from "@clerk/nextjs";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

import { CreatorAvatar, CreatorDisclaimer, useLibraryCreator } from "~/app/_components/creator";
import { PromptBox } from "~/app/_components/prompt-box";
import { countLabel } from "~/app/_components/source-view";
import { Skeleton } from "~/components/ui/skeleton";
import { GUEST_DAILY_CHAT_LIMIT } from "~/lib/chat-limits";

function focusOnDesktop(input: HTMLTextAreaElement | null) {
  if (document.activeElement !== document.body) return;
  if (input && window.matchMedia("(min-width: 48rem) and (pointer: fine)").matches) {
    input.focus({ preventScroll: true });
  }
}

/** Start a chat from a question or one of the creator’s suggested prompts. */
export function ChatLanding({ onStart }: { onStart: (text: string) => void }) {
  const { data: creator, isPending, isError, refetch } = useLibraryCreator();

  if (isPending) {
    return (
      <div aria-label="Loading videos…" role="status" className="m-auto w-full max-w-2xl p-4">
        <Skeleton className="h-80 motion-reduce:animate-none" />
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
      <div className="m-auto w-full max-w-2xl min-w-0 pt-3 pb-2 wrap-anywhere">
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
