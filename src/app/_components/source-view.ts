import { channelId } from "~/lib/youtube-url";
import type { RouterOutputs } from "~/trpc/react";

export type ImportOverview =
  RouterOutputs["sources"]["overview"]["imports"][number];

const activeImportStatuses = [
  "queued",
  "discovering",
  "processing",
] as const;

/**
 * Stable per-creator grouping key: prefer the handle, fall back to author.
 * Namespaced with a reserved prefix so free-text values can never collide with
 * control sentinels like "all".
 */
export function creatorKey(source: {
  creatorHandle: string | null;
  author: string | null;
}) {
  if (source.creatorHandle !== null) return `creator:${source.creatorHandle}`;
  if (source.author !== null) return `creator:${source.author}`;
  return "unknown";
}

/** Select the same creator group as the library tabs, newest publication first. */
export function libraryCreator(sources: RouterOutputs["imports"]["sources"]) {
  for (const source of sources) {
    const slug = source.creatorHandle?.trim().replace(/^@/, "");
    const handle = slug && !channelId.test(slug) ? `@${slug}` : null;
    const name = source.author?.trim() || handle;
    if (!name) continue;

    const key = creatorKey(source);
    const videos = sources
      .filter((video) => creatorKey(video) === key)
      .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
    const hasPublicVideos = videos.some((video) => video.isPublic);
    return {
      name,
      handle,
      portrait: hasPublicVideos ? "/creators/alexhormozi.jpg" : null,
      hasPublicVideos,
      videos,
    };
  }
  return null;
}

/** Library imports skip only videos Nexus already indexed, so name skips for the reuse. */
export const ALREADY_INDEXED_LABEL = "already indexed";

export function isActiveImport(status: ImportOverview["status"]): boolean {
  return activeImportStatuses.includes(
    status as (typeof activeImportStatuses)[number],
  );
}

export function importStatusLabel(job: ImportOverview): string {
  if (job.status === "completed" && job.summary.failed > 0) {
    return "Completed with failures";
  }
  return {
    queued: "Queued",
    discovering: "Discovering videos",
    processing: "Processing",
    completed: "Completed",
    failed: "Failed",
  }[job.status];
}
