/**
 * YOU PROBABLY DON'T NEED TO EDIT THIS FILE, UNLESS:
 * 1. You want to modify request context (see Part 1).
 * 2. You want to create a new middleware or type of procedure (see Part 3).
 *
 * TL;DR - This is where all the tRPC server stuff is created and plugged in. The pieces you will
 * need to use are documented accordingly near the end.
 */
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod";

import { db } from "~/server/db";
import { getViewer } from "~/server/viewer";

/**
 * 1. CONTEXT
 *
 * This section defines the "contexts" that are available in the backend API.
 *
 * These allow you to access things when processing a request, like the database, the session, etc.
 *
 * This helper generates the "internals" for a tRPC context. The API handler and RSC clients each
 * wrap this and provides the required context.
 *
 * @see https://trpc.io/docs/server/context
 */
export const createTRPCContext = async (opts: { headers: Headers }) => {
  return {
    db,
    viewer: await getViewer(),
    ...opts,
  };
};

/** What a client sees for a failure no procedure meant to show (a database or driver error). */
export const UNEXPECTED_ERROR_MESSAGE = "Something went wrong on our side. Try again.";

/**
 * 2. INITIALIZATION
 *
 * This is where the tRPC API is initialized, connecting the context and transformer. We also parse
 * ZodErrors so that you get typesafety on the frontend if your procedure fails due to validation
 * errors on the backend, and keep unexpected server errors' internals off the wire.
 */
const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  // No procedure throws INTERNAL_SERVER_ERROR on purpose, so its message is internals (SQL and
  // params): the client gets one generic line and the original stays in the server log.
  errorFormatter({ shape, error, path }) {
    const unexpected = error.code === "INTERNAL_SERVER_ERROR";
    if (unexpected) console.error(`[trpc] ${path ?? "<no-path>"} failed`, error.cause ?? error);
    return {
      ...shape,
      message: unexpected ? UNEXPECTED_ERROR_MESSAGE : shape.message,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

/**
 * Create a server-side caller.
 *
 * @see https://trpc.io/docs/server/server-side-calls
 */
export const createCallerFactory = t.createCallerFactory;

/**
 * 3. ROUTER & PROCEDURE (THE IMPORTANT BIT)
 *
 * These are the pieces you use to build your tRPC API. You should import these a lot in the
 * "/src/server/api/routers" directory.
 */

/**
 * This is how you create new routers and sub-routers in your tRPC API.
 *
 * @see https://trpc.io/docs/router
 */
export const createTRPCRouter = t.router;

/**
 * Middleware for timing procedure execution and adding an artificial delay in development.
 *
 * You can remove this if you don't like it, but it can help catch unwanted waterfalls by simulating
 * network latency that would occur in production but not in local development.
 */
const timingMiddleware = t.middleware(async ({ next, path }) => {
  const start = Date.now();

  if (t._config.isDev) {
    // artificial delay in dev
    const waitMs = Math.floor(Math.random() * 400) + 100;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  const result = await next();

  const end = Date.now();
  console.log(`[TRPC] ${path} took ${end - start}ms to execute`);

  return result;
});

/**
 * Public (unauthenticated) procedure
 *
 * This is the base piece you use to build new queries and mutations on your tRPC API. It does not
 * guarantee that a user querying is authorized, but you can still access user session data if they
 * are logged in.
 */
export const publicProcedure = t.procedure.use(timingMiddleware);

/**
 * Protected (authenticated) procedure
 *
 * Guarantees a signed-in Clerk user: `ctx.userId` is a non-null string inside the resolver. This
 * is the value used as Mastra Memory's `resourceId` everywhere, so a user only ever sees their
 * own threads.
 */
export const protectedProcedure = t.procedure
  .use(timingMiddleware)
  .use(({ ctx, next }) => {
    if (!ctx.viewer || ctx.viewer.isGuest) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Sign in to manage your own library.",
      });
    }
    return next({ ctx: { ...ctx, userId: ctx.viewer.id } });
  });

/**
 * Viewer (guest-allowed) procedure
 *
 * For the public demo: a signed-in user or a guest. `ctx.userId` is the guest's own ID, so guests
 * get their own threads and only the shared catalog, through the same ownership checks.
 */
export const viewerProcedure = t.procedure
  .use(timingMiddleware)
  .use(({ ctx, next }) => {
    if (!ctx.viewer) throw new TRPCError({ code: "UNAUTHORIZED" });
    return next({ ctx: { ...ctx, userId: ctx.viewer.id } });
  });
