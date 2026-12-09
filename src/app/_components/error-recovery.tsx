"use client";

import { useEffect, useRef } from "react";

import { Button } from "~/components/ui/button";
import { captureRenderError } from "~/lib/telemetry/client";

/** Shared by both Next error boundaries, including failures above the root layout. */
export function ErrorRecovery({
  error,
  reset,
  source,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  source: "error_boundary" | "global_error_boundary";
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    void captureRenderError(error, source);
  }, [error, source]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-6 py-16 text-foreground">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 text-center shadow-sm">
        <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-primary">
          Nexus
        </p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-balance text-2xl font-semibold tracking-tight"
        >
          Something went wrong
        </h1>
        <p className="mt-3 text-pretty text-sm leading-6 text-muted-foreground">
          We couldn’t load this page. Try again or return to your chats.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Button type="button" className="min-h-11 px-4" onClick={reset}>
            Try again
          </Button>
          <Button asChild variant="outline" className="min-h-11 px-4">
            {/* A full load leaves the boundary even when the error happened on /chats. */}
            <a href="/chats">Go to chats</a>
          </Button>
        </div>
      </div>
    </main>
  );
}
