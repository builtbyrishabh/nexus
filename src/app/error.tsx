"use client";

import { ErrorRecovery } from "~/app/_components/error-recovery";

export default function ErrorBoundary(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorRecovery {...props} source="error_boundary" />;
}
