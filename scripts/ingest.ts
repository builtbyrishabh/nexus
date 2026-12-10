import "./_env";

import { parseArgs } from "node:util";

import { z } from "zod";

import { ingestChannel, summarize } from "~/server/ingest/channel";
import { ingestSource, ingestVideo } from "~/server/ingest/pipeline";
import type { IngestResult } from "~/server/ingest/pipeline";
import { discoverDatedYoutubeUploads, youtubeLoader } from "~/server/ingest/youtube-loader";
import { isYouTubeThrottled } from "~/server/ingest/youtube-throttling";

import { ContextUsageLimitError, DEFAULT_CONTEXT_MODELS, localContextGenerator } from "./ingest-context";

const USAGE = `Usage:
  pnpm ingest <videoId | video URL> [--creator <handle>] [<context>]
  pnpm ingest --channel <scope> [--limit N] [--since YYYY-MM-DD] [--creator <handle>] [<context>]
  pnpm ingest --channel <scope> --since YYYY-MM-DD --discover-only
    <scope>   = @handle | UC id | channel URL | video id/URL (resolves to its owner)
    <handle>  = creator slug tagged on each source for Panel scoping (see CREATORS)
    <context> = --context codex|claude [--context-model <model>]   blurbs via a local subscription CLI
                (defaults: ${DEFAULT_CONTEXT_MODELS.codex} for codex, ${DEFAULT_CONTEXT_MODELS.claude} for claude)`;

function describe(o: IngestResult): string {
  const id = o.ref.externalId;
  switch (o.status) {
    case "ingested":
      return `✓ ingested  ${id}  "${o.title}" → ${o.chunks} chunks`;
    case "skipped":
      return `– skipped   ${id}  "${o.title}" (${o.reason})`;
    case "failed":
      return `✗ failed    ${id}  ${o.error instanceof Error ? o.error.message : String(o.error)}`;
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      channel: { type: "string" },
      limit: { type: "string" },
      creator: { type: "string" },
      since: { type: "string" },
      context: { type: "string" },
      "context-model": { type: "string" },
      "discover-only": { type: "boolean" },
    },
    allowPositionals: true,
  });

  // The tag IS the creator: the roster is derived from tagged sources, so any handle is valid and
  // ingesting under it is what adds that creator to the collection + Panel.
  const context = z.enum(["codex", "claude"]).optional().safeParse(values.context);
  if (!context.success) throw new Error("--context must be codex or claude");
  if (values["context-model"] && !context.data) throw new Error("--context-model requires --context");
  const opts = {
    creatorHandle: values.creator,
    contextGenerator: context.data
      ? localContextGenerator(context.data, values["context-model"])
      : undefined,
  };
  const date = z.iso.date().optional().safeParse(values.since);
  if (!date.success) throw new Error("--since must be a date in YYYY-MM-DD format");
  const since = date.data;
  const discoverOnly = values["discover-only"];
  if (!values.channel && since) throw new Error("--since requires --channel");
  if (discoverOnly && (!values.channel || !since)) {
    throw new Error("--discover-only requires --channel and --since");
  }

  let outcomes: IngestResult[];

  if (values.channel) {
    const limit = values.limit === undefined ? undefined : Number(values.limit);
    if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
      throw new Error(`--limit must be a positive integer, got ${values.limit}`);
    }
    if (discoverOnly && since) {
      console.log(`# ${values.channel} regular uploads since ${since}\n`);
      console.log("| Video ID | Title | Publish date | Duration (s) |");
      console.log("| --- | --- | --- | ---: |");
      let count = 0;
      let failed = 0;
      for await (const upload of discoverDatedYoutubeUploads(values.channel, { since, limit })) {
        if ("status" in upload) {
          console.error(describe(upload));
          failed++;
          continue;
        }
        const { title, publishedOn, durationSec } = upload.publication;
        const escapedTitle = title.replaceAll("|", "\\|").replace(/\s+/g, " ");
        console.log(`| ${upload.externalId} | ${escapedTitle} | ${publishedOn} | ${durationSec} |`);
        count++;
      }
      console.log(`\nDiscovered **${count}** regular uploads.`);
      if (failed > 0) {
        console.error(`${failed} video metadata lookups failed.`);
        process.exitCode = 1;
      }
      return;
    }
    const tag = opts.creatorHandle ? ` as ${opts.creatorHandle}` : "";
    console.log(`Discovering uploads for ${values.channel}${limit ? ` (limit ${limit})` : ""}${tag}…`);
    outcomes = await ingestChannel(values.channel, {
      limit,
      since,
      loader: youtubeLoader,
      ingest: (ref, loader) => ingestSource(ref, loader, opts),
      serial: context.data !== undefined,
      onResult: (outcome) => console.log(describe(outcome)),
      shouldStop: (error) => (since !== undefined && isYouTubeThrottled(error))
        || error instanceof ContextUsageLimitError,
    });
  } else if (positionals[0]) {
    console.log(`Ingesting video ${positionals[0]}…`);
    const outcome = await ingestVideo(positionals[0], opts);
    console.log(describe(outcome));
    outcomes = [outcome];
  } else {
    throw new Error(USAGE);
  }

  const s = summarize(outcomes);
  console.log(`\n${s.ingested} ingested · ${s.skipped} skipped · ${s.failed} failed`);
  process.exit(s.ok ? 0 : 1);
}

main().catch((err) => {
  if (isYouTubeThrottled(err)) console.error("YouTube throttled the run. Stop and cool down before retrying.");
  console.error(err instanceof Error ? err.message : err);
  process.exit(isYouTubeThrottled(err) ? 75 : err instanceof ContextUsageLimitError ? 76 : 1);
});
