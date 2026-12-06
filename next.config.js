/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
import { env } from "./src/env.js";
import { withWorkflow } from "workflow/next";

/** @type {import("next").NextConfig} */
const config = {
  // First-party PostHog proxy; `/ingest` is exempt from Clerk in src/middleware.ts.
  async rewrites() {
    const host = env.NEXT_PUBLIC_POSTHOG_HOST;
    // Only `SKIP_ENV_VALIDATION` can bypass the schema default; telemetry then fails open.
    if (!host) return [];
    // SDK assets live on a sibling host: us.i.posthog.com → us-assets.i.posthog.com.
    const assetsHost = host.replace(".i.posthog.com", "-assets.i.posthog.com");
    return [
      { source: "/ingest/static/:path*", destination: `${assetsHost}/static/:path*` },
      { source: "/ingest/array/:path*", destination: `${assetsHost}/array/:path*` },
      { source: "/ingest/:path*", destination: `${host}/:path*` },
    ];
  },
  // PostHog endpoints end in a slash (`/e/`, `/flags/`); don't 308 each one before proxying.
  skipTrailingSlashRedirect: true,
};

export default withWorkflow(config);
