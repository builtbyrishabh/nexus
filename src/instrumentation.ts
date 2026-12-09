import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = async (error) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { captureException } = await import("~/server/telemetry");
    // Next awaits route errors; page-render delivery can be lost on Vercel (the client also reports).
    await captureException(error, {
      source: "request",
      code: "request_failed",
      ...(error instanceof Error &&
        "digest" in error &&
        typeof error.digest === "string" && { digest: error.digest }),
    });
  }
};
