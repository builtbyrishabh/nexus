import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { start } from "workflow/api";
import { after } from "next/server";
import { captureEvent } from "~/server/telemetry";

import { db } from "~/server/db";
import {
  channelImport,
  channelImportItem,
} from "~/server/db/schema";
import {
  canRetryImport,
  importErrorMessage,
  summarizeImport,
} from "~/server/domain/channel-import";
import { TRPCError } from "@trpc/server";
import type { z } from "zod";
import { browserStartSchema, type BrowserCapture } from "~/lib/browser-import";
import { libraryVideoCapacity } from "~/server/domain/source-library";
import { consumeDailyQuota } from "~/server/usage-quota";
import { completeImport, runBrowserItem, runChannelImport } from "~/workflows/channel-import";

const restartableJobStatuses: Array<"queued" | "completed" | "failed"> = [
  "queued",
  "completed",
  "failed",
];
const activeJobStatuses: Array<"queued" | "discovering" | "processing"> = [
  "queued",
  "discovering",
  "processing",
];
const terminalJobStatuses: Array<"completed" | "failed"> = [
  "completed",
  "failed",
];
const terminalHistoryLimit = 20;

export class ImportNotRetryableError extends Error {}
export class ImportNotFoundError extends Error {}

export function combineImportHistory<T extends { createdAt: Date }>(
  active: readonly T[],
  recentTerminal: readonly T[],
): T[] {
  return [...active, ...recentTerminal.slice(0, terminalHistoryLimit)].sort(
    (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
  );
}

/** Active jobs plus recent history, with counters derived from child rows. */
export async function listChannelImports(userId: string) {
  const [active, recentTerminal] = await Promise.all([
    db.query.channelImport.findMany({
      where: and(
        eq(channelImport.userId, userId),
        inArray(channelImport.status, activeJobStatuses),
      ),
      orderBy: [desc(channelImport.createdAt)],
    }),
    db.query.channelImport.findMany({
      where: and(
        eq(channelImport.userId, userId),
        inArray(channelImport.status, terminalJobStatuses),
      ),
      orderBy: [desc(channelImport.createdAt)],
      limit: terminalHistoryLimit,
    }),
  ]);
  const jobs = combineImportHistory(active, recentTerminal);
  if (jobs.length === 0) return [];

  const itemRows = await db
    .select({
      id: channelImportItem.id,
      jobId: channelImportItem.jobId,
      status: channelImportItem.status,
    })
    .from(channelImportItem)
    .where(
      inArray(
        channelImportItem.jobId,
        jobs.map((job) => job.id),
      ),
    );
  const itemsByJob = new Map<string, typeof itemRows>();
  for (const item of itemRows) {
    const items = itemsByJob.get(item.jobId) ?? [];
    items.push(item);
    itemsByJob.set(item.jobId, items);
  }

  return jobs.map((job) => ({
    id: job.id,
    scope: job.scope,
    inputMode: job.inputMode,
    status: job.status,
    creatorHandle: job.creatorHandle,
    error: job.error,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    summary: summarizeImport(itemsByJob.get(job.id) ?? []),
    queuedItemIds: (itemsByJob.get(job.id) ?? []).filter((item) => item.status === "queued").map((item) => item.id),
  }));
}

/** Enqueue first, then persist the run ID as optional operational metadata. */
export async function launchChannelImport(
  jobId: string,
  userId: string,
): Promise<void> {
  const job = await db.query.channelImport.findFirst({ where: and(eq(channelImport.id, jobId), eq(channelImport.userId, userId)) });
  if (!job) throw new ImportNotFoundError();
  if (job.inputMode === "browser") throw new ImportNotRetryableError();
  let run: Awaited<ReturnType<typeof start>>;
  try {
    run = await start(runChannelImport, [jobId]);
  } catch (error) {
    await db
      .update(channelImport)
      .set({
        status: "failed",
        error: importErrorMessage(error),
        finishedAt: new Date(),
      })
      .where(eq(channelImport.id, jobId));
    throw error;
  }

  after(() =>
    captureEvent(userId, {
      event: "import_started",
      properties: { import_id: jobId, run_id: run.runId },
    }),
  );

  try {
    await db
      .update(channelImport)
      .set({ workflowRunId: run.runId })
      .where(eq(channelImport.id, jobId));
  } catch (error) {
    // The workflow was accepted. A diagnostic write must not turn that truth into a failed job.
    console.error(
      `[channel-import] workflow ${run.runId} started for ${jobId}, but its run ID was not saved`,
      error,
    );
  }
}

/** Persist and enqueue a durable import; the workflow continues after this call returns. */
export async function startChannelImport(userId: string, scope: string) {
  const [job] = await db
    .insert(channelImport)
    .values({ userId, scope: scope.trim() })
    .returning({ id: channelImport.id });
  if (!job) throw new Error("Failed to create the channel import");

  await launchChannelImport(job.id, userId);

  return { jobId: job.id };
}

/** Load one import through its owner predicate; foreign IDs are indistinguishable from missing. */
export async function getChannelImport(userId: string, jobId: string) {
  const job = await db.query.channelImport.findFirst({
    where: and(
      eq(channelImport.id, jobId),
      eq(channelImport.userId, userId),
    ),
  });
  if (!job) return undefined;

  const items = await db
    .select()
    .from(channelImportItem)
    .where(eq(channelImportItem.jobId, jobId))
    .orderBy(asc(channelImportItem.position));

  return {
    id: job.id,
    scope: job.scope,
    inputMode: job.inputMode,
    status: job.status,
    error: job.error,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    summary: summarizeImport(items),
    items: items.map((item) => ({
      id: item.id,
      videoId: item.externalId,
      position: item.position,
      status: item.status,
      attempts: item.attempts,
      sourceId: item.sourceId,
      title: item.title,
      skipReason: item.skipReason,
      error: item.error,
    })),
  };
}

/** Atomically requeue only failures, leaving successful canonical work untouched. */
export async function retryFailedChannelImport(userId: string, jobId: string) {
  const job = await db.query.channelImport.findFirst({
    where: and(
      eq(channelImport.id, jobId),
      eq(channelImport.userId, userId),
    ),
  });
  if (!job) throw new ImportNotFoundError();

  const failedItem = await db.query.channelImportItem.findFirst({
    where: and(
      eq(channelImportItem.jobId, jobId),
      eq(channelImportItem.status, "failed"),
    ),
  });
  if (!canRetryImport(job.status, failedItem ? 1 : 0, job.inputMode)) {
    throw new ImportNotRetryableError();
  }

  const claimed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(channelImport)
      .set({ status: job.inputMode === "browser" ? "processing" : "queued", error: null, finishedAt: null })
      .where(
        and(
          eq(channelImport.id, jobId),
          eq(channelImport.userId, userId),
          inArray(channelImport.status, job.inputMode === "browser" ? [...restartableJobStatuses, "processing"] : restartableJobStatuses),
        ),
      )
      .returning({ id: channelImport.id });

    if (!row) return undefined;

    await tx
      .update(channelImportItem)
      .set({ status: "queued", error: null })
      .where(
        and(
          eq(channelImportItem.jobId, jobId),
          eq(channelImportItem.status, "failed"),
        ),
      );
    return row;
  });

  if (!claimed) throw new ImportNotRetryableError();

  if (job.inputMode !== "browser") await launchChannelImport(jobId, userId);

  return { jobId };
}

/** Validate admission before spending one batch allowance; save the fixed list before capture. */
export async function startBrowserImport(userId: string, input: z.infer<typeof browserStartSchema>) {
  const capacity = await libraryVideoCapacity(userId);
  const ids = [...new Set(input.videoIds)].filter((id) => !capacity.skipIds.includes(id));
  if (ids.length === 0) throw new TRPCError({ code: "CONFLICT", message: "These videos are already in your library" });
  if (ids.length > capacity.remaining) throw new TRPCError({ code: "FORBIDDEN", message: "Library video limit reached. Remove a video or see README #run-locally to raise the limit." });
  if (!(await consumeDailyQuota(userId, "import"))) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Daily import limit reached" });
  const job = await db.transaction(async (tx) => {
    const [saved] = await tx.insert(channelImport).values({
      userId, scope: input.scope, inputMode: "browser", status: "processing",
      creatorHandle: input.creator.handle?.slice(1), startedAt: new Date(),
    }).returning({ id: channelImport.id });
    if (!saved) throw new Error("Failed to create the browser import");
    await tx.insert(channelImportItem).values(ids.map((externalId, position) => ({ jobId: saved.id, externalId, position })));
    return saved;
  });
  after(() => captureEvent(userId, { event: "import_started", properties: { import_id: job.id, run_id: `browser:${job.id}` } }));
  return { jobId: job.id };
}

async function ownedBrowserItem(userId: string, jobId: string, itemId: string) {
  const job = await db.query.channelImport.findFirst({ where: and(eq(channelImport.id, jobId), eq(channelImport.userId, userId)) });
  if (!job) throw new TRPCError({ code: "NOT_FOUND" });
  if (job.inputMode !== "browser") throw new TRPCError({ code: "CONFLICT" });
  const item = await db.query.channelImportItem.findFirst({ where: and(eq(channelImportItem.id, itemId), eq(channelImportItem.jobId, jobId)) });
  if (!item) throw new TRPCError({ code: "NOT_FOUND" });
  return item;
}

/** ACK only after Workflow durably accepts the capture; a failed enqueue stays resumable. */
export async function uploadBrowserCapture(userId: string, jobId: string, itemId: string, capture: BrowserCapture) {
  const item = await ownedBrowserItem(userId, jobId, itemId);
  if (item.externalId !== capture.videoId) throw new TRPCError({ code: "BAD_REQUEST", message: "Capture does not match the selected video" });
  if (item.status !== "queued") return { status: item.status };
  const run = await start(runBrowserItem, [jobId, itemId, capture]);
  try {
    await db.update(channelImport).set({ workflowRunId: run.runId }).where(eq(channelImport.id, jobId));
  } catch (error) {
    console.error(`[browser-import] accepted ${run.runId} for ${jobId}; diagnostic write failed`, error);
  }
  return { status: "queued" as const };
}

/** A browser failure can settle only an owned row still waiting for capture. */
export async function reportBrowserCaptureFailure(userId: string, jobId: string, itemId: string, error: string) {
  await ownedBrowserItem(userId, jobId, itemId);
  await db.update(channelImportItem).set({ status: "failed", error }).where(and(
    eq(channelImportItem.id, itemId), eq(channelImportItem.jobId, jobId), eq(channelImportItem.status, "queued"),
  ));
  await completeImport(jobId);
  return { reported: true };
}
