import { sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";

import { channelImport, channelImportItem } from "~/server/db/schema";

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

/** Attribute an untagged video using the member's most recent successful channel import. */
export function libraryCreatorHandle(
  sourceId: SQLWrapper,
  canonicalHandle: SQLWrapper,
  memberUserId: SQLWrapper,
) {
  return sql<string | null>`coalesce(${canonicalHandle}, (
    SELECT ${channelImport.creatorHandle}
    FROM ${channelImport}
    JOIN ${channelImportItem} ON ${channelImportItem.jobId} = ${channelImport.id}
    WHERE ${channelImport.userId} = ${memberUserId}
      AND ${channelImportItem.sourceId} = ${sourceId}
      AND ${channelImport.creatorHandle} IS NOT NULL
      AND ${channelImportItem.status} IN ('ingested', 'skipped')
    ORDER BY ${channelImport.createdAt} DESC, ${channelImport.id} DESC
    LIMIT 1
  ))`;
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
