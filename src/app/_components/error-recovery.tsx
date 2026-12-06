"use client";

import { RotateCcw } from "lucide-react";
import { useEffect } from "react";

import { Button } from "~/components/ui/button";
import { captureClientException } from "~/lib/telemetry/client";

/** The recovery screen behind both error boundaries. Reports the error once, then offers a way out. */
export function ErrorRecovery({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => captureClientException(error), [error]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
      <div className="w-full max-w-sm text-center">
        <img src="/nexus-logo.svg" alt="" className="mx-auto mb-6 size-10" />
        <h1 className="text-xl font-semibold text-foreground">
          Something went wrong
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Nexus hit an unexpected error. Try again, or start over from your chats.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Button size="lg" onClick={reset}>
            <RotateCcw /> Try again
          </Button>
          <Button size="lg" variant="outline" asChild>
            {/* A full page load, so a broken client state can't survive the recovery. */}
            <a href="/chats">Go to chats</a>
          </Button>
        </div>
        {error.digest && (
          <p className="mt-6 font-mono text-xs text-muted-foreground">
            Reference {error.digest}
          </p>
        )}
      </div>
    </main>
  );
}
