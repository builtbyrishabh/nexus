import { createHash } from "node:crypto";

import { and, eq, isNull, sql } from "drizzle-orm";

import { db } from "~/server/db";
import { chunk as chunkTable, source as sourceTable } from "~/server/db/schema";
import type { NewChunk } from "~/server/db/schema";
import { privateSourceMetadata } from "~/server/domain/source-access";
import type {
  SourceLoader,
  SourceMeta,
  SourceProvenance,
  SourceRef,
  Transcript,
} from "~/server/domain/types";
import { chunkSegments } from "~/server/ingest/chunk";
import { contextualizeChunks } from "~/server/ingest/contextualize";
import { embedTexts } from "~/server/ingest/embed";
import { metaText } from "~/server/ingest/meta-text";
import { toVideoId, youtubeLoader } from "~/server/ingest/youtube-loader";

/** One vocabulary for every per-source outcome, from a single video to a whole channel. */
export type IngestResult =
  | { status: "ingested"; ref: SourceRef; sourceId: string; title: string; chunks: number }
  | { status: "skipped"; ref: SourceRef; sourceId: string; title: string; reason: SkipReason }
  | { status: "failed"; ref: SourceRef; error: unknown };

export type SkipReason = "stt-final" | "unchanged" | "already-indexed";

/** What the gates read from an existing `source` row. */
type ExistingSource = {
  contentHash: string;
  metadata: Record<string, unknown> | null;
};

/**
 * The provenance gate. Pure, so the ordering contract is testable without a DB: an STT
 * transcript is final — nothing upstream can change it, so re-runs skip before fetching it.
 * Runs on the existing row alone. A skipped row may still repair placeholder metadata.
 */
export function provenanceGate(existing: ExistingSource | undefined): SkipReason | undefined {
  const provenance = existing?.metadata?.provenance;
  return provenance === "stt" ? "stt-final" : undefined;
}

/**
 * The hash gate. Same sha256 (of INDEX_VERSION + transcript text) means nothing that drives
 * re-indexing changed, so skip contextualize, embed and the chunk swap. The title also feeds the
 * context blurb but is not hashed; a skipped row repairs placeholder metadata separately.
 */
export function hashGate(
  existing: ExistingSource | undefined,
  contentHash: string,
): SkipReason | undefined {
  return existing?.contentHash === contentHash ? "unchanged" : undefined;
}

/**
 * Bump when the derived rows would change for the same transcript (chunking, the context
 * prompt, the embedding input). It rides in the content hash, so "run it again" re-indexes.
 * v2 (2026-09-07): the video title is fed to the context blurb.
 */
const INDEX_VERSION = 2;

export function contentHashOf(transcript: Transcript): string {
  return createHash("sha256")
    .update(`v${INDEX_VERSION}\n`)
    .update(transcript.segments.map((s) => s.text).join("\n"))
    .digest("hex");
}

type StoredMeta = { externalId: string; title: string; author: string | null };

/** No usable title: blank (older loaders could store one) or the loader's videoId placeholder. */
function lacksTitle(row: Pick<StoredMeta, "externalId" | "title">): boolean {
  return !metaText(row.title) || row.title === row.externalId;
}

export function hasPlaceholderMeta(row: StoredMeta): boolean {
  return lacksTitle(row) || !metaText(row.author);
}

/**
 * The fields a fresh lookup can fill on a row stored without them. Pure, so the repair rule is
 * testable without a DB. Known values are never replaced, and placeholders are never written.
 */
export function metadataRepair(
  row: StoredMeta,
  meta: SourceMeta,
): { title?: string; author?: string } | undefined {
  const patch = {
    ...(lacksTitle(row) && !lacksTitle(meta) ? { title: meta.title } : {}),
    ...(!metaText(row.author) && meta.author ? { author: meta.author } : {}),
  };
  return Object.keys(patch).length > 0 ? patch : undefined;
}

/**
 * Skipped rows still get missing metadata back. Only `loadMeta` runs: no transcript, chunk or
 * embedding work. Each write only lands if neither field changed since it was read, so a
 * concurrent writer is never overwritten. After a miss, the row is re-read and the fields this
 * lookup can still add are retried once, so two partial lookups (one title, one author) both land.
 */
async function repairMetadata(
  existing: typeof sourceTable.$inferSelect,
  ref: SourceRef,
  loader: SourceLoader,
): Promise<string> {
  if (!hasPlaceholderMeta(existing)) return existing.title;
  const meta = await loader.loadMeta(ref);
  let row: StoredMeta & { id: string } = existing;
  for (let attempt = 0; attempt < 2; attempt++) {
    const patch = metadataRepair(row, meta);
    if (!patch) return row.title;
    const [saved] = await db
      .update(sourceTable)
      .set(patch)
      .where(
        and(
          eq(sourceTable.id, row.id),
          eq(sourceTable.title, row.title),
          row.author === null ? isNull(sourceTable.author) : eq(sourceTable.author, row.author),
        ),
      )
      .returning({ title: sourceTable.title });
    if (saved) return saved.title;
    const current = await db.query.source.findFirst({
      columns: { id: true, externalId: true, title: true, author: true },
      where: eq(sourceTable.id, row.id),
    });
    if (!current) return row.title;
    row = current;
  }
  return row.title;
}

/**
 * Intentional catalog ingest publishes the canonical row and applies its creator tag even when the
 * transcript is unchanged, as the re-indexing upsert does. No chunk is touched, and an already
 * published, tagged row is not written.
 */
async function publishCatalogRow(row: typeof sourceTable.$inferSelect, creatorHandle: string | undefined) {
  const retag = creatorHandle !== undefined && creatorHandle !== row.creatorHandle;
  if (row.metadata?.visibility !== privateSourceMetadata.visibility && !retag) return;
  await db
    .update(sourceTable)
    .set({
      metadata: sql`coalesce(${sourceTable.metadata}, '{}'::jsonb) - 'visibility'`,
      ...(retag && { creatorHandle }),
    })
    .where(eq(sourceTable.id, row.id));
}

/**
 * Ingest one source end-to-end, idempotently, without naming a source kind. Gates run
 * cheapest first (provenance, then hash); only then `loadMeta -> chunk -> contextualize ->
 * embed -> upsert`.
 *
 * All remote work (transcript, embeddings) happens BEFORE any write, and the source hash +
 * chunk swap commit together in one transaction — so a failed embed or insert never leaves a
 * fresh hash pointing at missing chunks (which the next run would wrongly skip).
 */
export async function ingestSource(
  ref: SourceRef,
  loader: SourceLoader,
  opts?: { creatorHandle?: string } & (
    | { intent?: "library-import"; browserImport?: never }
    | { intent: "library-import"; browserImport: { uploaderId: string } }
  ),
): Promise<Exclude<IngestResult, { status: "failed" }>> {
  const identity = and(
    eq(sourceTable.kind, ref.kind),
    eq(sourceTable.externalId, ref.externalId),
    opts?.browserImport
      ? eq(sourceTable.uploaderId, opts.browserImport.uploaderId)
      : isNull(sourceTable.uploaderId),
  );
  const existing = await db.query.source.findFirst({
    where: identity,
  });
  const libraryImport = opts?.intent === "library-import";
  if (libraryImport && existing) {
    return { status: "skipped", ref, sourceId: existing.id, title: existing.title, reason: "already-indexed" };
  }

  // Past this point an existing row is the catalog's canonical row (library imports returned above).
  const sttFinal = provenanceGate(existing);
  if (existing && sttFinal) {
    await publishCatalogRow(existing, opts?.creatorHandle);
    const title = await repairMetadata(existing, ref, loader);
    return { status: "skipped", ref, sourceId: existing.id, title, reason: sttFinal };
  }

  const transcript = await loader.loadTranscript(ref);
  const contentHash = contentHashOf(transcript);

  const unchanged = hashGate(existing, contentHash);
  if (existing && unchanged) {
    await publishCatalogRow(existing, opts?.creatorHandle);
    const title = await repairMetadata(existing, ref, loader);
    return { status: "skipped", ref, sourceId: existing.id, title, reason: unchanged };
  }

  // Do all remote work up front. If any of it throws, nothing below runs and no row changes.
  // Contextual Retrieval: situate each chunk in the full transcript, then embed
  // `context + "\n" + text` (locked storage rule) so the vector carries the context while the
  // raw `text` stays separate for lexical search + display.
  const meta = await loader.loadMeta(ref);
  // During a lookup outage, situate chunks with the title we already know, not the placeholder.
  const contextTitle = lacksTitle(meta) && existing && !lacksTitle(existing) ? existing.title : meta.title;
  const transcriptText = transcript.segments.map((s) => s.text).join("\n");
  const built = chunkSegments(transcript.segments);
  const contexts =
    built.length === 0
      ? []
      : await contextualizeChunks(
          { title: contextTitle, text: transcriptText },
          built.map((c) => c.text),
        );
  const embeddings =
    built.length === 0
      ? []
      : await embedTexts(built.map((c, i) => `${contexts[i]}\n${c.text}`));

  // Provenance rides on the transcript; the pipeline never knows which STT service ran.
  const metadata: SourceProvenance = { provenance: transcript.provenance };
  if (transcript.sttProvider) metadata.sttProvider = transcript.sttProvider;

  const creatorHandle = opts?.creatorHandle ?? (libraryImport ? meta.creatorHandle : undefined);
  const creatorTag = creatorHandle
    ? { creatorHandle }
    : {};
  const identityColumns = [sourceTable.kind, sourceTable.externalId, sourceTable.uploaderId];

  // Library imports reuse their existing identity without replacing its content.
  return db.transaction(async (tx): Promise<Exclude<IngestResult, { status: "failed" }>> => {
    const insert = tx
      .insert(sourceTable)
      .values({
        kind: meta.kind,
        externalId: meta.externalId,
        uploaderId: opts?.browserImport?.uploaderId ?? null,
        title: meta.title,
        url: meta.url,
        author: meta.author,
        publishedAt: meta.publishedAt,
        contentHash,
        metadata: libraryImport ? { ...metadata, ...privateSourceMetadata } : metadata,
        ...creatorTag,
      });
    const [saved] = libraryImport
      ? await insert.onConflictDoNothing({ target: identityColumns }).returning()
      : await insert.onConflictDoUpdate({
          target: identityColumns,
          set: {
            // Keep known titles and authors through a lookup outage.
            title: sql`case when excluded.title = excluded.external_id then ${sourceTable.title} else excluded.title end`,
            url: meta.url,
            author: sql`coalesce(excluded.author, ${sourceTable.author})`,
            contentHash,
            // Intentional catalog ingest publishes a row a library import first saved as private.
            metadata: sql`(coalesce(${sourceTable.metadata}, '{}'::jsonb) - 'visibility') || excluded.metadata`,
            ...creatorTag,
          },
        }).returning();

    if (!saved) {
      const winner = await tx.query.source.findFirst({ where: identity });
      if (!winner) throw new Error("The indexed source could not be loaded");
      return { status: "skipped", ref, sourceId: winner.id, title: winner.title, reason: "already-indexed" };
    }

    const sourceId = saved.id;

    await tx.delete(chunkTable).where(eq(chunkTable.sourceId, sourceId));

    const rows: NewChunk[] = built.map((c, i) => ({
      sourceId,
      chunkIndex: i,
      text: c.text,
      contextText: contexts[i] ?? "",
      embedding: embeddings[i]!,
      startSec: c.startSec,
      endSec: c.endSec,
      tokenCount: c.tokenCount,
    }));

    // Insert in batches to stay well under parameter limits.
    const BATCH = 200;
    for (let i = 0; i < rows.length; i += BATCH) {
      await tx.insert(chunkTable).values(rows.slice(i, i + BATCH));
    }

    return { status: "ingested", ref, sourceId, title: saved.title, chunks: rows.length };
  });
}

/** A video is just a video: accepts a video ID or any YouTube URL, never widens to the channel. */
export function ingestVideo(input: string, opts?: { creatorHandle?: string }) {
  return ingestSource(
    { kind: "youtube_video", externalId: toVideoId(input) },
    youtubeLoader,
    opts,
  );
}
