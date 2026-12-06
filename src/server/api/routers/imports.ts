import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { parseYouTubeUrl, YOUTUBE_VIDEO_ID, youTubeVideoId } from "~/lib/youtube-url";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import {
  listOwnedSources,
  removeOwnedSource,
} from "~/server/domain/source-library";
import { canRetryImport } from "~/server/domain/channel-import";
import {
  getChannelImport,
  ImportNotFoundError,
  ImportNotRetryableError,
  listChannelImports,
  previewChannelImport,
  retryFailedChannelImport,
  startChannelImport,
} from "~/server/imports/channel-import";
import { consumeDailyQuota } from "~/server/usage-quota";

const jobIdSchema = z.string().uuid();
const importInput = z.object({
  scope: z.string().trim().min(1).max(500).refine((value) => {
    if (/^@[^/?#\s]+$/u.test(value) || /^UC[A-Za-z0-9_-]{22}$/.test(value) || YOUTUBE_VIDEO_ID.test(value)) {
      return true;
    }
    const url = parseYouTubeUrl(value);
    if (!url) return false;
    if (url.hostname.endsWith("youtu.be") || url.hostname === "www.youtube-nocookie.com" || url.pathname === "/watch") {
      return youTubeVideoId(url) !== null;
    }
    return url.pathname !== "/";
  }, "Enter a YouTube channel URL, @handle, channel ID, or video."),
});

/** Authenticated channel-import operations; ownership is always derived from Clerk context. */
export const importsRouter = createTRPCRouter({
  preview: protectedProcedure
    .input(importInput)
    .query(({ input }) => previewChannelImport(input.scope)),

  list: protectedProcedure.query(({ ctx }) => listChannelImports(ctx.userId)),

  sources: protectedProcedure.query(({ ctx }) => listOwnedSources(ctx.userId)),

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
      if (!(await consumeDailyQuota(ctx.userId, "import"))) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Daily import limit reached" });
      }
      return startChannelImport(ctx.userId, input.scope);
    }),

  byId: protectedProcedure
    .input(z.object({ jobId: jobIdSchema }))
    .query(async ({ ctx, input }) => {
      const job = await getChannelImport(ctx.userId, input.jobId);
      if (!job) throw new TRPCError({ code: "NOT_FOUND" });
      return job;
    }),

  retryFailures: protectedProcedure
    .input(z.object({ jobId: jobIdSchema }))
    .mutation(async ({ ctx, input }) => {
      const job = await getChannelImport(ctx.userId, input.jobId);
      if (!job) throw new TRPCError({ code: "NOT_FOUND" });
      if (!canRetryImport(job.status, job.summary.failed)) {
        throw new TRPCError({ code: "CONFLICT" });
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
