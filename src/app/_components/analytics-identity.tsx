"use client";

import { useAuth } from "@clerk/nextjs";
import posthog from "posthog-js";
import { useEffect } from "react";

/**
 * Keeps the PostHog person in step with Clerk: the opaque Clerk user ID while signed in, and a fresh
 * anonymous identity after sign-out or an account switch. No email, name, or other profile data is sent.
 */
export function AnalyticsIdentity() {
  const { isLoaded, userId } = useAuth();

  useEffect(() => {
    if (!isLoaded || !posthog.__loaded) return;
    const identified = posthog._isIdentified();
    // A different account on the same browser starts fresh, so its events can't join the last one.
    if (identified && posthog.get_distinct_id() !== userId) posthog.reset();
    if (userId) posthog.identify(userId);
  }, [isLoaded, userId]);

  return null;
}
