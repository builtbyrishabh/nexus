import { z } from "zod";

/** Canonical creator handle whose ingested catalog is available to every user. */
export const PUBLIC_CREATOR_HANDLE = "alexhormozi";

export const sourceLibrarySchema = z.object({
  hasSources: z.boolean(),
  allowedCreators: z.array(
    z.object({
      handle: z.string().min(1),
      displayName: z.string().min(1),
    }),
  ),
});

export type SourceLibrary = z.infer<typeof sourceLibrarySchema>;
