"use client";

import { useAuth } from "@clerk/nextjs";
import { useEffect } from "react";

import { env } from "~/env";
import { getPostHog } from "~/lib/telemetry/client";

/** Clerk owns identity; clear the previous account before identifying another one. */
export function AnalyticsIdentity() {
  const { isLoaded, userId } = useAuth();

  useEffect(() => {
    if (!env.NEXT_PUBLIC_POSTHOG_KEY || !isLoaded) return;
    let cancelled = false;
    void getPostHog()
      .then((posthog) => {
        if (!posthog || cancelled) return;
        const identified = posthog.get_property("$user_state") === "identified";
        if (identified && posthog.get_distinct_id() === userId) return;
        if (identified) posthog.reset();
        if (userId) posthog.identify(userId);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isLoaded, userId]);

  return null;
}
