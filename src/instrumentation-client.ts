import { getPostHog } from "~/lib/telemetry/client";

// Load analytics separately from the application bundle, and never load it without a key.
void getPostHog().catch(() => undefined);
