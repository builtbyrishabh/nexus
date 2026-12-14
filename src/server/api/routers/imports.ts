import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  browserStartSchema,
  captureFailureSchema,
  captureUploadSchema,
  importJobIdSchema,
} from "~/lib/browser-import";
import { parseYouTubeScope, youTubeScopeSchema } from "~/lib/youtube-url";
import {
  createTRPCRouter,
  protectedProcedure,
  viewerProcedure,
} from "~/server/api/trpc";
import {
  admitLibraryVideos,
  listOwnedSources,
  libraryVideoCapacity,
  removeOwnedSource,
} from "~/server/domain/source-library";
import { canRetryImport, ImportRefusedError } from "~/server/domain/channel-import";
import {
  getChannelImport,
  startBrowserImport,
  uploadBrowserCapture,
  reportBrowserCaptureFailure,
  listChannelImports,
  retryFailedChannelImport,
  startChannelImport,
} from "~/server/imports/channel-import";
import { consumeDailyQuota } from "~/server/usage-quota";

const importInput = z.object({ scope: youTubeScopeSchema });

/** Signed-in import work. Domain refusals become tRPC errors here, once. */
const importProcedure = protectedProcedure.use(async ({ next }) => {
  const result = await next();
  const refusal = result.ok ? undefined : result.error.cause;
  if (refusal instanceof ImportRefusedError) {
    throw new TRPCError({ code: refusal.code, message: refusal.message, cause: refusal });
  }
  return result;
});

/**
 * Admit the videos to the library, then spend one daily import allowance. With `requireNew`, a batch
 * of videos the user already has is refused first, so it spends nothing.
 */
async function admitImport(userId: string, videoIds?: readonly string[], requireNew = false) {
  const admission = await admitLibraryVideos(userId, videoIds);
  if (requireNew && admission.newIds.length === 0) {
    throw new TRPCError({ code: "CONFLICT", message: "These videos are already in your library" });
  }
  if (!(await consumeDailyQuota(userId, "import"))) {
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Daily import limit reached" });
  }
  return admission;
}

/** A video scope is admitted by ID (an owned one is free); a channel's videos are unknown until discovery, so it needs one free slot. */
function scopeVideoIds(scope: string) {
  const target = parseYouTubeScope(scope);
  return target?.kind === "video" ? [target.id] : undefined;
}

/**
 * YouTube import operations. Reads are open to guests (who own nothing, so they see only the shared
 * catalog); anything that changes a library needs a signed-in user. Every mutation that starts or
 * retries a job goes through `admitImport` before the job is saved.
 */
export const importsRouter = createTRPCRouter({
  capacity: protectedProcedure.query(({ ctx }) => libraryVideoCapacity(ctx.userId)),
  startBrowserImport: importProcedure.input(browserStartSchema).mutation(async ({ ctx, input }) => {
    const { newIds } = await admitImport(ctx.userId, input.videoIds, true);
    return startBrowserImport(ctx.userId, { ...input, videoIds: newIds });
  }),
  uploadCapture: importProcedure.input(captureUploadSchema).mutation(({ ctx, input }) => uploadBrowserCapture(ctx.userId, input.jobId, input.itemId, input.capture)),
  captureFailed: importProcedure.input(captureFailureSchema).mutation(({ ctx, input }) => reportBrowserCaptureFailure(ctx.userId, input.jobId, input.itemId, input.error)),
  list: viewerProcedure.query(({ ctx }) => listChannelImports(ctx.userId)),

  sources: viewerProcedure.query(({ ctx }) => listOwnedSources(ctx.userId)),

  removeSource: protectedProcedure
    .input(z.object({ sourceId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const removed = await removeOwnedSource(ctx.userId, input.sourceId);
      if (!removed) throw new TRPCError({ code: "NOT_FOUND" });
      return { removed: true as const };
    }),

  start: importProcedure
    .input(importInput)
    .mutation(async ({ ctx, input }) => {
      await admitImport(ctx.userId, scopeVideoIds(input.scope));
      return startChannelImport(ctx.userId, input.scope);
    }),

  byId: viewerProcedure
    .input(z.object({ jobId: importJobIdSchema }))
    .query(async ({ ctx, input }) => {
      const job = await getChannelImport(ctx.userId, input.jobId);
      if (!job) throw new TRPCError({ code: "NOT_FOUND" });
      return job;
    }),

  retryFailures: importProcedure
    .input(z.object({ jobId: importJobIdSchema }))
    .mutation(async ({ ctx, input }) => {
      const job = await getChannelImport(ctx.userId, input.jobId);
      if (!job) throw new TRPCError({ code: "NOT_FOUND" });
      if (!canRetryImport(job.status, job.summary.failed, job.inputMode)) {
        throw new TRPCError({ code: "CONFLICT" });
      }
      // A job with no saved items (discovery failed) admits like a new start.
      await admitImport(ctx.userId, job.items.length
        ? job.items.filter((item) => item.status === "failed").map((item) => item.videoId)
        : scopeVideoIds(job.scope));
      return retryFailedChannelImport(ctx.userId, input.jobId);
    }),
});
