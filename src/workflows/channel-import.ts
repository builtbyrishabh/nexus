import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { createHook, FatalError, getWorkflowMetadata } from "workflow";

import { captureEvent } from "~/server/telemetry";
import type { BrowserCapture } from "~/lib/browser-import";
import { env } from "~/env";
import { parseYouTubeScope } from "~/lib/youtube-url";
import { db } from "~/server/db";
import {
  channelImport,
  channelImportItem,
  type ChannelImport,
} from "~/server/db/schema";
import {
  CHANNEL_IMPORT_LIMIT,
  importErrorMessage,
} from "~/server/domain/channel-import";
import { UserFacingError } from "~/server/domain/errors";
import { admitLibraryVideos, attachSourceToUser, reusableLibraryVideo } from "~/server/domain/source-library";
import type { SourceRef } from "~/server/domain/types";
import { IN_FLIGHT } from "~/server/ingest/channel";
import { ingestSource } from "~/server/ingest/pipeline";
import {
  discoverYoutubeChannel,
  youtubeLoader,
} from "~/server/ingest/youtube-loader";

type ImportWorkItem = { id: string; externalId: string };

type ImportItemSteps = {
  process(item: ImportWorkItem): Promise<void>;
  fail(itemId: string, error: string): Promise<void>;
};

/** Bounded, failure-isolated orchestration kept injectable for deterministic tests. */
export async function settleImportItems(
  items: ImportWorkItem[],
  steps: ImportItemSteps,
): Promise<void> {
  const batchSize = env.SUPADATA_API_KEY ? 1 : IN_FLIGHT;
  for (let index = 0; index < items.length; index += batchSize) {
    const results = await Promise.allSettled(
      items.slice(index, index + batchSize).map(async (item) => {
        try {
          await steps.process(item);
        } catch (error) {
          await steps.fail(item.id, importErrorMessage(error));
        }
      }),
    );
    const rejected = results.find((result) => result.status === "rejected");
    if (rejected?.status === "rejected") throw rejected.reason;
  }
}

/** Persist the selected uploads once and settle each item independently. */
export async function runChannelImport(jobId: string): Promise<void> {
  "use workflow";

  using activeRun = createHook({ token: `channel-import:${jobId}` });
  if (await activeRun.getConflict()) return;

  try {
    const prepared = await prepareImport(jobId);
    if (!prepared) return;
    if ("refusal" in prepared) return await failImport(jobId, prepared.refusal);
    await settleImportItems(prepared.items, {
      process: processImportVideo,
      fail: failImportVideo,
    });
    await completeImport(jobId);
  } catch (error) {
    await failImport(jobId, importErrorMessage(error));
    throw error;
  }
}

/**
 * A step hands the workflow only an error's message, so a refusal the user should read comes back
 * as a value; every other failure reaches the workflow as one safe retry message.
 */
type PreparedImport = { items: ImportWorkItem[] } | { refusal: string } | undefined;

async function prepareImport(jobId: string): Promise<PreparedImport> {
  "use step";

  const job = await db.query.channelImport.findFirst({
    where: eq(channelImport.id, jobId),
  });
  if (!job) throw new FatalError(`Import job ${jobId} does not exist`);
  if (job.inputMode === "browser") return;

  const queued = await db
    .select({ id: channelImportItem.id, externalId: channelImportItem.externalId })
    .from(channelImportItem)
    .where(
      and(
        eq(channelImportItem.jobId, jobId),
        eq(channelImportItem.status, "queued"),
      ),
    )
    .orderBy(asc(channelImportItem.position));

  if (queued.length > 0) {
    await db
      .update(channelImport)
      .set({ status: "processing", startedAt: job.startedAt ?? new Date() })
      .where(eq(channelImport.id, jobId));
    return { items: queued };
  }

  const existingItems = await db.query.channelImportItem.findFirst({
    where: eq(channelImportItem.jobId, jobId),
  });
  if (existingItems) return { items: [] };

  await db
    .update(channelImport)
    .set({ status: "discovering", startedAt: job.startedAt ?? new Date() })
    .where(eq(channelImport.id, jobId));

  try {
    return { items: await discoverImportItems(job) };
  } catch (error) {
    if (error instanceof UserFacingError) return { refusal: error.message };
    throw error;
  }
}

/** Choose the uploads a new job imports and persist them as its queued items. */
async function discoverImportItems(job: ChannelImport): Promise<ImportWorkItem[]> {
  const target = parseYouTubeScope(job.scope);
  if (!target) throw new UserFacingError("The import has an invalid YouTube source");

  const { remaining, skipIds } = await admitLibraryVideos(job.userId, target.kind === "video" ? [target.id] : undefined);
  const discovered = target.kind === "video"
    ? { refs: [{ externalId: target.id }], creatorHandle: null }
    : await discoverYoutubeChannel(job.scope, CHANNEL_IMPORT_LIMIT);
  if (discovered.refs.length === 0) {
    throw new UserFacingError("The channel has no discoverable videos");
  }
  // Videos the user can already open are free; the remaining slots go to the newest new uploads.
  const admitted = new Set(discovered.refs.map((ref) => ref.externalId).filter((id) => !skipIds.includes(id)).slice(0, remaining));
  const refs = discovered.refs.filter((ref) => skipIds.includes(ref.externalId) || admitted.has(ref.externalId));

  return db.transaction(async (tx) => {
    const items = await tx
      .insert(channelImportItem)
      .values(
        refs.map((ref, position) => ({
          jobId: job.id,
          externalId: ref.externalId,
          position,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: channelImportItem.id, externalId: channelImportItem.externalId });

    await tx
      .update(channelImport)
      .set({
        creatorHandle: discovered.creatorHandle,
        status: "processing",
      })
      .where(eq(channelImport.id, job.id));

    return items;
  });
}

async function processImportVideo(item: ImportWorkItem, browser?: { jobId: string; capture: BrowserCapture }): Promise<void> {
  "use step";

  const [claimed] = await db
    .update(channelImportItem)
    .set({
      status: "processing",
      attempts: sql`${channelImportItem.attempts} + 1`,
      error: null,
    })
    .where(
      and(
        eq(channelImportItem.id, item.id),
        eq(channelImportItem.status, "queued"),
        ...(browser ? [eq(channelImportItem.jobId, browser.jobId)] : []),
      ),
    )
    .returning({ jobId: channelImportItem.jobId });

  if (!claimed) return;

  const job = await db.query.channelImport.findFirst({
    where: eq(channelImport.id, claimed.jobId),
  });
  if (!job) throw new FatalError(`Import job ${claimed.jobId} does not exist`);

  if ((job.inputMode === "browser") !== Boolean(browser)) throw new FatalError("Import input mode mismatch");

  const ref: SourceRef = {
    kind: "youtube_video",
    externalId: item.externalId,
  };

  try {
    // Admit before paid work, and again before attaching: parallel items may have taken the last slot.
    await admitLibraryVideos(job.userId, [item.externalId]);
    const reused = await reusableLibraryVideo(job.userId, item.externalId, Boolean(browser));
    const loader = browser ? {
      async *discover() { throw new Error("Browser imports cannot discover on the server"); },
      async loadTranscript() { return { provenance: "captions" as const, segments: browser.capture.segments }; },
      async loadMeta() {
        return {
          kind: "youtube_video" as const, externalId: browser.capture.videoId,
          title: browser.capture.title, author: browser.capture.author,
          url: `https://www.youtube.com/watch?v=${browser.capture.videoId}`,
        };
      },
    } : youtubeLoader;
    const outcome = reused
      ? { status: "skipped" as const, sourceId: reused.id, title: reused.title, reason: "already-indexed" }
      : await ingestSource(ref, loader, {
          intent: "library-import",
          creatorHandle: job.creatorHandle ?? undefined,
          ...(browser && { browserImport: { uploaderId: job.userId } }),
        });
    await admitLibraryVideos(job.userId, [item.externalId]);

    await db.transaction(async (tx) => {
      await attachSourceToUser(job.userId, outcome.sourceId, tx);
      await tx
        .update(channelImportItem)
        .set({
          status: outcome.status,
          sourceId: outcome.sourceId,
          title: outcome.title,
          skipReason: outcome.status === "skipped" ? outcome.reason : null,
          error: null,
        })
        .where(eq(channelImportItem.id, item.id));
    });
  } catch (error) {
    await db
      .update(channelImportItem)
      .set({ status: "failed", error: importErrorMessage(error) })
      .where(eq(channelImportItem.id, item.id));
  }
}

// Paid processing must not repeat automatically after an ambiguous failure.
(processImportVideo as typeof processImportVideo & { maxRetries: number }).maxRetries = 0;

async function failImportVideo(itemId: string, error: string): Promise<void> {
  "use step";
  await db
    .update(channelImportItem)
    .set({ status: "failed", error })
    .where(
      and(
        eq(channelImportItem.id, itemId),
        inArray(channelImportItem.status, ["queued", "processing"]),
      ),
    );
}

/** Finish a job once no item is left to work on; safe to call after every item. */
export async function completeImport(jobId: string): Promise<void> {
  "use step";
  const [job] = await db.transaction(async (tx) => {
    // Lock the job first so the item check below runs in a fresh snapshot, after any retry that
    // requeued items has committed (a retry locks the job before requeueing).
    await tx.select({ id: channelImport.id }).from(channelImport).where(eq(channelImport.id, jobId)).for("update");
    return tx
      .update(channelImport)
      .set({ status: "completed", error: null, finishedAt: new Date() })
      .where(and(
        eq(channelImport.id, jobId), ne(channelImport.status, "completed"),
        sql`not exists (select 1 from ${channelImportItem} where ${channelImportItem.jobId} = ${channelImport.id} and ${channelImportItem.status} in ('queued', 'processing'))`,
      ))
      .returning({ userId: channelImport.userId, inputMode: channelImport.inputMode });
  });
  if (job)
    await captureEvent(job.userId, {
      event: "import_finished",
      properties: {
        import_id: jobId,
        // A browser job spans one run per upload, so its start and finish share the job's own ID.
        run_id: job.inputMode === "browser" ? `browser:${jobId}` : getWorkflowMetadata().workflowRunId,
        outcome: "completed",
      },
    });
}

async function failImport(jobId: string, error: string): Promise<void> {
  "use step";
  const [job] = await db.transaction(async (tx) => {
    await tx
      .update(channelImportItem)
      .set({ status: "failed", error })
      .where(
        and(
          eq(channelImportItem.jobId, jobId),
          eq(channelImportItem.status, "processing"),
        ),
      );
    return tx
      .update(channelImport)
      .set({ status: "failed", error, finishedAt: new Date() })
      .where(eq(channelImport.id, jobId))
      .returning({ userId: channelImport.userId });
  });
  if (job)
    await captureEvent(job.userId, {
      event: "import_finished",
      properties: {
        import_id: jobId,
        run_id: getWorkflowMetadata().workflowRunId,
        outcome: "failed",
        code: "workflow_failed",
      },
    });
}

/** The capture is durable Workflow input; this run can settle only its claimed video. */
export async function runBrowserItem(jobId: string, itemId: string, capture: BrowserCapture): Promise<void> {
  "use workflow";
  try {
    await processImportVideo({ id: itemId, externalId: capture.videoId }, { jobId, capture });
  } catch (error) {
    await failImportVideo(itemId, importErrorMessage(error));
  }
  await completeImport(jobId);
}
