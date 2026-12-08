import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

/**
 * A boolean env flag. `z.coerce.boolean()` is a trap here — it makes ANY non-empty string true,
 * so `FLAG=false` would read as `true`. This treats only "true"/"1" as on, everything else off.
 * @param {string} fallback
 */
const booleanFlag = (fallback) =>
  z
    .string()
    .default(fallback)
    .transform((s) => s === "true" || s === "1");

export const env = createEnv({
  /**
   * Specify your server-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars.
   */
  server: {
    DATABASE_URL: z.string().url(),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    /**
     * Vercel AI Gateway key. Optional at build/typecheck time: on Vercel the gateway can
     * authenticate via the OIDC token, and it is only strictly required to actually run
     * ingestion (embeddings) and generation locally.
     */
    AI_GATEWAY_API_KEY: z.string().optional(),
    /** Generation model routed through the AI Gateway (provider/model). */
    GEN_MODEL: z.string().default("zai/glm-5.3-flash"),
    /**
     * Contextual-Retrieval model: writes the short "situate this chunk in the whole video"
     * blurb during ingestion. Deliberately its own knob (cheap/swappable) — it runs once per
     * chunk offline and never touches the query path.
     */
    CONTEXT_MODEL: z.string().default("zai/glm-5.3-flash"),
    /** Embedding model. Stays OpenAI for 1536-dim compatibility with the schema. */
    EMBED_MODEL: z.string().default("openai/text-embedding-3-small"),
    /**
     * Cross-encoder reranker, routed through the AI Gateway. Slots into retrieve() between RRF
     * fusion and neighbor expansion. Provider is swappable (Cohere/Voyage/…) via this one knob.
     */
    RERANK_MODEL: z.string().default("cohere/rerank-v3.5"),
    /** LLM judge for the eval scorers (Faithfulness/Answer-Relevancy/Context-Precision). */
    EVAL_MODEL: z.string().default("openai/gpt-5.6-luna"),
    /** Clerk user whose persisted source library the production eval exercises. */
    EVAL_USER_ID: z.string().min(1).optional(),
    /**
     * STT fallback for caption-less videos is the one place a re-run can spend real money
     * (audio download + AssemblyAI), so it is off by default and a fresh checkout can never
     * pay. Flip it on per run: `TRANSCRIBE_FALLBACK=true pnpm ingest --channel ...`.
     */
    TRANSCRIBE_FALLBACK: booleanFlag("false"),
    /** AssemblyAI key, direct — the AI Gateway does not route transcription. */
    ASSEMBLYAI_API_KEY: z.string().optional(),
    /** Hosted native YouTube captions for serverless imports. */
    SUPADATA_API_KEY: z.string().optional(),
    /**
     * Clerk secret key. Optional at build/typecheck time so a fresh checkout without Clerk
     * keys still builds and tests; the authed web app cannot actually run without it. Clerk's
     * own middleware/SDK reads this straight from `process.env` — this entry just documents it.
     */
    CLERK_SECRET_KEY: z.string().optional(),
  },

  /**
   * Specify your client-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars. To expose them to the client, prefix them with
   * `NEXT_PUBLIC_`.
   */
  client: {
    /** Clerk publishable key. Optional for the same reason as CLERK_SECRET_KEY above. */
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().optional(),
    /**
     * PostHog project token (`phc_…`, public by design). Optional: without it telemetry is off and
     * the app runs unchanged.
     */
    NEXT_PUBLIC_POSTHOG_KEY: z.string().optional(),
    /** PostHog ingestion host, which both the browser and the server send to directly. */
    NEXT_PUBLIC_POSTHOG_HOST: z.string().url().default("https://us.i.posthog.com"),
    /** Set by Vercel on every deployment; every telemetry event is tagged with it. */
    NEXT_PUBLIC_VERCEL_ENV: z
      .enum(["production", "preview", "development"])
      .default("development"),
    /** The deployed git SHA, used as the telemetry release. Absent in local development. */
    NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA: z.string().optional(),
  },

  /**
   * You can't destruct `process.env` as a regular object in the Next.js edge runtimes (e.g.
   * middlewares) or client-side so we need to destruct manually.
   */
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    AI_GATEWAY_API_KEY: process.env.AI_GATEWAY_API_KEY,
    GEN_MODEL: process.env.GEN_MODEL,
    CONTEXT_MODEL: process.env.CONTEXT_MODEL,
    EMBED_MODEL: process.env.EMBED_MODEL,
    RERANK_MODEL: process.env.RERANK_MODEL,
    EVAL_MODEL: process.env.EVAL_MODEL,
    EVAL_USER_ID: process.env.EVAL_USER_ID,
    TRANSCRIBE_FALLBACK: process.env.TRANSCRIBE_FALLBACK,
    ASSEMBLYAI_API_KEY: process.env.ASSEMBLYAI_API_KEY,
    SUPADATA_API_KEY: process.env.SUPADATA_API_KEY,
    CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
    NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA:
      process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA,
  },
  /**
   * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially
   * useful for Docker builds.
   */
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  /**
   * Makes it so that empty strings are treated as undefined. `SOME_VAR: z.string()` and
   * `SOME_VAR=''` will throw an error.
   */
  emptyStringAsUndefined: true,
});
