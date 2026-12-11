import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { browserStartSchema, captureUploadSchema, captureFailureSchema } from "~/lib/browser-import";
import { parseYouTubeScope } from "~/lib/youtube-url";
import { importJobIdSchema, youTubeScopeSchema } from "~/lib/youtube-import-input";
import {
  createTRPCRouter,
  protectedProcedure,
  viewerProcedure,
} from "~/server/api/trpc";
import {
  listOwnedSources,
  libraryVideoCapacity,
  removeOwnedSource,
} from "~/server/domain/source-library";
import { canRetryImport } from "~/server/domain/channel-import";
import {
  getChannelImport,
  startBrowserImport,
  uploadBrowserCapture,
  reportBrowserCaptureFailure,
  ImportNotFoundError,
  ImportNotRetryableError,
  listChannelImports,
  retryFailedChannelImport,
  startChannelImport,
} from "~/server/imports/channel-import";
import { consumeDailyQuota } from "~/server/usage-quota";

const importInput = z.object({ scope: youTubeScopeSchema });

/**
 * YouTube import operations. Reads are open to guests (who own nothing, so they see only the shared
 * catalog); anything that changes a library needs a signed-in user.
 */
export const importsRouter = createTRPCRouter({
  capacity: protectedProcedure.query(({ ctx }) => libraryVideoCapacity(ctx.userId)),
  startBrowserImport: protectedProcedure.input(browserStartSchema).mutation(({ ctx, input }) => startBrowserImport(ctx.userId, input)),
  uploadCapture: protectedProcedure.input(captureUploadSchema).mutation(({ ctx, input }) => uploadBrowserCapture(ctx.userId, input.jobId, input.itemId, input.capture)),
  captureFailed: protectedProcedure.input(captureFailureSchema).mutation(({ ctx, input }) => reportBrowserCaptureFailure(ctx.userId, input.jobId, input.itemId, input.error)),
  list: viewerProcedure.query(({ ctx }) => listChannelImports(ctx.userId)),

  sources: viewerProcedure.query(({ ctx }) => listOwnedSources(ctx.userId)),

  removeSource: protectedProcedure
    .input(z.object({ sourceId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const removed = await removeOwnedSource(ctx.userId, input.sourceId);
      if (!removed) throw new TRPCError({ code: "NOT_FOUND" });
      return { removed: true as const };
    }),

  start: protectedProcedure
    .input(importInput)
    .mutation(async ({ ctx, input }) => {
      const capacity = await libraryVideoCapacity(ctx.userId);
      const target = parseYouTubeScope(input.scope);
      if (capacity.remaining === 0 && !(target?.kind === "video" && capacity.skipIds.includes(target.id))) throw new TRPCError({ code: "FORBIDDEN", message: "Library video limit reached. Remove a video or see README #run-locally." });
      if (!(await consumeDailyQuota(ctx.userId, "import"))) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Daily import limit reached" });
      }
      return startChannelImport(ctx.userId, input.scope);
    }),

  byId: viewerProcedure
    .input(z.object({ jobId: importJobIdSchema }))
    .query(async ({ ctx, input }) => {
      const job = await getChannelImport(ctx.userId, input.jobId);
      if (!job) throw new TRPCError({ code: "NOT_FOUND" });
      return job;
    }),

  retryFailures: protectedProcedure
    .input(z.object({ jobId: importJobIdSchema }))
    .mutation(async ({ ctx, input }) => {
      const job = await getChannelImport(ctx.userId, input.jobId);
      if (!job) throw new TRPCError({ code: "NOT_FOUND" });
      if (!canRetryImport(job.status, job.summary.failed, job.inputMode)) {
        throw new TRPCError({ code: "CONFLICT" });
      }
      const capacity = await libraryVideoCapacity(ctx.userId);
      if (capacity.remaining === 0 && job.items.some((item) => item.status === "failed" && !capacity.skipIds.includes(item.videoId))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Library video limit reached. Remove a video or see README #run-locally." });
      }
      if (!(await consumeDailyQuota(ctx.userId, "import"))) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Daily import limit reached" });
      }
      try {
        return await retryFailedChannelImport(ctx.userId, input.jobId);
      } catch (error) {
        if (error instanceof ImportNotFoundError) {
          throw new TRPCError({ code: "NOT_FOUND" });
        }
        if (error instanceof ImportNotRetryableError) {
          throw new TRPCError({ code: "CONFLICT" });
        }
        throw error;
      }
    }),
});
