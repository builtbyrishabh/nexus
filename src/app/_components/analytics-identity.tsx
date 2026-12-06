"use client";

import { useAuth } from "@clerk/nextjs";
import posthog from "posthog-js";
import { useEffect } from "react";

/**
 * Keeps the PostHog person in step with Clerk: the opaque Clerk user ID while signed in, and a fresh
 * anonymous identity after sign-out. No email, name, or other profile data is sent.
 */
export function AnalyticsIdentity() {
  const { isLoaded, userId } = useAuth();

  useEffect(() => {
    if (!isLoaded || !posthog.__loaded) return;
    if (userId) posthog.identify(userId);
    else if (posthog._isIdentified()) posthog.reset();
  }, [isLoaded, userId]);

  return null;
}
