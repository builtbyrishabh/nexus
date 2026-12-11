import { sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";

/** Canonical creator handle whose ingested catalog is available to every user. */
export const PUBLIC_CREATOR_HANDLE = "alexhormozi";

export const privateSourceMetadata = { visibility: "private" } as const;

/** Keep the existing shared catalog while new library imports require a membership. */
export function isSharedSource(creatorHandle: SQLWrapper, metadata: SQLWrapper) {
  return sql<boolean>`(
    coalesce(${creatorHandle} = ${PUBLIC_CREATOR_HANDLE}, false)
    AND (${metadata} ->> 'visibility') IS DISTINCT FROM ${privateSourceMetadata.visibility}
  )`;
}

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
