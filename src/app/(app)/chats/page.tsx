import { Suspense } from "react";

import { ChatsHarness } from "~/app/_components/chats-harness";

function ChatSkeleton() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-8">
      <div className="h-10 w-2/3 animate-pulse self-end rounded-2xl bg-muted" />
      <div className="h-24 w-4/5 animate-pulse rounded-2xl bg-muted" />
    </div>
  );
}

export default function ChatsPage() {
  const loading = <ChatSkeleton />;

  return (
    <Suspense fallback={loading}>
      <ChatsHarness loading={loading}>
        <h1 className="mb-2 text-center text-3xl font-semibold text-foreground">
          Ask the catalog
        </h1>
        <p className="mb-8 text-center text-muted-foreground">
          Grounded, cited answers from a creator&apos;s own videos — every claim
          deep-links to the second it was said.
        </p>
      </ChatsHarness>
    </Suspense>
  );
}
