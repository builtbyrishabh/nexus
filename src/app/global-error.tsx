"use client";

import "~/styles/globals.css";

import { ErrorRecovery } from "~/app/_components/error-recovery";

/** Replaces the root layout when it fails, so it brings its own document and styles. */
export default function GlobalError(
  props: React.ComponentProps<typeof ErrorRecovery>,
) {
  return (
    <html lang="en">
      <body className="bg-background text-foreground antialiased">
        <ErrorRecovery {...props} />
      </body>
    </html>
  );
}
