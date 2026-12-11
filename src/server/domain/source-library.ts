import { and, desc, eq, or } from "drizzle-orm";

import { env } from "~/env";
import { db } from "~/server/db";
import { source, userSource } from "~/server/db/schema";
import { ImportRefusedError } from "~/server/domain/channel-import";
import {
  isSharedSource,
  libraryCreatorHandle,
  type SourceLibrary,
} from "~/server/domain/source-access";
type AllowedCreator = SourceLibrary["allowedCreators"][number];
const sharedSource = isSharedSource(source.creatorHandle, source.metadata);
const creatorHandle = libraryCreatorHandle(source.id, source.creatorHandle, userSource.userId);

/** Give one user access to an indexed source without duplicating its content. */
export async function attachSourceToUser(
  userId: string,
  sourceId: string,
  executor: Pick<typeof db, "insert"> = db,
) {
  await executor
    .insert(userSource)
    .values({ userId, sourceId })
    .onConflictDoNothing();
}

/** The user-facing source library, including the shared catalog, newest first. */
export async function listOwnedSources(userId: string) {
  return db
    .select({
      id: source.id,
      title: source.title,
      url: source.url,
      author: source.author,
      creatorHandle,
      publishedAt: source.publishedAt,
      createdAt: source.createdAt,
      isPublic: sharedSource,
    })
    .from(source)
    .leftJoin(
      userSource,
      and(eq(source.id, userSource.sourceId), eq(userSource.userId, userId)),
    )
    .where(
      or(
        eq(userSource.userId, userId),
        eq(source.userId, userId),
        sharedSource,
      ),
    )
    .orderBy(desc(source.createdAt));
}

/** Count distinct private library videos, while skipping every accessible copy at selection. */
export async function libraryVideoCapacity(userId: string) {
  const rows = await db.selectDistinct({ videoId: source.externalId, shared: sharedSource })
    .from(source)
    .leftJoin(userSource, and(eq(source.id, userSource.sourceId), eq(userSource.userId, userId)))
    .where(and(eq(source.kind, "youtube_video"), or(
      eq(userSource.userId, userId), eq(source.userId, userId), sharedSource,
    )));
  const used = new Set(rows.filter((row) => !row.shared).map((row) => row.videoId)).size;
  const limit = env.LIBRARY_VIDEO_LIMIT;
  return { limit, used, remaining: Math.max(0, limit - used), skipIds: [...new Set(rows.map((row) => row.videoId))] };
}

/**
 * The one library-limit rule. Videos the user can already open are free; each new one takes a slot.
 * Without `videoIds` (a channel not discovered yet) it needs one free slot. Returns the new IDs and
 * the slots that were free, or throws a FORBIDDEN ImportRefusedError.
 */
export async function admitLibraryVideos(userId: string, videoIds?: readonly string[]) {
  const capacity = await libraryVideoCapacity(userId);
  const newIds = [...new Set(videoIds)].filter((id) => !capacity.skipIds.includes(id));
  if (Math.max(newIds.length, videoIds ? 0 : 1) > capacity.remaining) {
    throw new ImportRefusedError("FORBIDDEN", "Library video limit reached. Remove a video or see README #run-locally to raise the limit.");
  }
  return { newIds, remaining: capacity.remaining };
}

/** Reuse accessible content or a removed private upload without a provider lookup. */
export async function reusableLibraryVideo(userId: string, videoId: string, browser: boolean) {
  const [row] = await db.select({ id: source.id, title: source.title }).from(source)
    .leftJoin(userSource, and(eq(source.id, userSource.sourceId), eq(userSource.userId, userId)))
    .where(and(eq(source.kind, "youtube_video"), eq(source.externalId, videoId), or(
      eq(userSource.userId, userId), eq(source.userId, userId), sharedSource,
      ...(browser ? [eq(source.uploaderId, userId)] : []),
    ))).limit(1);
  return row;
}

/** Remove only this user's membership; source content and other memberships remain. */
export async function removeOwnedSource(
  userId: string,
  sourceId: string,
): Promise<boolean> {
  const { removedMemberships, removedLegacyOwnership } = await db.transaction(
    async (tx) => {
      const removedMemberships = await tx
        .delete(userSource)
        .where(
          and(eq(userSource.sourceId, sourceId), eq(userSource.userId, userId)),
        )
        .returning({ sourceId: userSource.sourceId });
      const removedLegacyOwnership = await tx
        .update(source)
        .set({ userId: null })
        .where(and(eq(source.id, sourceId), eq(source.userId, userId)))
        .returning({ sourceId: source.id });

      return { removedMemberships, removedLegacyOwnership };
    },
  );

  return removedMemberships.length > 0 || removedLegacyOwnership.length > 0;
}

type CreatorSource = {
  handle: string | null;
  displayName: string | null;
};

type LibrarySourceRow = {
  id: string;
  title: string;
  url: string;
  author: string | null;
  creatorHandle: string | null;
};

type LibraryCreator = {
  handle: string | null;
  displayName: string;
  videos: Array<Pick<LibrarySourceRow, "id" | "title" | "url">>;
};

/** Collapse a user's sources into a stable, unique creator roster. */
export function deriveAllowedCreators(rows: CreatorSource[]): AllowedCreator[] {
  const creators = new Map<string, Set<string>>();

  for (const row of rows) {
    const handle = row.handle;
    if (!handle?.trim()) continue;

    const displayName = row.displayName?.trim();
    const names = creators.get(handle) ?? new Set<string>();
    if (displayName) names.add(displayName);
    creators.set(handle, names);
  }

  return [...creators]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([handle, names]) => ({
      handle,
      displayName:
        [...names].sort(
          (left, right) =>
            right.length - left.length || left.localeCompare(right),
        )[0] ?? handle,
    }));
}

/** Group owned source rows into the creator cards used by the earlier Sources API. */
export function groupLibrarySources(
  rows: readonly LibrarySourceRow[],
): LibraryCreator[] {
  const displayNames = new Map(
    deriveAllowedCreators(
      rows.map((row) => ({
        handle: row.creatorHandle,
        displayName: row.author,
      })),
    ).map((creator) => [creator.handle, creator.displayName]),
  );
  const creators = new Map<string, LibraryCreator>();

  for (const row of rows) {
    const key = row.creatorHandle ?? "";
    const video = { id: row.id, title: row.title, url: row.url };
    const existing = creators.get(key);
    if (existing) {
      existing.videos.push(video);
      continue;
    }

    creators.set(key, {
      handle: row.creatorHandle,
      displayName: row.creatorHandle
        ? (displayNames.get(row.creatorHandle) ?? row.creatorHandle)
        : "Other sources",
      videos: [video],
    });
  }

  return [...creators.values()].sort((left, right) =>
    left.displayName.localeCompare(right.displayName),
  );
}

/** Compatibility read for the existing source overview endpoint. */
export async function listLibraryCreators(userId: string) {
  return groupLibrarySources(await listOwnedSources(userId));
}

/** Load the searchable-library facts available to this user. */
export async function loadSourceLibrary(
  userId: string,
): Promise<SourceLibrary> {
  const rows = await db
    .select({
      handle: creatorHandle,
      displayName: source.author,
    })
    .from(source)
    .leftJoin(
      userSource,
      and(eq(source.id, userSource.sourceId), eq(userSource.userId, userId)),
    )
    .where(
      or(
        eq(userSource.userId, userId),
        eq(source.userId, userId),
        sharedSource,
      ),
    );

  return {
    hasSources: rows.length > 0,
    allowedCreators: deriveAllowedCreators(rows),
  };
}
