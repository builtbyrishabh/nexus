"use client";

import "~/styles/globals.css";
import { ErrorRecovery } from "~/app/_components/error-recovery";

export default function GlobalError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body>
        <ErrorRecovery {...props} source="global_error_boundary" />
      </body>
    </html>
  );
}
