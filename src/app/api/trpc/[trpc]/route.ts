import { after } from "next/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { captureException } from "~/server/telemetry";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { env } from "~/env";
import { appRouter } from "~/server/api/root";
import { createTRPCContext } from "~/server/api/trpc";

/**
 * This wraps the `createTRPCContext` helper and provides the required context for the tRPC API when
 * handling a HTTP request (e.g. when you make requests from Client Components).
 */
const createContext = async (req: Request) => {
  return createTRPCContext({
    headers: req.headers,
  });
};

const handler = (req: Request) =>
  fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    createContext: () => createContext(req),
    onError: ({ error, ctx, path }) => {
      if (getHTTPStatusCodeFromError(error) >= 500) {
        // The client got a generic line (see errorFormatter), so the original is logged here.
        console.error(`❌ tRPC failed on ${path ?? "<no-path>"}`, error.cause ?? error);
        after(() =>
          captureException(
            error,
            { source: "trpc", code: "trpc_failed" },
            ctx?.viewer?.id,
          ),
        );
      } else if (env.NODE_ENV === "development") {
        console.error(
          `❌ tRPC failed on ${path ?? "<no-path>"}: ${error.message}`,
        );
      }
    },
  });

export { handler as GET, handler as POST };
