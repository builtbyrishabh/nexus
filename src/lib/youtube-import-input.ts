import { z } from "zod";

import { parseYouTubeScope } from "./youtube-url";

export const importJobIdSchema = z.uuid();

export const youTubeScopeSchema = z.string().trim()
  .min(1, "Enter a YouTube source.")
  .max(500, "Enter a YouTube source of 500 characters or fewer.")
  .refine(
    (value) => parseYouTubeScope(value) !== null,
    "Enter a YouTube channel URL, @handle, channel ID, or video.",
  );
