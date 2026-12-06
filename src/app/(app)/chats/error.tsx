"use client";

import { useState } from "react";

import { saveChatSeedForReload } from "~/app/_components/chat-seed";
import { Button } from "~/components/ui/button";

export default function ChatsError({ reset }: { reset: () => void }) {
  const [reloadBlocked, setReloadBlocked] = useState(false);

  function reload() {
    const threadId = new URLSearchParams(window.location.search).get("id");
    if (saveChatSeedForReload(threadId)) {
      window.location.reload();
    } else {
      setReloadBlocked(true);
    }
  }

  return (
    <section className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-lg font-semibold">Chat couldn’t load</h1>
      <p className="text-sm text-muted-foreground" role="alert">
        {reloadBlocked
          ? "Your browser couldn’t save the prompt for a reload. Try again to keep it."
          : "Try again or reload the page to open the conversation."}
      </p>
      <div className="flex gap-2">
        <Button onClick={reset}>Try again</Button>
        <Button onClick={reload} variant="outline">Reload page</Button>
      </div>
    </section>
  );
}
