import { RequestContext } from "@mastra/core/request-context";
import { z } from "zod";

import { CitationCounter } from "~/server/domain/citations";
import { sourceLibrarySchema } from "~/server/domain/source-access";
import type { SourceLibrary } from "~/server/domain/source-library";

export const nexusRequestContextSchema = sourceLibrarySchema.extend({
  userId: z.string().min(1),
  citationCounter: z.instanceof(CitationCounter),
});

export type NexusRequestContext = z.infer<typeof nexusRequestContextSchema>;

/** Supply one agent invocation with the user's library and its own citation numbers. */
export function createNexusRequestContext(userId: string, library: SourceLibrary) {
  return new RequestContext<NexusRequestContext>([
    ["userId", userId],
    ["hasSources", library.hasSources],
    ["allowedCreators", library.allowedCreators],
    ["citationCounter", new CitationCounter()],
  ]);
}
