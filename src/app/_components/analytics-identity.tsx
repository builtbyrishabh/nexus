"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect, useRef } from "react";

import { env } from "~/env";
import { getPostHog } from "~/lib/telemetry/client";

/** Clerk owns identity; clear the previous account before identifying another one. */
export function AnalyticsIdentity() {
  const { isLoaded, userId } = useAuth();
  const previousId = useRef<string | null>(null);

  useEffect(() => {
    if (!env.NEXT_PUBLIC_POSTHOG_KEY || !isLoaded) return;
    let cancelled = false;
    void getPostHog()
      .then((posthog) => {
        if (!posthog || cancelled) return;
        const nextId = userId ?? null;
        if (previousId.current === nextId) return;
        if (previousId.current) posthog.reset();
        if (nextId) posthog.identify(nextId);
        previousId.current = nextId;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isLoaded, userId]);

  return null;
}
