import { config } from "zod/v4/core";

// Configure the AI SDK's schema engine before it initializes any client schemas.
config({ jitless: true });
