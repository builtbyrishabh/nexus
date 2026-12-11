import type { RouterOutputs } from "~/trpc/react";

export type ImportOverview =
  RouterOutputs["sources"]["overview"]["imports"][number];

const activeImportStatuses = [
  "queued",
  "discovering",
  "processing",
] as const;

type SourceIdentity = {
  author: string | null;
  creatorHandle: string | null;
};

/** Find the first source that can name a creator in chat suggestions. */
export function firstCreatorName(
  sources: readonly SourceIdentity[],
): string | undefined {
  for (const source of sources) {
    const name = source.author?.trim() || source.creatorHandle?.trim();
    if (name) return name;
  }
}

/** Library imports skip only videos Nexus already indexed, so name skips for the reuse. */
export const ALREADY_INDEXED_LABEL = "already indexed";

export function isActiveImport(status: ImportOverview["status"]): boolean {
  return activeImportStatuses.includes(
    status as (typeof activeImportStatuses)[number],
  );
}

export function importStatusLabel(job: ImportOverview): string {
  if (job.inputMode === "browser" && job.status === "processing") {
    return job.summary.processing > 0 ? "Indexing" : "Waiting for Chrome";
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
