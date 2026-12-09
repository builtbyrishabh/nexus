import { createTRPCRouter, viewerProcedure } from "~/server/api/trpc";
import { listLibraryCreators } from "~/server/domain/source-library";
import { listChannelImports } from "~/server/imports/channel-import";

/** Source-library reads, scoped to the viewer; a guest sees only the shared catalog. */
export const sourcesRouter = createTRPCRouter({
  overview: viewerProcedure.query(async ({ ctx }) => {
    const [creators, imports] = await Promise.all([
      listLibraryCreators(ctx.userId),
      listChannelImports(ctx.userId),
    ]);
    return { creators, imports };
  }),
});
