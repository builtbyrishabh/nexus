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

/** Format library counts consistently across chat and the source list. */
export function videoCount(count: number) {
  return `${count} ${count === 1 ? "video" : "videos"}`;
}

/** Select the first named creator’s videos, most recently added first. */
export function libraryCreator(sources: RouterOutputs["imports"]["sources"]) {
  for (const source of sources) {
    const slug = source.creatorHandle?.trim().replace(/^@/, "");
    const handle = slug && !channelId.test(slug) ? `@${slug}` : null;
    const name = source.author?.trim() || handle;
    if (!name) continue;

    const key = creatorKey(source);
    const videos = sources
      .filter((video) => creatorKey(video) === key)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const presentation = source.isPublic
      ? {
          portrait: "/creators/alexhormozi.jpg",
          starters: ["How would Alex get his first 10 clients?", "When should I raise my prices?"],
        }
      : {
          portrait: null,
          starters: [
            `What are ${name}’s most important ideas?`,
            `What advice does ${name} repeat most often?`,
          ],
        };
    return { name, handle, videos, ...presentation };
  }
  return null;
}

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
