/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
import "./src/env.js";
import { withWorkflow } from "workflow/next";

/** @type {import("next").NextConfig} */
const config = {
  // Keep Mastra's dynamic Node imports in the Node runtime.
  serverExternalPackages: ["@mastra/core"],
};

export default withWorkflow(config);
