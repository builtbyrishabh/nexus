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
    return {
      name,
      handle,
      portrait: source.isPublic ? "/creators/alexhormozi.jpg" : null,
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

/** "1 video", "2 videos". */
export function countLabel(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

/** Queued browser videos wait for Chrome to capture them; queued server videos wait for the worker. */
export function queuedLabel(inputMode: ImportOverview["inputMode"]): string {
  return inputMode === "browser" ? "Waiting for Chrome" : "Queued";
}

/**
 * Poll while the server has work this page waits on. A browser job is idle while its videos wait
 * for Chrome, so it polls only for an accepted upload, indexing, or its final completion.
 */
export function importNeedsPolling(
  job: Pick<ImportOverview, "inputMode" | "status" | "summary">,
  hasAcceptedUpload: boolean,
): boolean {
  if (!isActiveImport(job.status) || job.inputMode !== "browser") return isActiveImport(job.status);
  return hasAcceptedUpload || job.summary.processing > 0 || job.summary.queued === 0;
}

export function importStatusLabel(job: ImportOverview): string {
  if (job.inputMode === "browser" && job.status === "processing") {
    return job.summary.queued > 0 && job.summary.processing === 0 ? queuedLabel("browser") : "Indexing";
  }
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

/** Acquisition failures stay distinct from server indexing failures. */
export function importItemError(error: string | null): string {
  switch (error) {
    case "missing-captions": return "No captions available for this video.";
    case "blocked": return "YouTube blocked caption access. Try capturing again in Chrome.";
    case "timeout": return "Caption capture timed out. Try capturing again.";
    case "unsupported": return "This YouTube page is unsupported. Update the Nexus extension and retry.";
    case "parse": return "Captions could not be read. Update the Nexus extension and retry.";
    default: return error ?? "This video could not be indexed. Retry failed videos to capture it again.";
  }
}
