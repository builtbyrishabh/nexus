import { Show } from "@clerk/nextjs";

import { GUEST_DAILY_CHAT_LIMIT } from "~/lib/chat-limits";

/** Explain the daily question limit on the signed-out landing. */
export default function GuestLimit() {
  return (
    <Show when="signed-out">
      <p className="mt-3.5 px-1.5 text-[0.8125rem] font-medium text-muted-foreground">
        Up to {GUEST_DAILY_CHAT_LIMIT} questions per browser each day.
      </p>
    </Show>
  );
}
