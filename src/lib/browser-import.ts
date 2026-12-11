import { z } from "zod";
import { importJobIdSchema, youTubeScopeSchema } from "./youtube-import-input";
import { youtubeVideoId } from "./youtube-url";

export const videoIdSchema = z.string().regex(youtubeVideoId);
export const extensionIdSchema = z.string().regex(/^[a-p]{32}$/);
export const creatorSchema = z.object({
  channelId: z.string().regex(/^UC[A-Za-z0-9_-]{22}$/),
  author: z.string().trim().min(1).max(200),
  handle: z.string().trim().regex(/^@[\p{L}\p{M}\p{N}_.·-]+$/u).optional(),
});
export const videoInfoSchema = creatorSchema.extend({
  videoId: videoIdSchema,
  title: z.string().trim().min(1).max(500),
  durationSec: z.number().finite().min(0).max(86_400),
  language: z.string().trim().min(1).max(80).optional(),
});
export const captureSchema = videoInfoSchema.extend({
  segments: z.array(z.object({
    text: z.string().trim().min(1).max(2_000),
    startSec: z.number().finite().min(0).max(86_400),
    endSec: z.number().finite().min(0).max(86_400),
  })).min(1).max(10_000),
}).superRefine((capture, ctx) => {
  let previous = 0;
  for (const [index, segment] of capture.segments.entries()) {
    if (segment.startSec < previous || segment.endSec < segment.startSec) {
      ctx.addIssue({ code: "custom", path: ["segments", index], message: "Invalid caption timing" });
    }
    previous = segment.startSec;
  }
  if (new TextEncoder().encode(JSON.stringify(capture)).byteLength > 1_000_000) {
    ctx.addIssue({ code: "custom", message: "Captions exceed the 1 MB upload limit" });
  }
});
export type BrowserCapture = z.infer<typeof captureSchema>;
export const browserStartSchema = z.object({
  scope: youTubeScopeSchema,
  videoIds: z.array(videoIdSchema).min(1).max(10_000),
  creator: creatorSchema,
});
export const captureUploadSchema = z.object({
  jobId: importJobIdSchema,
  itemId: z.string().uuid(),
  capture: captureSchema,
});
export const captureFailureSchema = z.object({
  jobId: importJobIdSchema,
  itemId: z.string().uuid(),
  error: z.enum(["missing-captions", "blocked", "parse", "unsupported", "timeout"]),
});
export type CaptureFailure = z.infer<typeof captureFailureSchema>["error"];
export const browserRequestSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("capture"), videoId: videoIdSchema }),
  z.object({ type: z.literal("resolve"), videoId: videoIdSchema }),
  z.object({ type: z.literal("discover"), scope: youTubeScopeSchema, limit: z.number().int().positive().max(10_000), skipIds: z.array(videoIdSchema) }),
]);
export const discoverySchema = z.object({
  creator: creatorSchema,
  videoIds: z.array(videoIdSchema),
  skipped: z.number().int().nonnegative(),
  exhausted: z.boolean(),
});
export type BrowserDiscovery = z.infer<typeof discoverySchema>;
export const browserResponseSchema = z.union([
  z.object({ ok: z.literal(true), type: z.literal("capture"), capture: captureSchema }),
  z.object({ ok: z.literal(true), type: z.literal("resolve"), video: videoInfoSchema }),
  z.object({ ok: z.literal(true), type: z.literal("discover"), discovery: discoverySchema }),
  z.object({ ok: z.literal(false), error: captureFailureSchema.shape.error }),
]);
