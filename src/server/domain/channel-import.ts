import type {
  ChannelImport,
  ChannelImportItem,
} from "~/server/db/schema";

export type ImportJobStatus = ChannelImport["status"];
export type ImportItemStatus = ChannelImportItem["status"];

export const CHANNEL_IMPORT_LIMIT = 3;

export type ImportSummary = {
  discovered: number;
  queued: number;
  processing: number;
  ingested: number;
  skipped: number;
  failed: number;
};

/** Derive progress from the child rows so counters cannot drift during retries or crashes. */
export function summarizeImport(
  items: ReadonlyArray<Pick<ChannelImportItem, "status">>,
): ImportSummary {
  const summary: ImportSummary = {
    discovered: items.length,
    queued: 0,
    processing: 0,
    ingested: 0,
    skipped: 0,
    failed: 0,
  };

  for (const item of items) summary[item.status]++;
  return summary;
}

/** Queued jobs can be relaunched after an interrupted submit; completed jobs need failures. */
export function canRetryImport(
  status: ImportJobStatus,
  failedItems: number,
  inputMode: ChannelImport["inputMode"] = "server",
): boolean {
  if (inputMode === "browser") return failedItems > 0;
  return (
    status === "queued" ||
    status === "failed" ||
    (status === "completed" && failedItems > 0)
  );
}

/** A failure whose message is written for the user, so Sources may show it as is. */
export class UserFacingError extends Error {}

/** An import request Nexus refuses; `code` is the tRPC error the imports router maps it to. */
export class ImportRefusedError extends UserFacingError {
  constructor(
    readonly code: "BAD_REQUEST" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT",
    message: string = code,
  ) {
    super(message);
  }
}

export const IMPORT_RETRY_MESSAGE = "Something went wrong on our side. Retry to try again.";

/**
 * The error a user sees for a failed import: a UserFacingError's own words, or one safe retry
 * message for anything else (database, driver, unknown), whose full error goes to the server log.
 */
export function importErrorMessage(error: unknown): string {
  if (error instanceof UserFacingError) return error.message.slice(0, 1_000);
  console.error("[import] unexpected failure", error);
  return IMPORT_RETRY_MESSAGE;
}
